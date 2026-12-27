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

mod account;
mod chat;
mod files;
#[cfg(any(target_os = "macos", test))]
mod install;
mod menu;
mod signin;
mod state;

use hexsketch_store::{Recent, WindowState};
use tauri::{AppHandle, LogicalPosition, LogicalSize, Manager, Wry};

use state::App;

/// A rectangle in logical pixels: a window, or the part of a screen that
/// windows are allowed to sit in.
#[derive(Clone, Copy, Debug, PartialEq)]
struct Rect {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}

/// The usable part of every screen attached right now, in logical pixels.
///
/// The work area, not the whole screen, so the menu bar, the dock and the
/// taskbar do not count as somewhere a window can live.
fn screens_of(window: &tauri::WebviewWindow) -> Vec<Rect> {
    let Ok(monitors) = window.available_monitors() else {
        return Vec::new();
    };
    monitors
        .iter()
        .map(|m| {
            let scale = m.scale_factor();
            let area = m.work_area();
            Rect {
                x: f64::from(area.position.x) / scale,
                y: f64::from(area.position.y) / scale,
                width: f64::from(area.size.width) / scale,
                height: f64::from(area.size.height) / scale,
            }
        })
        .collect()
}

/// Whether a window put here would land somewhere the user can get at it.
///
/// A window remembers where it was, and a laptop does not stay on one screen:
/// it is docked to a monitor on the bench and carried away again. A window
/// last closed on a screen that has since been unplugged would reopen at
/// coordinates that are now nowhere -- invisible, and impossible to drag back,
/// because dragging a window means taking hold of a title bar you can see.
/// HexSketch would look as though it had not started at all.
///
/// So: enough of the title bar has to be on a screen to take hold of. A strip
/// of it, not merely a corner, and none of it above the top of the work area,
/// where the bar itself would be out of reach behind the menu bar.
fn reachable(window: Rect, screens: &[Rect]) -> bool {
    /// How much of the title bar must be on a screen to be grabbed, in logical
    /// pixels: a narrower window than this only has to be on a screen at all.
    const GRIP: f64 = 80.0;
    /// How much room the title bar itself needs above the foot of the screen.
    const BAR: f64 = 24.0;
    screens.iter().any(|s| {
        let shared = (window.x + window.width).min(s.x + s.width) - window.x.max(s.x);
        shared >= GRIP.min(window.width) && window.y >= s.y - 1.0 && window.y <= s.y + s.height - BAR
    })
}

/// Room for a title bar: the tallest is Windows', at 32.
const TITLE: f64 = 32.0;

/// The middle of a screen, for a window with nowhere to go back to.
///
/// Worked out rather than asked for: the system centres a window by the size it
/// has at that moment, which is not yet the size it has just been given.
fn centred(window: Rect, screen: Rect) -> Rect {
    Rect {
        x: screen.x + ((screen.width - window.width) / 2.0).max(0.0),
        y: screen.y + ((screen.height - TITLE - window.height) / 2.0).max(0.0),
        ..window
    }
}

/// The same window, no bigger than the screen it is on.
///
/// The size asked for on the first day is a comfortable one for most screens
/// and too big for a few, and one remembered from a monitor on the bench is
/// too big for the laptop carried away from it. The system shortens a window
/// that is too tall and leaves one that is too wide running off the edge, with
/// whatever sits at the right of it out of sight. `place` is the inside of the
/// window; the title bar needs room of its own above it.
fn fitted(place: Rect, screens: &[Rect]) -> Rect {
    let shared = |s: &Rect| {
        let w = (place.x + place.width).min(s.x + s.width) - place.x.max(s.x);
        let h = (place.y + place.height).min(s.y + s.height) - place.y.max(s.y);
        w.max(0.0) * h.max(0.0)
    };
    // The screen most of it is on; the first of them when it is on none.
    let Some(on) = screens
        .iter()
        .copied()
        .reduce(|a, b| if shared(&b) > shared(&a) { b } else { a })
    else {
        return place;
    };
    let mut fit = place;
    if place.width > on.width {
        fit.width = on.width;
        fit.x = on.x;
    }
    if place.height > on.height - TITLE {
        fit.height = on.height - TITLE;
        fit.y = on.y;
    }
    fit
}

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

/// Put the menu bar away while the sign-in covers the editor, and back after.
/// On a Mac it belongs to the screen, and stays.
#[tauri::command]
fn show_menu(window: tauri::WebviewWindow, shown: bool) -> Result<(), String> {
    #[cfg(not(target_os = "macos"))]
    return if shown { window.show_menu() } else { window.hide_menu() }.map_err(|e| e.to_string());
    #[cfg(target_os = "macos")]
    {
        let _ = (window, shown);
        Ok(())
    }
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

/// The paper the print dialog opens with, in points.
///
/// A page says its own size in a style sheet, and WebKit on a Mac does not
/// listen: a drawing on A4 came out on US Letter with its foot cut off, and one
/// on its side came out upright. The dialog starts from the print settings all
/// of the application shares, so the size is put there. Nothing to do anywhere
/// else, where the page is taken at its word.
#[tauri::command]
fn set_paper(app: AppHandle, width: f64, height: f64) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    return app
        .run_on_main_thread(move || {
            let info = objc2_app_kit::NSPrintInfo::sharedPrintInfo();
            info.setPaperSize(objc2_foundation::NSSize::new(width, height));
        })
        .map_err(|e| e.to_string());
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (app, width, height);
        Ok(())
    }
}

/// Remember where the window is and how big, for next time.
///
/// A maximised window measures the whole screen, and that is not a size to
/// come back to: remembering it would mean the window stayed the size of the
/// screen when it was restored down, with nothing smaller left to return to.
/// So while it is maximised only the flag is kept, and the last size the user
/// actually chose stands behind it.
#[tauri::command]
fn remember_window(app: tauri::State<'_, App>, state: WindowState) {
    app.update(|s| s.window = keep_window(s.window, state));
}

/// What to store, given what is already stored and what the window reports.
fn keep_window(stored: WindowState, reported: WindowState) -> WindowState {
    if reported.maximised {
        WindowState {
            maximised: true,
            ..stored
        }
    } else {
        reported
    }
}

/// The files the File menu offers to open again.
#[tauri::command]
fn recent_files(app: tauri::State<'_, App>) -> Vec<Recent> {
    let mut settings = app.settings();
    settings.forget_missing();
    settings.recent
}

/// Empty the Open Recent list. The files themselves are left alone.
#[tauri::command]
fn clear_recent(app: tauri::State<'_, App>) {
    app.update(|s| s.recent.clear());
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
    // Opened from the disk image it came on: it puts itself in Applications, and starts again from there.
    #[cfg(target_os = "macos")]
    if install::from_disk_image() {
        return;
    }

    let builder = tauri::Builder::default();

    // Must come before the other plugins, and only where it is needed: on
    // Windows and Linux a file double-clicked while HexSketch is open starts a
    // second copy of the application, which this hands back to the window that
    // is already there. macOS reuses the running application itself.
    #[cfg(any(target_os = "windows", target_os = "linux"))]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
        if let Some(path) = files::file_in_args(argv.into_iter().map(std::ffi::OsString::from)) {
            files::accept(app, &path);
        }
        if let Some(window) = app.get_webview_window("main") {
            // Focus alone leaves a minimised window where it is, on the taskbar.
            let _ = window.unminimize();
            let _ = window.set_focus();
        }
    }));

    let commands: Box<dyn Fn(tauri::ipc::Invoke<Wry>) -> bool + Send + Sync> = Box::new(tauri::generate_handler![
        account::account_status,
        account::account_code,
        account::account_verify,
        account::account_create,
        account::account_browser,
        account::account_user,
        account::account_renew,
        account::account_sign_out,
        set_menu,
        show_menu,
        update_menu,
        remember_window,
        set_paper,
        menu::open_with_alt,
        recent_files,
        clear_recent,
        files::open_dialog,
        files::open_file,
        files::save_dialog,
        files::save_open_file,
        files::open_file_path,
        files::close_file,
        files::adopt_file,
        files::take_pending_file,
        chat::signed_in,
        chat::keys_remembered,
        chat::set_key,
        chat::models,
        chat::complete,
        chat::stop,
        signin::sign_in,
    ]);

    builder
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
            // that is no longer there -- goes in the middle of one that is.
            if let Some(window) = app.get_webview_window("main") {
                let saved = app.state::<App>().settings().window;
                let screens = screens_of(&window);
                let home = screens.first().map_or((0.0, 0.0), |s| (s.x, s.y));
                let place = fitted(
                    Rect {
                        x: saved.x.unwrap_or(home.0),
                        y: saved.y.unwrap_or(home.1),
                        width: saved.width,
                        height: saved.height,
                    },
                    &screens,
                );
                let _ = window.set_size(LogicalSize::new(place.width, place.height));
                // No monitors reported at all: nothing to judge it by, so the
                // saved place is as good a guess as any.
                let known = saved.x.is_some() && saved.y.is_some();
                let place = if known && (screens.is_empty() || reachable(place, &screens)) {
                    Some(place)
                } else {
                    screens.first().map(|s| centred(place, *s))
                };
                if let Some(place) = place {
                    let _ = window.set_position(LogicalPosition::new(place.x, place.y));
                }
                if saved.maximised {
                    let _ = window.maximize();
                }
            }

            // A file named on the command line, which is how Windows and
            // Linux say "open this": left for the window, which asks for it as
            // soon as it is up. Nothing is timed and nothing is pushed, so a
            // slow start cannot lose the file. macOS says it another way --
            // see the event loop at the foot of this file.
            if let Some(path) = files::file_in_args(std::env::args_os()) {
                files::accept(&handle, &path);
            }
            Ok(())
        })
        // Every command comes past here first, so none can be forgotten.
        .invoke_handler(move |invoke| {
            let app = invoke.message.webview_ref().state::<App>();
            if !account::allowed(invoke.message.command(), &app.account) {
                invoke.resolver.reject("Sign in to HexSketch first");
                return true;
            }
            commands(invoke)
        })
        .build(tauri::generate_context!())
        .expect("HexSketch could not start")
        .run(|_app, _event| {
            // How a file association works on macOS, and the only way it does:
            // Finder does not start the application again with the file on the
            // command line, it tells the running application to open it. A
            // double-clicked .cdxml arrives here and nowhere else.
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Opened { urls } = &_event {
                files::accept_urls(_app, urls);
            }
        });
}

#[cfg(test)]
mod tests {
    use super::{centred, fitted, keep_window, reachable, Rect, WindowState};

    fn window(width: f64, height: f64, maximised: bool) -> WindowState {
        WindowState {
            width,
            height,
            x: Some(100.0),
            y: Some(80.0),
            maximised,
        }
    }

    #[test]
    fn maximising_does_not_eat_the_size_to_come_back_to() {
        let chosen = window(900.0, 600.0, false);
        // Maximised, the window measures the whole screen.
        let kept = keep_window(chosen, window(1920.0, 1080.0, true));
        assert!(kept.maximised);
        assert_eq!((kept.width, kept.height), (900.0, 600.0));
        // Restored down and resized, the new size is the one to keep.
        let kept = keep_window(kept, window(1100.0, 700.0, false));
        assert!(!kept.maximised);
        assert_eq!((kept.width, kept.height), (1100.0, 700.0));
    }

    /// A laptop screen, with room taken off the top for a menu bar.
    const LAPTOP: Rect = Rect {
        x: 0.0,
        y: 25.0,
        width: 1512.0,
        height: 920.0,
    };
    /// A monitor to the left of it, as a second screen often is.
    const BENCH: Rect = Rect {
        x: -2560.0,
        y: 0.0,
        width: 2560.0,
        height: 1440.0,
    };

    fn at(x: f64, y: f64) -> Rect {
        Rect {
            x,
            y,
            width: 1280.0,
            height: 860.0,
        }
    }

    #[test]
    fn a_window_on_the_only_screen_is_left_where_it_was() {
        assert!(reachable(at(100.0, 100.0), &[LAPTOP]));
        // Hard against the top left of the work area.
        assert!(reachable(at(0.0, 25.0), &[LAPTOP]));
    }

    #[test]
    fn the_screen_it_was_on_is_gone() {
        // Saved while docked, reopened on the laptop alone: far off to the
        // left, where nothing can reach it.
        let docked = at(-2000.0, 300.0);
        assert!(reachable(docked, &[BENCH, LAPTOP]), "still fine while docked");
        assert!(!reachable(docked, &[LAPTOP]), "undocked, it is nowhere");
    }

    #[test]
    fn a_sliver_on_screen_is_not_enough_to_grab() {
        // Forty pixels of a 1280-wide window showing at the right edge.
        assert!(!reachable(at(1472.0, 400.0), &[LAPTOP]));
        // A hundred is enough to take hold of and drag back.
        assert!(reachable(at(1412.0, 400.0), &[LAPTOP]));
    }

    #[test]
    fn the_title_bar_must_not_be_off_the_top_or_the_bottom() {
        // Above the work area: the bar is behind the menu bar, unreachable,
        // even though most of the window is on screen.
        assert!(!reachable(at(200.0, -40.0), &[LAPTOP]));
        // Below the foot of the screen.
        assert!(!reachable(at(200.0, 1000.0), &[LAPTOP]));
        // Low, but with the bar still showing.
        assert!(reachable(at(200.0, 900.0), &[LAPTOP]));
    }

    #[test]
    fn a_window_narrower_than_the_grip_only_has_to_be_on_a_screen() {
        let narrow = Rect {
            x: 1482.0,
            y: 400.0,
            width: 30.0,
            height: 400.0,
        };
        assert!(reachable(narrow, &[LAPTOP]));
    }

    #[test]
    fn nothing_is_reachable_when_no_screen_is_attached() {
        assert!(!reachable(at(100.0, 100.0), &[]));
    }

    #[test]
    fn a_window_with_nowhere_to_be_goes_in_the_middle() {
        let window = Rect {
            x: 0.0,
            y: 0.0,
            width: 1280.0,
            height: 860.0,
        };
        let got = centred(window, LAPTOP);
        assert_eq!((got.x, got.y), (116.0, 39.0));
        assert_eq!((got.width, got.height), (1280.0, 860.0));
        // As big as the screen: at its corner, never off the top of it.
        let full = fitted(window, &[BENCH]);
        assert!(centred(Rect { height: 1500.0, ..full }, BENCH).y >= BENCH.y);
    }

    #[test]
    fn a_window_is_never_bigger_than_its_screen() {
        let small = Rect {
            x: 0.0,
            y: 25.0,
            width: 1024.0,
            height: 681.0,
        };
        let first_day = Rect {
            x: 0.0,
            y: 25.0,
            width: 1280.0,
            height: 860.0,
        };
        let got = fitted(first_day, &[small]);
        assert_eq!((got.x, got.y, got.width, got.height), (0.0, 25.0, 1024.0, 649.0));
        // Where there is room for it, it is left exactly as it was.
        let usual = Rect { x: 90.0, ..first_day };
        assert_eq!(fitted(usual, &[LAPTOP]), usual);
        // Judged by the screen it is on, not the biggest there is.
        let docked = Rect {
            x: -2500.0,
            y: 10.0,
            width: 2000.0,
            height: 1300.0,
        };
        assert_eq!(fitted(docked, &[LAPTOP, BENCH]), docked);
        assert_eq!(fitted(docked, &[LAPTOP]).width, LAPTOP.width);
        assert_eq!(fitted(docked, &[]), docked);
    }
}
