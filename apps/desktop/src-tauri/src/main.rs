mod auth;
mod catalog;

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_opener::init())
        .manage(auth::AuthState::default())
        .setup(|app| {
            auth::listen(app.handle());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            auth::auth_begin,
            auth::auth_cancel,
            auth::auth_status,
            auth::auth_sign_out,
            catalog::catalog_request
        ])
        .run(tauri::generate_context!())
        .expect("could not run Minuform");
}
