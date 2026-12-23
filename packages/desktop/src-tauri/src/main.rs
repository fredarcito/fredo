#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
//! Fredo in the menu bar: runs the hub with the app's own Node and pairs the robot.

mod hub;
mod pet;
mod shell;

use std::{sync::Arc, thread, time::Duration};

use hub::{Hub, State, View};
use pet::Pet;
use serde_json::{json, Value};
use tauri::{
    image::Image,
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::TrayIconBuilder,
    AppHandle, Manager, RunEvent, WindowEvent,
};
use tauri_plugin_autostart::{MacosLauncher, ManagerExt};

/// How the system opens Fredo at login: in the menu bar, with no window.
const BACKGROUND: &str = "--background";
type HubState<'a> = tauri::State<'a, Arc<Hub>>;
type PetState<'a> = tauri::State<'a, Arc<Pet>>;

// `async` keeps these off the window's thread: they wait for the hub.
#[tauri::command(async)]
fn look(hub: HubState<'_>, pet: PetState<'_>) -> Value {
    let View { hub, robots, blocked, items } = hub.look();
    json!({ "hub": hub, "robots": robots, "blocked": blocked, "items": items, "pet": pet.look() })
}

#[tauri::command(async)]
fn show_pet(pet: PetState<'_>, on: bool) -> Result<(), String> {
    pet.show(on).map_err(|e| e.to_string())
}

#[tauri::command(async)]
fn change_pet(pet: PetState<'_>, settings: Value) -> Result<(), String> {
    pet.change(&settings).map_err(|e| e.to_string())
}

#[tauri::command(async)]
fn answer(hub: HubState<'_>, id: String, approved: bool, choice: Option<u8>) -> Result<(), String> {
    let mut body = json!({ "id": id, "approved": approved });
    if let Some(choice) = choice {
        body["choice"] = choice.into();
    }
    hub.person("answer", body)
}

#[tauri::command(async)]
fn read(hub: HubState<'_>, id: String) -> Result<(), String> {
    hub.person("dismiss", json!({ "id": id }))
}

#[tauri::command(async)]
fn greet(hub: HubState<'_>) -> Result<(), String> {
    hub.greet()
}

#[tauri::command(async)]
fn forget(hub: HubState<'_>, id: String) -> Result<(), String> {
    hub.forget(&id)
}

#[tauri::command(async)]
fn agents(hub: HubState<'_>) -> Result<Value, String> {
    hub.agents(&[])
}

#[tauri::command(async)]
fn connect_agent(hub: HubState<'_>, agent: String, on: bool) -> Result<Value, String> {
    hub.agents(&[if on { "connect" } else { "disconnect" }, &agent])
}

#[tauri::command(async)]
fn settings(app: AppHandle) -> Value {
    json!({
        "version": app.package_info().version.to_string(),
        "login": app.autolaunch().is_enabled().unwrap_or(false),
    })
}

#[tauri::command(async)]
fn open_at_login(app: AppHandle, on: bool) -> Result<(), String> {
    let login = app.autolaunch();
    if on { login.enable() } else { login.disable() }.map_err(|e| e.to_string())
}

/// System Settings, at the list of apps that may use the local network.
#[tauri::command(async)]
fn open_network_settings() -> Result<(), String> {
    std::process::Command::new("/usr/bin/open")
        .arg("x-apple.systempreferences:com.apple.preference.security?Privacy_LocalNetwork")
        .status()
        .map(drop)
        .map_err(|e| e.to_string())
}

/// Waits up to two minutes for the robot that shows this code.
#[tauri::command]
async fn pair(hub: HubState<'_>, code: String) -> Result<(), String> {
    // Another program's hub would use that program's network permission.
    if !hub.ours() {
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
        .plugin(tauri_plugin_single_instance::init(|app, _, _| show(app)))
        .plugin(tauri_plugin_autostart::init(MacosLauncher::LaunchAgent, Some(vec![BACKGROUND])))
        .invoke_handler(tauri::generate_handler![
            look, show_pet, change_pet, pair, answer, read, greet, forget, agents, connect_agent, settings, open_at_login, open_network_settings
        ])
        .setup(|app| {
            let hub = Arc::new(Hub::new(
                app.path().resource_dir()?.join("hub"),
                app.path().app_log_dir()?.join("hub.log"),
            )?);
            app.manage(hub.clone());
            let pet = Arc::new(Pet::new(
                app.path().resource_dir()?.join("pet/fredo_pet"),
                app.path().app_config_dir()?.join("settings.json"),
            ));
            app.manage(pet.clone());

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

            let repair = hub.clone();
            thread::spawn(move || {
                // Agents call the app by its place on disk, and it may have moved.
                if let Err(err) = repair.agents(&["repair"]) {
                    eprintln!("Fredo could not check its agents: {err}");
                }
            });
            thread::spawn(move || loop {
                hub.tend();
                if hub.ours() {
                    pet.tend(hub.key());
                }
                let _ = status.set_text(label(hub.state()));
                thread::sleep(Duration::from_secs(1));
            });
            if !std::env::args().any(|arg| arg == BACKGROUND) {
                show(app.handle());
            }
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
        RunEvent::Exit => {
            app.state::<Arc<Pet>>().stop();
            app.state::<Arc<Hub>>().stop();
        }
        #[cfg(target_os = "macos")]
        RunEvent::Reopen { .. } => show(app),
        _ => {}
    });
}
