//! HexSketch as a desktop application.
//!
//! The chemistry -- drawing, naming, reading and writing structures -- is the
//! same code that runs at hexsketch.com, running here in the window. This side
//! is what a window has and a page cannot: the operating system's own file
//! dialogs and file associations, a real menu bar, a window that opens where
//! it was left, a key kept in the Keychain or the Credential Manager, and an
//! OpenRouter client that no script in the window can reach.
//!
//! Why the editor is not rewritten in Rust: it is the same editor, and must
//! stay so. A structure drawn here and one drawn on the website are the same
//! structure, read by the same parser and named by the same rules, because
//! there is one of each and not two.

mod chat;
mod files;
mod menu;
mod signin;
mod state;

use hexsketch_store::{Recent, Settings, WindowState};
use tauri::{AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, Wry};

use state::App;

/// Put the editor's menus on the window as the operating system's own.
///
/// Called once the editor is up, and again when what is in the menus changes
/// (a file opened, so Open Recent is different). Building a menu must happen
/// on the thread the user interface runs on, which on macOS is the only thread
/// allowed to touch it.
#[tauri::command]
fn set_menu(app: AppHandle, tree: Vec<menu::Node>) -> Result<(), String> {
    let handle = app.clone();
    app.run_on_main_thread(move || {
        let live = handle.state::<menu::LiveMenu<Wry>>();
        match menu::build(&handle, &tree, &live) {
            Ok(built) => {
                let _ = handle.set_menu(built);
            }
            // A menu that will not build must not take the window with it: the
            // editor's own menu bar is still there, and still works.
            Err(err) => eprintln!("the menu bar could not be built: {err}"),
        }
    })
    .map_err(|e| e.to_string())
}

/// Grey out and tick the menu items to match the drawing as it is now.
#[tauri::command]
fn update_menu(app: AppHandle, states: Vec<menu::State>) -> Result<(), String> {
    let handle = app.clone();
    app.run_on_main_thread(move || {
        handle.state::<menu::LiveMenu<Wry>>().apply(&states);
    })
    .map_err(|e| e.to_string())
}

/// The settings as the window asks for them.
#[tauri::command]
fn settings_get(app: tauri::State<'_, App>) -> Settings {
    app.settings()
}

/// Remember the model the chat is on, so it opens on the same one.
#[tauri::command]
fn remember_model(app: tauri::State<'_, App>, model: String) {
    app.update(|s| s.model = Some(model));
}

/// Remember that the getting-started guide has been seen.
#[tauri::command]
fn remember_guide(app: tauri::State<'_, App>) {
    app.update(|s| s.guide_seen = true);
}

/// Remember where the window is and how big, for next time.
#[tauri::command]
fn remember_window(app: tauri::State<'_, App>, state: WindowState) {
    app.update(|s| s.window = state);
}

/// The files the File menu offers to open again.
#[tauri::command]
fn recent_files(app: tauri::State<'_, App>) -> Vec<Recent> {
    let mut settings = app.settings();
    settings.forget_missing();
    settings.recent
}

/// Where the settings file goes: beside the application's other data, which is
/// `~/Library/Application Support/com.hexsketch.desktop` on macOS and
/// `%APPDATA%\com.hexsketch.desktop` on Windows.
fn settings_path(app: &tauri::AppHandle) -> std::path::PathBuf {
    app.path()
        .app_config_dir()
        .unwrap_or_else(|_| std::env::temp_dir())
        .join("settings.json")
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let handle = app.handle().clone();
            app.manage(App::new(settings_path(&handle)));
            app.manage(menu::LiveMenu::<Wry>::default());

            // The menu itself arrives from the window once the editor is up,
            // because the editor is what knows the items.
            app.on_menu_event(|app, event| menu::clicked(app, event.id().as_ref()));

            // Open where it was left. A window placed off-screen -- a monitor
            // that is no longer there -- is left to the system to place.
            if let Some(window) = app.get_webview_window("main") {
                let saved = app.state::<App>().settings().window;
                let _ = window.set_size(LogicalSize::new(saved.width, saved.height));
                if let (Some(x), Some(y)) = (saved.x, saved.y) {
                    if x > -saved.width && y > -32.0 {
                        let _ = window.set_position(LogicalPosition::new(x, y));
                    }
                }
                if saved.maximised {
                    let _ = window.maximize();
                }
            }

            // A file the application was opened with: double-clicked, or chosen
            // with "Open with". The window is told once it is listening.
            if let Some(doc) = files::opened_with(&handle) {
                let handle = handle.clone();
                tauri::async_runtime::spawn(async move {
                    tokio::time::sleep(std::time::Duration::from_millis(400)).await;
                    let _ = handle.emit("opened-with", doc);
                });
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            set_menu,
            update_menu,
            settings_get,
            remember_model,
            remember_guide,
            remember_window,
            recent_files,
            files::open_dialog,
            files::open_file,
            files::save_dialog,
            files::save_open_file,
            files::open_file_path,
            files::close_file,
            chat::signed_in,
            chat::set_key,
            chat::models,
            chat::credit,
            chat::complete,
            chat::stop,
            signin::sign_in,
        ])
        .run(tauri::generate_context!())
        .expect("HexSketch could not start");
}
