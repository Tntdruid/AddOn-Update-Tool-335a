// AddOn Update Tool 3.3.5a, Tauri shell.
//
// The app itself is web code (dist-web): the shared backend runs in the webview
// and uses Tauri's plugins for files, dialogs, links and HTTP. Only a few things
// need native code and live here: starting Wow.exe, finding the app's own folder,
// keeping access tokens in Windows Credential Manager, and quitting.

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::path::PathBuf;

/// Name under which tokens are stored in Windows Credential Manager.
const SECRET_SERVICE: &str = "AddonUpdateTool-335a";

/// Folder of the running exe (the original tool lived in the WoW folder).
#[tauri::command]
fn exe_dir() -> Option<String> {
    std::env::current_exe()
        .ok()?
        .parent()
        .map(|p| p.to_string_lossy().into_owned())
}

/// Start Wow.exe. Refuses any other program, so the webview can't launch arbitrary files.
#[tauri::command]
fn launch_wow(exe: String, cwd: String) -> Result<(), String> {
    let path = PathBuf::from(&exe);
    let name = path.file_name().and_then(|n| n.to_str()).unwrap_or("");
    if !name.eq_ignore_ascii_case("wow.exe") {
        return Err("Only Wow.exe can be started".into());
    }
    if !path.is_file() {
        return Err(format!("{exe} was not found"));
    }
    std::process::Command::new(&path)
        .current_dir(&cwd)
        .spawn()
        .map(|_| ())
        .map_err(|e| format!("Could not start Wow.exe: {e}"))
}

fn secret_entry(host: &str) -> Result<keyring::Entry, String> {
    keyring::Entry::new(SECRET_SERVICE, host).map_err(|e| e.to_string())
}

#[tauri::command]
fn secret_get(host: String) -> Result<Option<String>, String> {
    match secret_entry(&host)?.get_password() {
        Ok(token) => Ok(Some(token)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

#[tauri::command]
fn secret_set(host: String, token: String) -> Result<(), String> {
    secret_entry(&host)?.set_password(&token).map_err(|e| e.to_string())
}

#[tauri::command]
fn secret_delete(host: String) -> Result<(), String> {
    match secret_entry(&host)?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(e.to_string()),
    }
}

#[tauri::command]
fn quit_app(app: tauri::AppHandle) {
    app.exit(0);
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_http::init())
        .invoke_handler(tauri::generate_handler![
            exe_dir,
            launch_wow,
            secret_get,
            secret_set,
            secret_delete,
            quit_app
        ])
        .run(tauri::generate_context!())
        .expect("error while running the app");
}
