use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use reqwest::{Client, StatusCode, Url};
use security_framework::passwords::{get_generic_password, set_generic_password};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_deep_link::DeepLinkExt;
use tauri_plugin_opener::OpenerExt;
use tokio::sync::Mutex;

const KEYCHAIN_SERVICE: &str = "app.minuform.desktop";
const SIGN_IN_FAILED: &str = "Google sign-in couldn’t be completed. Please try again.";
const SERVICE_UNAVAILABLE: &str = "Minuform couldn’t reach the sign-in server. Please try again.";
const KEYCHAIN_ERROR: &str =
    "Couldn’t access your saved sign-in. Quit and reopen Minuform, then try again.";

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Account {
    pub(crate) user_id: String,
    pub(crate) workspace_id: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Credentials {
    #[serde(flatten)]
    account: Account,
    access_token: String,
    refresh_token: String,
}

#[derive(Deserialize, Serialize)]
struct Stored {
    account: Account,
    refresh_token: Option<String>,
    refresh_operation: Option<String>,
    #[serde(default)]
    signed_out: bool,
}

impl Stored {
    fn load() -> Result<Option<Self>, &'static str> {
        match get_generic_password(KEYCHAIN_SERVICE, &keychain_account()?) {
            Ok(data) => serde_json::from_slice(&data)
                .map(Some)
                .map_err(|_| KEYCHAIN_ERROR),
            Err(error) if error.code() == -25300 => Ok(None), // errSecItemNotFound
            Err(_) => Err(KEYCHAIN_ERROR),
        }
    }

    fn save(&self) -> Result<(), &'static str> {
        let bytes = serde_json::to_vec(self).map_err(|_| KEYCHAIN_ERROR)?;
        set_generic_password(KEYCHAIN_SERVICE, &keychain_account()?, &bytes)
            .map_err(|_| KEYCHAIN_ERROR)
    }
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "snake_case", tag = "status")]
pub enum AuthView {
    SignedOut,
    Pending,
    Active { account: Account },
    Offline { account: Account },
    Expired { account: Account },
    Revoked,
    Failed { message: &'static str },
}

struct Attempt {
    verifier: String,
    deadline: Instant,
}

#[derive(Default)]
pub struct Auth {
    attempt: Option<Attempt>,
    pub(crate) access_token: Option<String>,
    revoked: bool,
    #[cfg(test)]
    local_test_account: Option<Account>,
}

pub type AuthState = Mutex<Auth>;

pub(crate) fn auth_origin() -> Result<Url, &'static str> {
    let origin = match option_env!("MINUFORM_PUBLIC_ORIGIN") {
        Some(origin) => origin,
        None if cfg!(debug_assertions) => "http://localhost:3000",
        None => return Err("Google sign-in is not configured in this build."),
    };
    let url = Url::parse(origin).map_err(|_| SERVICE_UNAVAILABLE)?;
    let local =
        cfg!(debug_assertions) && url.scheme() == "http" && url.host_str() == Some("localhost");
    if (url.scheme() != "https" && !local) || url.origin().ascii_serialization() != origin {
        return Err("Google sign-in requires a configured HTTPS origin.");
    }
    Ok(url)
}

fn keychain_account() -> Result<String, &'static str> {
    Ok(format!(
        "minuform-session:{}",
        auth_origin()?.origin().ascii_serialization()
    ))
}

fn endpoint(route: &str) -> Result<Url, &'static str> {
    auth_origin()?
        .join(&format!("/api/v1/auth/{route}"))
        .map_err(|_| SERVICE_UNAVAILABLE)
}

pub(crate) fn client() -> Result<Client, &'static str> {
    Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(10))
        .build()
        .map_err(|_| SERVICE_UNAVAILABLE)
}

impl Auth {
    #[cfg(test)]
    pub(crate) fn with_local_test_account(account: Account) -> Self {
        Self {
            local_test_account: Some(account),
            ..Self::default()
        }
    }

    pub(crate) fn local_account(&self) -> Result<Option<Account>, &'static str> {
        #[cfg(test)]
        if let Some(account) = &self.local_test_account {
            return Ok(Some(account.clone()));
        }
        if self.revoked
            || self
                .attempt
                .as_ref()
                .is_some_and(|attempt| attempt.deadline > Instant::now())
        {
            return Ok(None);
        }
        Ok(Stored::load()?
            .filter(|stored| !stored.signed_out && stored.refresh_token.is_some())
            .map(|stored| stored.account))
    }

    fn activate(&mut self, credentials: Credentials) -> Result<AuthView, &'static str> {
        let account = credentials.account;
        Stored {
            account: account.clone(),
            refresh_token: Some(credentials.refresh_token),
            refresh_operation: None,
            signed_out: false,
        }
        .save()?;
        self.access_token = Some(credentials.access_token);
        self.revoked = false;
        Ok(AuthView::Active { account })
    }

    pub(crate) async fn status(&mut self) -> Result<AuthView, &'static str> {
        if self
            .attempt
            .as_ref()
            .is_some_and(|attempt| attempt.deadline > Instant::now())
        {
            return Ok(AuthView::Pending);
        }
        if self.attempt.take().is_some() {
            return Ok(AuthView::Failed {
                message: "This sign-in attempt expired. Please try again.",
            });
        }
        if self.revoked {
            return Ok(AuthView::Revoked);
        }
        let Some(mut stored) = Stored::load()? else {
            return Ok(AuthView::SignedOut);
        };
        if stored.signed_out {
            return Ok(AuthView::SignedOut);
        }
        let Some(ref refresh_token) = stored.refresh_token else {
            return Ok(AuthView::Revoked);
        };
        let http = client()?;
        let offline = || AuthView::Offline {
            account: stored.account.clone(),
        };
        if let Some(ref access_token) = self.access_token {
            match http
                .get(endpoint("session")?)
                .bearer_auth(access_token)
                .send()
                .await
            {
                Ok(response) if response.status() == StatusCode::OK => {
                    return Ok(AuthView::Active {
                        account: stored.account,
                    });
                }
                Ok(response) if response.status() == StatusCode::UNAUTHORIZED => {}
                _ => return Ok(offline()),
            }
        }
        if stored.refresh_operation.is_none() {
            stored.refresh_operation = Some(random_secret()?);
            // Persist the operation before sending so a restart or failed Keychain write can retry.
            stored.save()?;
        }
        let operation = stored
            .refresh_operation
            .as_deref()
            .expect("persisted refresh operation");
        let Ok(response) = http
            .post(endpoint("desktop/refresh")?)
            .form(&[
                ("refresh_token", refresh_token.as_str()),
                ("operation", operation),
            ])
            .send()
            .await
        else {
            return Ok(offline());
        };
        match response.status() {
            StatusCode::OK => {
                self.activate(response.json().await.map_err(|_| SERVICE_UNAVAILABLE)?)
            }
            StatusCode::UNAUTHORIZED => {
                #[derive(Deserialize)]
                struct Reply {
                    status: String,
                }
                let reply: Reply = response.json().await.map_err(|_| SERVICE_UNAVAILABLE)?;
                if reply.status == "expired" {
                    return Ok(AuthView::Expired {
                        account: stored.account,
                    });
                }
                if reply.status != "revoked" {
                    return Err(SERVICE_UNAVAILABLE);
                }
                self.access_token = None;
                self.revoked = true;
                let _ = Stored {
                    refresh_token: None,
                    refresh_operation: None,
                    ..stored
                }
                .save();
                Ok(AuthView::Revoked)
            }
            _ => Ok(offline()),
        }
    }
}

#[tauri::command]
pub async fn auth_status(state: State<'_, AuthState>) -> Result<AuthView, &'static str> {
    state.lock().await.status().await
}

fn random_secret() -> Result<String, &'static str> {
    let mut bytes = [0u8; 32];
    getrandom::fill(&mut bytes).map_err(|_| SIGN_IN_FAILED)?;
    Ok(URL_SAFE_NO_PAD.encode(bytes))
}

#[tauri::command]
pub async fn auth_begin(app: AppHandle, state: State<'_, AuthState>) -> Result<(), &'static str> {
    let executable = std::env::current_exe().map_err(|_| SIGN_IN_FAILED)?;
    let bundled = executable
        .parent()
        .and_then(std::path::Path::parent)
        .and_then(std::path::Path::parent)
        .is_some_and(|path| path.extension().is_some_and(|extension| extension == "app"));
    if !bundled {
        return Err("Open the packaged Minuform.app to sign in. The development executable cannot receive the browser callback.");
    }
    let mut auth = state.lock().await;
    if auth
        .attempt
        .as_ref()
        .is_some_and(|attempt| attempt.deadline > Instant::now())
    {
        return Ok(());
    }
    let verifier = random_secret()?;
    let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
    let mut url = endpoint("desktop/start")?;
    url.query_pairs_mut().append_pair("challenge", &challenge);
    app.opener()
        .open_url(url.as_str(), None::<&str>)
        .map_err(|_| SIGN_IN_FAILED)?;
    auth.attempt = Some(Attempt {
        verifier,
        deadline: Instant::now() + Duration::from_secs(600),
    });
    Ok(())
}

#[tauri::command]
pub async fn auth_cancel(state: State<'_, AuthState>) -> Result<(), &'static str> {
    state.lock().await.attempt = None;
    Ok(())
}

async fn revoke(token: &str) -> Result<(), &'static str> {
    let response = client()?
        .post(endpoint("desktop/sign-out")?)
        .form(&[("refresh_token", token)])
        .send()
        .await
        .map_err(|_| SERVICE_UNAVAILABLE)?;
    if response.status() != StatusCode::NO_CONTENT {
        return Err(SERVICE_UNAVAILABLE);
    }
    Ok(())
}

impl Auth {
    pub(crate) fn finish_sign_out(&mut self) -> Result<(), &'static str> {
        if let Some(stored) = Stored::load()? {
            Stored {
                refresh_token: None,
                refresh_operation: None,
                signed_out: true,
                ..stored
            }
            .save()?;
        }
        self.access_token = None;
        self.revoked = false;
        self.attempt = None;
        Ok(())
    }
}

#[tauri::command]
pub async fn auth_sign_out(
    app: AppHandle,
    state: State<'_, AuthState>,
) -> Result<(), &'static str> {
    let mut auth = state.lock().await;
    if let Some(token) = Stored::load()?.and_then(|stored| stored.refresh_token) {
        revoke(&token).await?;
    }
    auth.finish_sign_out()?;
    let _ = app.emit("auth-changed", AuthView::SignedOut);
    Ok(())
}

async fn exchange(app: &AppHandle, url: Url) -> Option<Result<AuthView, &'static str>> {
    if url.scheme() != "minuform" || url.host_str() != Some("auth") || url.path() != "/callback" {
        return None;
    }
    let state = app.state::<AuthState>();
    let mut auth = state.lock().await;
    let Some(attempt) = auth
        .attempt
        .as_ref()
        .filter(|a| a.deadline > Instant::now())
    else {
        return None;
    };
    let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(attempt.verifier.as_bytes()));
    if !url
        .query_pairs()
        .any(|(key, value)| key == "challenge" && value == challenge)
    {
        return None;
    }
    let attempt = auth.attempt.take().expect("validated pending attempt");
    if let Some((_, error)) = url.query_pairs().find(|(key, _)| key == "error") {
        return Some(Ok(AuthView::Failed {
            message: if error == "canceled" {
                "Sign-in canceled. You can try again."
            } else {
                SIGN_IN_FAILED
            },
        }));
    }
    let result = async {
        let (_, code) = url
            .query_pairs()
            .find(|(key, _)| key == "code")
            .ok_or(SIGN_IN_FAILED)?;
        let response = client()?
            .post(endpoint("desktop/exchange")?)
            .form(&[
                ("code", code.as_ref()),
                ("verifier", attempt.verifier.as_str()),
            ])
            .send()
            .await
            .map_err(|_| SERVICE_UNAVAILABLE)?;
        if response.status() != StatusCode::OK {
            return Err(SIGN_IN_FAILED);
        }
        let credentials: Credentials = response.json().await.map_err(|_| SERVICE_UNAVAILABLE)?;
        let previous = Stored::load()?;
        if previous.as_ref().is_some_and(|stored| {
            !stored.signed_out && stored.account.user_id != credentials.account.user_id
        }) {
            let _ = revoke(&credentials.refresh_token).await;
            return Err("Use the Google account already associated with this Mac, or switch accounts explicitly.");
        }
        let view = auth.activate(credentials)?;
        if let Some(token) = previous.and_then(|stored| stored.refresh_token) {
            let _ = revoke(&token).await;
        }
        Ok(view)
    }
    .await;
    Some(result)
}

pub fn listen(app: &AppHandle) {
    let handle = app.clone();
    app.deep_link().on_open_url(move |event| {
        let app = handle.clone();
        tauri::async_runtime::spawn(async move {
            for url in event.urls() {
                if url.scheme() == "minuform"
                    && url.host_str() == Some("auth")
                    && url.path() == "/retry"
                {
                    // The unbound retry link can focus the window. Only a bound callback can change auth state.
                    let _ = crate::show_main(&app);
                    continue;
                }
                if let Some(result) = exchange(&app, url).await {
                    let view = result.unwrap_or_else(|message| AuthView::Failed { message });
                    let _ = app.emit("auth-changed", view);
                    let _ = crate::show_main(&app);
                }
            }
        });
    });
}
