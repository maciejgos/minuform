use crate::{
    auth::{auth_origin, client, AuthState, AuthView},
    timer::{export_journal, has_local_work, TimerStorage},
};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{fs::OpenOptions, io::Write, os::unix::fs::OpenOptionsExt};
use tauri::{Emitter, Manager, State};
use uuid::Uuid;

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "snake_case")]
pub enum SettingsRequest {
    Workspace,
    SaveWorkspace { body: Value, key: String },
    Account,
    Export,
    ExportLocal,
    Revoke { id: String },
    Delete { confirmation: String },
}

fn save_export(app: &tauri::AppHandle, kind: &str, data: &Value) -> Result<Value, &'static str> {
    let directory = app
        .path()
        .download_dir()
        .map_err(|_| "The Downloads folder is unavailable.")?;
    let name = format!("minuform-{kind}-{}.json", Uuid::new_v4());
    let path = directory.join(&name);
    let bytes = serde_json::to_vec_pretty(data).map_err(|_| "Couldn’t prepare the export.")?;
    let mut file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .open(&path)
        .map_err(|_| "Couldn’t save the export to Downloads.")?;
    if file
        .write_all(&bytes)
        .and_then(|_| file.sync_all())
        .is_err()
    {
        drop(file);
        let _ = std::fs::remove_file(&path);
        return Err("Couldn’t finish saving the export to Downloads.");
    }
    Ok(json!({ "file": name }))
}

#[tauri::command]
pub async fn settings_request(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    state: State<'_, AuthState>,
    storage: State<'_, TimerStorage>,
    workspace_id: String,
    request: SettingsRequest,
) -> Result<Value, &'static str> {
    if window.label() != "main" {
        return Err("Open the main window to use Settings.");
    }
    let mut auth = state.lock().await;
    if matches!(&request, SettingsRequest::ExportLocal) {
        let account = auth
            .local_account()?
            .ok_or("Sign in to export this Mac’s journal.")?;
        if account.workspace_id != workspace_id {
            return Err("The workspace changed. Reopen Settings to continue.");
        }
        return save_export(&app, "mac-journal", &export_journal(&storage, &account)?);
    }
    let AuthView::Active { account } = auth.status().await? else {
        return Err("Connect and sign in to manage Settings.");
    };
    if account.workspace_id != workspace_id {
        return Err("The workspace changed. Reopen Settings to continue.");
    }
    let origin = auth_origin()?;
    let http = client()?;
    let workspace = origin
        .join(&format!("/api/v1/workspaces/{workspace_id}"))
        .map_err(|_| "The workspace endpoint is unavailable.")?;
    let mut account_url = origin
        .join("/api/v1/account")
        .map_err(|_| "The account endpoint is unavailable.")?;
    account_url
        .query_pairs_mut()
        .append_pair("userId", &account.user_id);
    let deleting = matches!(&request, SettingsRequest::Delete { .. });
    let exporting = matches!(&request, SettingsRequest::Export);
    let builder = match request {
        SettingsRequest::Workspace => http.get(workspace),
        SettingsRequest::SaveWorkspace { body, key } => http
            .patch(workspace)
            .header("idempotency-key", key)
            .json(&body),
        SettingsRequest::Account => http.get(account_url),
        SettingsRequest::Export => http.get(account_url).query(&[("export", "1")]),
        SettingsRequest::ExportLocal => unreachable!("handled before online authentication"),
        SettingsRequest::Revoke { id } => http
            .post(account_url)
            .json(&json!({"action": "revoke", "userId": account.user_id, "sessionId": id})),
        SettingsRequest::Delete { confirmation } => {
            if confirmation != "DELETE" {
                return Err("Type DELETE to confirm account deletion.");
            }
            if has_local_work(&storage, &account)? {
                return Err("Stop the timer and sync or resolve pending work on this Mac before deleting your account.");
            }
            http.post(account_url).json(&json!({
                "action": "delete", "userId": account.user_id, "confirmation": confirmation
            }))
        }
    };
    let token = auth
        .access_token
        .as_deref()
        .ok_or("Sign in to manage Settings.")?;
    let response = builder
        .bearer_auth(token)
        .send()
        .await
        .map_err(|_| "Settings could not reach Minuform. Try again.")?;
    if response.status() == reqwest::StatusCode::NO_CONTENT {
        if deleting {
            auth.finish_sign_out()?;
            let _ = app.emit("auth-changed", AuthView::SignedOut);
        }
        return Ok(Value::Null);
    }
    let success = response.status().is_success();
    let data: Value = response
        .json()
        .await
        .map_err(|_| "Minuform returned an invalid Settings response.")?;
    if exporting && success {
        return save_export(&app, "account", &data);
    }
    Ok(data)
}
