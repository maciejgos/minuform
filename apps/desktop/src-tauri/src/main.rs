mod auth;
mod catalog;
mod timer;

use tauri::Manager;

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_opener::init())
        .manage(auth::AuthState::default())
        .setup(|app| {
            app.manage(timer::TimerStorage::new(app.path().app_data_dir()?));
            auth::listen(app.handle());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            auth::auth_begin,
            auth::auth_cancel,
            auth::auth_status,
            auth::auth_sign_out,
            catalog::catalog_request,
            timer::timer_request
        ])
        .run(tauri::generate_context!())
        .expect("could not run Minuform");
}
