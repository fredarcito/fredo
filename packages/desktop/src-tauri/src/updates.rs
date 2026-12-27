//! New versions of this app, from where they are published (release.sh). Each one brings the
//! robot's program that goes with it, so after this one the hub offers the robot's.

use std::sync::Arc;

use tauri::{async_runtime::spawn_blocking, AppHandle, State};
use tauri_plugin_updater::{Update, UpdaterExt};

use crate::hub::Hub;

/// Only one that was published looks for others: the ones made here would be replaced by them.
const PUBLISHED: bool = option_env!("FREDO_RELEASE").is_some();

async fn newer(app: &AppHandle) -> Result<Option<Update>, String> {
    if !PUBLISHED {
        return Ok(None);
    }
    app.updater().map_err(|e| e.to_string())?.check().await.map_err(|e| e.to_string())
}

/// The version that may be installed, if there is one.
#[tauri::command]
pub async fn app_update(app: AppHandle) -> Result<Option<String>, String> {
    Ok(newer(&app).await?.map(|update| update.version))
}

/// Installs it and opens it. Never in the middle of something the person asked for: closing
/// the hub would cut it.
#[tauri::command]
pub async fn update_app(app: AppHandle, hub: State<'_, Arc<Hub>>) -> Result<(), String> {
    let Some(update) = newer(&app).await? else { return Ok(()) };
    let bytes = update.download(|_, _| {}, || {}).await.map_err(|e| e.to_string())?;
    let hub = hub.inner().clone();
    let busy = spawn_blocking(move || hub.settings("update").is_ok_and(|now| now["busy"] == true || now["state"] == "going"));
    if busy.await.map_err(|e| e.to_string())? {
        return Err("busy".into());
    }
    update.install(bytes).map_err(|e| e.to_string())?;
    app.request_restart();
    Ok(())
}
