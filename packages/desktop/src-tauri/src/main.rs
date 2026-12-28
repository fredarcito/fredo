#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
//! Fredo in the menu bar: runs the hub with the app's own Node and pairs the robot.

mod hub;
mod menu;
mod pet;
mod prefs;
mod shell;
mod updates;

use std::{sync::Arc, thread, time::Duration};

use hub::{Hub, State, View};
use menu::Menu as Popover;
use pet::Pet;
use prefs::Prefs;
use serde_json::{json, Value};
use tauri::{
    image::Image,
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Manager, RunEvent, WindowEvent,
};
use tauri_plugin_autostart::{MacosLauncher, ManagerExt};

/// How the system opens Fredo at login: in the menu bar, with no window.
const BACKGROUND: &str = "--background";
/// Shows the first run again, to try it.
const WELCOME: &str = "--welcome";
/// Opens the menu under the icon of the Fredo that is already running.
const MENU: &str = "--menu";
const TRAY: &str = "fredo";
/// The person finished the first run, in the preferences.
const WELCOMED: &str = "welcomed";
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
fn calls(hub: HubState<'_>) -> Result<Value, String> {
    hub.settings("call")
}

#[tauri::command(async)]
fn voice(hub: HubState<'_>) -> Result<Value, String> {
    hub.settings("voice")
}

#[tauri::command(async)]
fn set_voice(hub: HubState<'_>, change: Value) -> Result<(), String> {
    hub.person("voice/settings", change)
}

#[tauri::command(async)]
fn mac_leave(hub: HubState<'_>) -> Result<Value, String> {
    hub.settings("mac")
}

#[tauri::command(async)]
fn set_mac_leave(hub: HubState<'_>, on: bool) -> Result<(), String> {
    hub.person("mac/settings", json!({ "on": on }))
}

#[tauri::command(async)]
fn hands(hub: HubState<'_>) -> Result<Value, String> {
    hub.settings("hands")
}

#[tauri::command(async)]
fn set_hands(hub: HubState<'_>, change: Value) -> Result<(), String> {
    hub.person("hands/settings", change)
}

#[tauri::command(async)]
fn notes(hub: HubState<'_>) -> Result<Value, String> {
    hub.kept("notes")
}

#[tauri::command(async)]
fn change_notes(hub: HubState<'_>, act: String, body: Value) -> Result<(), String> {
    match act.as_str() {
        "add" | "forget" | "restore" => hub.person(&format!("notes/{act}"), body),
        _ => Err("invalid".into()),
    }
}

/// What Fredo does by himself: routines and follow-ups.
#[tauri::command(async)]
fn routines(hub: HubState<'_>) -> Result<Value, String> {
    hub.kept("routines")
}

#[tauri::command(async)]
fn change_routines(hub: HubState<'_>, act: String, body: Value) -> Result<(), String> {
    match act.as_str() {
        "pause" | "resume" | "forget" | "restore" | "now" => {
            hub.person(&format!("routines/{act}"), body)
        }
        _ => Err("invalid".into()),
    }
}

/// What Fredo remembers of the person.
#[tauri::command(async)]
fn memory(hub: HubState<'_>) -> Result<Value, String> {
    hub.kept("memory")
}

#[tauri::command(async)]
fn change_memory(hub: HubState<'_>, act: String, body: Value) -> Result<(), String> {
    match act.as_str() {
        "add" | "change" | "forget" | "restore" | "learn" | "clear" => hub.person(&format!("memory/{act}"), body),
        _ => Err("invalid".into()),
    }
}

/// What turns the meetings into text.
#[tauri::command(async)]
fn meetings(hub: HubState<'_>) -> Result<Value, String> {
    hub.settings("meetings")
}

/// The meetings, or only those where some words are.
#[tauri::command(async)]
fn meeting_list(hub: HubState<'_>, words: String) -> Result<Value, String> {
    hub.kept(&format!("meetings/list?words={}", hub::escape(&words)))
}

#[tauri::command(async)]
fn meeting(hub: HubState<'_>, id: String) -> Result<Value, String> {
    hub.kept(&format!("meetings/one/{}", hub::escape(&id)))
}

#[tauri::command(async)]
fn meeting_sound(hub: HubState<'_>, id: String) -> Result<tauri::ipc::Response, String> {
    hub.sound(&id).map(tauri::ipc::Response::new)
}

#[tauri::command(async)]
fn change_meeting(hub: HubState<'_>, act: String, body: Value) -> Result<(), String> {
    match act.as_str() {
        "summarize" | "delete" | "remind" => hub.person(&format!("meetings/{act}"), body),
        _ => Err("invalid".into()),
    }
}

/// Downloads it, stops the download or deletes it.
#[tauri::command(async)]
fn get_scribe(hub: HubState<'_>, act: String) -> Result<(), String> {
    match act.as_str() {
        "download" | "stop" | "remove" => hub.person(&format!("meetings/{act}"), json!({})),
        _ => Err("invalid".into()),
    }
}

/// Whether the robot can reach this computer from another network.
#[tauri::command(async)]
fn away(hub: HubState<'_>) -> Result<Value, String> {
    hub.settings("away")
}

#[tauri::command(async)]
fn set_away(hub: HubState<'_>, on: bool) -> Result<(), String> {
    hub.person("away/settings", json!({ "on": on }))
}

/// Gets the voices, or stops getting them.
#[tauri::command(async)]
fn get_voices(hub: HubState<'_>, on: bool) -> Result<(), String> {
    hub.person(if on { "voice/download" } else { "voice/stop" }, json!({}))
}

/// Fredo says something on the robot, to compare how he sounds.
#[tauri::command(async)]
fn try_voice(hub: HubState<'_>, tone: String) -> Result<(), String> {
    hub.person("voice/try", json!({ "tone": tone }))
}

#[tauri::command(async)]
fn set_calls(hub: HubState<'_>, on: bool, to: String, minutes: u32) -> Result<(), String> {
    hub.person("call/settings", json!({ "on": on, "to": to, "minutes": minutes }))
}

#[tauri::command(async)]
fn call_now(hub: HubState<'_>) -> Result<(), String> {
    hub.person("call/now", json!({}))
}

#[tauri::command(async)]
fn assistants(hub: HubState<'_>, change: Option<Value>) -> Result<Value, String> {
    hub.assistant("agents", change)
}

#[tauri::command(async)]
fn models(hub: HubState<'_>, agent: String, profile: Option<String>) -> Result<Value, String> {
    hub.models(&agent, profile.as_deref())
}

/// Whether the robot's program is the one that goes with this app, and how its update goes.
#[tauri::command(async)]
fn robot_update(hub: HubState<'_>) -> Result<Value, String> {
    hub.settings("update")
}

#[tauri::command(async)]
fn update_robot(hub: HubState<'_>) -> Result<(), String> {
    hub.person("update/start", json!({}))
}

#[tauri::command(async)]
fn add_network(hub: HubState<'_>, name: String, password: String) -> Result<(), String> {
    hub.person_within(std::time::Duration::from_secs(10), "network/add", json!({ "name": name, "password": password }))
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
fn settings(app: AppHandle, prefs: tauri::State<'_, Arc<Prefs>>) -> Value {
    json!({
        "welcomed": prefs.get(WELCOMED),
        "welcome": has_arg(WELCOME),
        "version": app.package_info().version.to_string(),
        "login": app.autolaunch().is_enabled().unwrap_or(false),
    })
}

#[tauri::command(async)]
fn welcomed(prefs: tauri::State<'_, Arc<Prefs>>) -> Result<(), String> {
    prefs.set(WELCOMED, true).map_err(|e| e.to_string())
}

/// The menu's page is drawn, this tall.
#[tauri::command]
fn menu_ready(app: AppHandle, popover: tauri::State<'_, Popover>, height: f64) -> Result<(), String> {
    popover.ready(&app, height).map_err(|e| e.to_string())
}

/// From the menu: the window, at one of its sections.
#[tauri::command]
fn open_window(app: AppHandle, popover: tauri::State<'_, Popover>, tab: Option<String>) {
    popover.close(&app);
    show(&app);
    if let (Some(tab), Some(window)) = (tab, app.get_webview_window("main")) {
        let _ = window.eval(format!("go({})", json!(tab)));
    }
}

#[tauri::command]
fn close_menu(app: AppHandle, popover: tauri::State<'_, Popover>) {
    popover.close(&app);
}

#[tauri::command]
fn quit(app: AppHandle) {
    app.exit(0);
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

fn has_arg(name: &str) -> bool {
    std::env::args().any(|arg| arg == name)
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
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_single_instance::init(|app, args, _| {
            let icon = app.tray_by_id(TRAY).and_then(|tray| tray.rect().ok().flatten());
            match icon {
                Some(icon) if args.iter().any(|arg| arg == MENU) => app.state::<Popover>().toggle(app, icon),
                _ => show(app),
            }
        }))
        .plugin(tauri_plugin_autostart::init(MacosLauncher::LaunchAgent, Some(vec![BACKGROUND])))
        .invoke_handler(tauri::generate_handler![
            look, show_pet, change_pet, pair, answer, read, calls, set_calls, call_now, voice, set_voice, try_voice, get_voices, mac_leave, set_mac_leave, hands, set_hands, notes, change_notes, routines, change_routines, memory, change_memory, meeting_list, meeting, meeting_sound, change_meeting, meetings, get_scribe, away, set_away, assistants, models, greet, forget, agents, connect_agent, settings, open_at_login, open_network_settings,
            welcomed, menu_ready, open_window, close_menu, quit,
            robot_update, update_robot, add_network, updates::app_update, updates::update_app
        ])
        .setup(|app| {
            let hub = Arc::new(Hub::new(
                app.path().resource_dir()?.join("hub"),
                app.path().app_log_dir()?.join("hub.log"),
            )?);
            app.manage(hub.clone());
            let prefs = Arc::new(Prefs::new(app.path().app_config_dir()?.join("settings.json")));
            app.manage(prefs.clone());
            app.manage(Popover::default());
            let pet = Arc::new(Pet::new(
                app.path().resource_dir()?.join("pet/fredo_pet"),
                prefs,
            ));
            app.manage(pet.clone());

            let status = MenuItem::with_id(app, "status", label(State::Starting), false, None::<&str>)?;
            let open = MenuItem::with_id(app, "open", "Abrir Fredo", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "Salir", true, None::<&str>)?;
            let line = PredefinedMenuItem::separator(app)?;
            TrayIconBuilder::with_id(TRAY)
                .icon_templated(Image::from_bytes(include_bytes!("../icons/tray.png"))?)
                .tooltip("Fredo")
                .menu(&Menu::with_items(app, &[&status, &line, &open, &quit])?)
                // The design's menu, on a click. This plain one stays on the other button,
                // and on Linux, where a click tells us nothing.
                .show_menu_on_left_click(false)
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click { rect, button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
                        let app = tray.app_handle();
                        app.state::<Popover>().toggle(app, rect);
                    }
                })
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
            if !has_arg(BACKGROUND) {
                show(app.handle());
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            let app = window.app_handle();
            match event {
                WindowEvent::Focused(false) if window.label() == "menu" => app.state::<Popover>().close(app),
                // Fredo stays in the menu bar.
                WindowEvent::CloseRequested { api, .. } => {
                    api.prevent_close();
                    let _ = window.hide();
                }
                _ => {}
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
