use crate::auth::{auth_origin, client, Account, AuthState, AuthView};
use serde::Deserialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};
use std::{fs, io};
use tauri::{AppHandle, Manager, State};

#[derive(Deserialize)]
#[serde(tag = "method")]
pub enum CatalogRequest {
    #[serde(rename = "GET")]
    Read,
    #[serde(rename = "PUT")]
    Save { body: Value, key: String },
}

fn last_synced(path: &Path) -> Value {
    fs::read(path)
        .ok()
        .and_then(|bytes| serde_json::from_slice::<Value>(&bytes).ok())
        .filter(|snapshot| snapshot.is_array() || snapshot.get("records").is_some_and(Value::is_array))
        .map_or_else(
            || json!({"error": {"code": "validation", "message": "Connect to load Projects on this Mac."}}),
            |mut snapshot| {
                // Older builds stored the record array directly.
                if snapshot.is_array() {
                    snapshot = json!({"records": snapshot});
                }
                snapshot["offline"] = json!(true);
                snapshot
            },
        )
}

fn cache_records(path: &Path, snapshot: &Value) -> io::Result<()> {
    let directory = path.parent().ok_or(io::ErrorKind::InvalidInput)?;
    fs::create_dir_all(directory)?;
    let temp = path.with_extension("tmp");
    fs::write(&temp, snapshot.to_string())?;
    fs::rename(temp, path)
}

pub(crate) fn catalog_path(app_data: &Path, account: &Account) -> Result<PathBuf, &'static str> {
    let origin = auth_origin()?;
    let scope = format!(
        "{}:{}",
        origin.origin().ascii_serialization(),
        account.workspace_id
    );
    let digest = Sha256::digest(scope.as_bytes());
    Ok(app_data.join("catalog").join(format!("{digest:x}.json")))
}

#[tauri::command]
pub async fn catalog_request(
    app: AppHandle,
    state: State<'_, AuthState>,
    request: CatalogRequest,
    workspace_id: String,
) -> Result<Value, &'static str> {
    let mut auth = state.lock().await;
    let (account, online) = match auth.status().await? {
        AuthView::Active { account } => (account, true),
        AuthView::Offline { account } | AuthView::Expired { account } => (account, false),
        _ => return Err("Sign in to access Projects."),
    };
    if account.workspace_id != workspace_id {
        return Err("Workspace changed. Sign in again to continue.");
    }
    let origin = auth_origin()?;
    let app_data = app
        .path()
        .app_data_dir()
        .map_err(|_| "Projects cache is unavailable.")?;
    let path = catalog_path(&app_data, &account)?;

    let reading = matches!(request, CatalogRequest::Read);
    if !online {
        return if reading {
            Ok(last_synced(&path))
        } else {
            Err("Connect and sign in to save changes.")
        };
    }

    let url = origin
        .join(&format!(
            "/api/v1/workspaces/{}/catalog",
            account.workspace_id
        ))
        .map_err(|_| "Projects endpoint is unavailable.")?;
    let http = client()?;
    let builder = match request {
        CatalogRequest::Read => http.get(url),
        CatalogRequest::Save { body, key } => {
            http.put(url).header("idempotency-key", key).json(&body)
        }
    };
    let token = auth
        .access_token
        .as_deref()
        .ok_or("Sign in to access Projects.")?;
    let response = match builder.bearer_auth(token).send().await {
        Ok(response) => response,
        Err(_) if reading => return Ok(last_synced(&path)),
        Err(_) => return Err("Couldn’t save Projects. Check your connection and try again."),
    };
    let success = response.status().is_success();
    let result: Value = response
        .json()
        .await
        .map_err(|_| "The Projects server returned an invalid response.")?;
    if success {
        if let Some(records) = result.get("records").filter(|records| records.is_array()) {
            // A cache write failure must not turn a committed server write into a failed save.
            let previous = last_synced(&path);
            let mut snapshot = json!({"records": records});
            for field in [
                "timeZone",
                "preferredCurrency",
                "firstProjectId",
                "revisions",
            ] {
                let value =
                    result
                        .get(field)
                        .or_else(|| if reading { None } else { previous.get(field) });
                if let Some(value) = value {
                    snapshot[field] = value.clone();
                }
            }
            let _ = cache_records(&path, &snapshot);
        }
    }
    Ok(result)
}
