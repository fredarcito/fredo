#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
//! Fredo in the menu bar: runs the hub with the app's own Node and pairs the robot.

mod hub;

use std::{sync::Arc, thread, time::Duration};

use hub::{Hub, State};
use tauri::{
    image::Image,
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::TrayIconBuilder,
    AppHandle, Manager, RunEvent, WindowEvent,
};

#[tauri::command]
fn state(hub: tauri::State<'_, Arc<Hub>>) -> State {
    hub.state()
}

/// Waits up to two minutes for the robot that shows this code.
#[tauri::command]
async fn pair(hub: tauri::State<'_, Arc<Hub>>, code: String) -> Result<(), String> {
    // Another program's hub would use that program's network permission.
    if !matches!(hub.state(), State::On { .. }) {
        return Err("no_hub".into());
    }
    tauri::async_runtime::spawn_blocking(move || hub::pair(&code))
        .await
        .map_err(|e| e.to_string())?
}

fn show(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.set_focus();
    }
}

fn label(state: State) -> String {
    match state {
        State::Starting => "Iniciando…".into(),
        State::On { robots: 0 } => "Hub andando, sin robot".into(),
        State::On { .. } => "Robot conectado".into(),
        State::Foreign => "Ya hay otro hub abierto".into(),
        State::Off => "El hub no arranca".into(),
    }
}

fn main() {
    let app = tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![state, pair])
        .setup(|app| {
            let hub = Arc::new(Hub::new(
                app.path().resource_dir()?.join("hub"),
                app.path().app_log_dir()?.join("hub.log"),
            ));
            app.manage(hub.clone());

            let status = MenuItem::with_id(app, "status", label(State::Starting), false, None::<&str>)?;
            let open = MenuItem::with_id(app, "open", "Abrir Fredo", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "Salir", true, None::<&str>)?;
            let line = PredefinedMenuItem::separator(app)?;
            TrayIconBuilder::new()
                .icon_templated(Image::from_bytes(include_bytes!("../icons/tray.png"))?)
                .tooltip("Fredo")
                .menu(&Menu::with_items(app, &[&status, &line, &open, &quit])?)
                .on_menu_event(|app, event| match event.id().as_ref() {
                    "open" => show(app),
                    "quit" => app.exit(0),
                    _ => {}
                })
                .build(app)?;

            thread::spawn(move || loop {
                hub.tend();
                let _ = status.set_text(label(hub.state()));
                thread::sleep(Duration::from_secs(1));
            });
            Ok(())
        })
        .on_window_event(|window, event| {
            // Fredo stays in the menu bar.
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = window.hide();
            }
        })
        .build(tauri::generate_context!())
        .expect("Fredo could not start");

    app.run(|app, event| match event {
        RunEvent::Exit => app.state::<Arc<Hub>>().stop(),
        #[cfg(target_os = "macos")]
        RunEvent::Reopen { .. } => show(app),
        _ => {}
    });
}
