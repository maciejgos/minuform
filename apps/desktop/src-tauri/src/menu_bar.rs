use std::sync::Mutex;

use objc2::{rc::Retained, sel, MainThreadMarker};
use objc2_app_kit::{
    NSApplication, NSApplicationActivationOptions, NSRunningApplication, NSWorkspace,
};

use crate::show_main;

use tauri::{
    image::Image,
    menu::{MenuItem, WINDOW_SUBMENU_ID},
    tray::{MouseButton, MouseButtonState, TrayIcon, TrayIconBuilder, TrayIconEvent},
    utils::config::{BackgroundThrottlingPolicy, WebviewUrl},
    App, AppHandle, Emitter, Manager, PhysicalPosition, Rect, WebviewWindow, WebviewWindowBuilder,
    WindowEvent,
};

const LABEL: &str = "menu-bar";
const WIDTH: f64 = 336.0;
const HEIGHT: f64 = 422.0;

enum FocusTarget {
    MainWindow,
    Application(Retained<NSRunningApplication>),
}

#[derive(Default)]
struct MenuBarState {
    previous_focus: Mutex<Option<FocusTarget>>,
}

pub fn setup(app: &App) -> tauri::Result<()> {
    app.manage(MenuBarState::default());
    if let Some(main) = app.get_webview_window("main") {
        let handle = main.app_handle().clone();
        main.on_window_event(move |event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                if let Some(main) = handle.get_webview_window("main") {
                    let _ = main.hide();
                }
            }
        });
    }

    let popover =
        WebviewWindowBuilder::new(app, LABEL, WebviewUrl::App("index.html?menu-bar".into()))
            .title("Minuform timer")
            .inner_size(WIDTH, HEIGHT)
            .decorations(false)
            .resizable(false)
            .visible(false)
            .focused(false)
            .always_on_top(true)
            .visible_on_all_workspaces(true)
            .background_throttling(BackgroundThrottlingPolicy::Disabled)
            .build()?;
    let handle = popover.app_handle().clone();
    popover.on_window_event(move |event| {
        if let WindowEvent::Focused(false) = event {
            handle
                .state::<MenuBarState>()
                .previous_focus
                .lock()
                .unwrap()
                .take();
            if let Some(window) = handle.get_webview_window(LABEL) {
                let _ = window.hide();
            }
        }
    });

    if let Some(window_menu) = app.menu().and_then(|menu| menu.get(WINDOW_SUBMENU_ID)) {
        if let Some(window_menu) = window_menu.as_submenu() {
            window_menu.append(&MenuItem::with_id(
                app,
                LABEL,
                "Menu Bar Timer",
                true,
                Some("CmdOrCtrl+Shift+T"),
            )?)?;
        }
    }

    TrayIconBuilder::with_id(LABEL)
        .icon_templated(Image::from_bytes(include_bytes!("../icons/menu-bar.png"))?)
        .tooltip("Minuform · Open timer")
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                rect,
                ..
            } = event
            {
                if let Err(error) = toggle(tray, rect) {
                    eprintln!("Could not open the Minuform timer: {error}");
                }
            }
        })
        .build(app)?;
    app.on_menu_event(|app, event| {
        if event.id() != LABEL {
            return;
        }
        let Some(tray) = app.tray_by_id(LABEL) else {
            return;
        };
        if let Ok(Some(rect)) = tray.rect() {
            let _ = toggle(&tray, rect);
        }
    });
    Ok(())
}

fn toggle(tray: &TrayIcon, rect: Rect) -> tauri::Result<()> {
    let app = tray.app_handle();
    let Some(window) = app.get_webview_window(LABEL) else {
        return Ok(());
    };
    if window.is_visible()? {
        return dismiss(app, &window, false);
    }
    // macOS tray events provide physical coordinates. Keep the window inside the
    // display's work area, including when the status item is near a screen edge.
    let origin = rect.position.to_physical::<f64>(1.0);
    let status_size = rect.size.to_physical::<f64>(1.0);
    let size = window.outer_size()?;
    let mut x = origin.x + (status_size.width - f64::from(size.width)) / 2.0;
    let mut y = origin.y + status_size.height;
    if let Some(display) =
        window.monitor_from_point(origin.x + status_size.width / 2.0, origin.y + 1.0)?
    {
        let area = display.work_area();
        let width = WIDTH * display.scale_factor();
        let left = f64::from(area.position.x);
        x = (origin.x + (status_size.width - width) / 2.0)
            .clamp(left, left + (f64::from(area.size.width) - width).max(0.0));
        let top = f64::from(area.position.y);
        let height = HEIGHT * display.scale_factor();
        y = y.clamp(top, top + (f64::from(area.size.height) - height).max(0.0));
    }
    window.set_position(PhysicalPosition::new(x.round() as i32, y.round() as i32))?;
    let previous_focus = match NSWorkspace::sharedWorkspace().frontmostApplication() {
        Some(frontmost) if frontmost.processIdentifier() != std::process::id() as i32 => {
            Some(FocusTarget::Application(frontmost))
        }
        _ if app
            .get_webview_window("main")
            .is_some_and(|main| main.is_focused().unwrap_or(false)) =>
        {
            Some(FocusTarget::MainWindow)
        }
        _ => None,
    };
    *app.state::<MenuBarState>().previous_focus.lock().unwrap() = previous_focus;
    window.show()?;
    window.set_focus()
}

#[tauri::command]
pub fn menu_bar_action(
    app: AppHandle,
    window: WebviewWindow,
    open_main: bool,
    review_sync: Option<bool>,
) -> tauri::Result<()> {
    if window.label() != LABEL {
        return Ok(());
    }
    dismiss(&app, &window, open_main)?;
    if open_main && review_sync == Some(true) {
        app.emit_to("main", "review-sync", ())?;
    }
    Ok(())
}

fn dismiss(app: &AppHandle, window: &WebviewWindow, open_main: bool) -> tauri::Result<()> {
    let previous_focus = app
        .state::<MenuBarState>()
        .previous_focus
        .lock()
        .unwrap()
        .take();
    window.hide()?;
    if open_main {
        return show_main(app);
    }
    match previous_focus {
        Some(FocusTarget::MainWindow) => {
            if let Some(main) = app.get_webview_window("main") {
                main.set_focus()?;
            }
        }
        Some(FocusTarget::Application(previous)) => {
            app.run_on_main_thread(move || restore_application_focus(&previous))?;
        }
        None => {}
    }
    Ok(())
}

#[allow(deprecated)]
fn restore_application_focus(previous: &NSRunningApplication) {
    use objc2::runtime::NSObjectProtocol;

    let Some(main_thread) = MainThreadMarker::new() else {
        return;
    };
    let app = NSApplication::sharedApplication(main_thread);
    if app.respondsToSelector(sel!(yieldActivationToApplication:)) {
        app.yieldActivationToApplication(previous);
        previous.activateFromApplication_options(
            &NSRunningApplication::currentApplication(),
            NSApplicationActivationOptions::empty(),
        );
    } else {
        previous.activateWithOptions(NSApplicationActivationOptions::ActivateIgnoringOtherApps);
    }
}

#[tauri::command]
pub async fn menu_bar_title(
    app: AppHandle,
    window: WebviewWindow,
    title: Option<String>,
) -> tauri::Result<()> {
    if window.label() == LABEL {
        if let Some(tray) = app.tray_by_id(LABEL) {
            tray.set_title(title)?;
        }
    }
    Ok(())
}
