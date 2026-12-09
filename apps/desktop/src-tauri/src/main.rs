mod auth;
mod catalog;
mod downloads;
mod menu_bar;
mod settings;
mod timer;

use tauri::{AppHandle, Manager};

fn show_main(app: &AppHandle) -> tauri::Result<()> {
    if let Some(main) = app.get_webview_window("main") {
        main.unminimize()?;
        main.show()?;
        main.set_focus()?;
    }
    Ok(())
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_opener::init())
        .manage(auth::AuthState::default())
        .setup(|app| {
            app.manage(timer::TimerStorage::new(app.path().app_data_dir()?));
            auth::listen(app.handle());
            timer::sync::start(app.handle().clone());
            menu_bar::setup(app)?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            auth::auth_begin,
            auth::auth_cancel,
            auth::auth_status,
            auth::auth_sign_out,
            catalog::catalog_request,
            settings::settings_request,
            downloads::save_report_csv,
            timer::timer_request,
            menu_bar::menu_bar_action,
            menu_bar::menu_bar_title
        ])
        .build(tauri::generate_context!())
        .expect("could not build Minuform")
        .run(|app, event| {
            if let tauri::RunEvent::Reopen {
                has_visible_windows: false,
                ..
            } = event
            {
                let _ = show_main(app);
            }
        });
}
