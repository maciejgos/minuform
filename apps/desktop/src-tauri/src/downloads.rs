use crate::auth::AuthState;
use std::{fs::OpenOptions, io::Write, os::unix::fs::OpenOptionsExt};
use tauri::{Manager, State};
use uuid::Uuid;

pub fn save_download(
    app: &tauri::AppHandle,
    stem: &str,
    extension: &str,
    bytes: &[u8],
) -> Result<String, &'static str> {
    let directory = app
        .path()
        .download_dir()
        .map_err(|_| "The Downloads folder is unavailable.")?;
    let name = format!("{stem}-{}.{extension}", Uuid::new_v4());
    let path = directory.join(&name);
    let mut file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .open(&path)
        .map_err(|_| "Couldn’t save the export to Downloads.")?;
    if file.write_all(bytes).and_then(|_| file.sync_all()).is_err() {
        drop(file);
        let _ = std::fs::remove_file(&path);
        return Err("Couldn’t finish saving the export to Downloads.");
    }
    Ok(name)
}

#[tauri::command]
pub async fn save_report_csv(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    state: State<'_, AuthState>,
    workspace_id: String,
    filename: String,
    csv: String,
) -> Result<String, &'static str> {
    if window.label() != "main" {
        return Err("Open the main window to export a report.");
    }
    let stem = filename
        .strip_suffix(".csv")
        .filter(|stem| {
            stem.len() <= 64
                && stem.starts_with("minuform-")
                && stem
                    .bytes()
                    .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-')
        })
        .ok_or("Invalid report filename.")?;
    let auth = state.lock().await;
    let account = auth.local_account()?.ok_or("Sign in to export a report.")?;
    if account.workspace_id != workspace_id {
        return Err("The workspace changed. Reopen Reports to continue.");
    }
    let stem = stem.to_owned();
    tauri::async_runtime::spawn_blocking(move || save_download(&app, &stem, "csv", csv.as_bytes()))
        .await
        .map_err(|_| "Couldn’t save the report to Downloads.")?
}
