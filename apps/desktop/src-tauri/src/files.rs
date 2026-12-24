//! Opening and saving through the operating system's own dialogs.
//!
//! The chemistry stays in the page: Rust finds the file and hands over its
//! contents, the editor reads it with the same code the website uses, and on
//! the way out the editor writes the bytes and Rust puts them where the user
//! asked. The two sides agree on nothing but bytes and a path, so a format
//! HexSketch gains needs no change here beyond its name in the dialog.

use std::path::{Path, PathBuf};

use base64::Engine;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_dialog::DialogExt;

use crate::state::App;

/// A file handed to the page. Text where the format is text, bytes where it is
/// not (a PNG with a structure hidden in it), so the page never has to guess.
/// Clone, because a file the application was opened with is sent to the window
/// as an event, and Tauri clones an event's payload for each listener.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Document {
    pub path: String,
    pub name: String,
    pub text: Option<String>,
    /// Base64, for a format that is not text.
    pub bytes: Option<String>,
}

/// What the page sends to be written.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Contents {
    /// One of the two is given: text for CDXML, a molfile or SVG, bytes for a
    /// PNG or a PDF.
    pub text: Option<String>,
    pub bytes: Option<String>,
}

/// The formats the editor can read, as the dialog offers them.
const READABLE: &[(&str, &[&str])] = &[
    ("Structures", &["cdxml", "xml", "mol", "sdf", "png"]),
    ("ChemDraw XML", &["cdxml", "xml"]),
    ("Molfile", &["mol", "sdf"]),
    ("PNG with a structure in it", &["png"]),
];

/// Whether a file is read as text or as bytes, by its name.
fn is_text(path: &Path) -> bool {
    !matches!(
        path.extension()
            .and_then(|e| e.to_str())
            .map(str::to_ascii_lowercase)
            .as_deref(),
        Some("png") | Some("pdf")
    )
}

fn read(path: &Path) -> Result<Document, String> {
    let name = path
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    let raw = std::fs::read(path).map_err(|e| format!("{name} could not be opened: {e}"))?;
    let doc = if is_text(path) {
        let text = String::from_utf8(raw)
            .map_err(|_| format!("{name} is not a text file, so it is not a structure HexSketch can read"))?;
        Document {
            path: path.display().to_string(),
            name,
            text: Some(text),
            bytes: None,
        }
    } else {
        Document {
            path: path.display().to_string(),
            name,
            text: None,
            bytes: Some(base64::engine::general_purpose::STANDARD.encode(&raw)),
        }
    };
    Ok(doc)
}

/// Ask for a file and read it. `None` when the user cancels.
#[tauri::command]
pub async fn open_dialog(window: tauri::Window) -> Result<Option<Document>, String> {
    let mut dialog = window.dialog().file().set_title("Open a structure");
    for (name, exts) in READABLE {
        dialog = dialog.add_filter(*name, exts);
    }
    // The dialog runs on its own thread; the window carries on meanwhile.
    let (tx, rx) = tokio::sync::oneshot::channel();
    dialog.pick_file(move |picked| {
        let _ = tx.send(picked);
    });
    let Ok(Some(picked)) = rx.await else { return Ok(None) };
    let path = picked.into_path().map_err(|e| e.to_string())?;
    Ok(Some(read(&path)?))
}

/// Read a file the application already knows of: one chosen from Open Recent,
/// one dropped on the window, or one the operating system opened HexSketch for.
#[tauri::command]
pub fn open_file(path: String) -> Result<Document, String> {
    read(&PathBuf::from(path))
}

/// This file is the document the window is showing: what Save writes over,
/// and what Open Recent offers again.
///
/// Said by the window and not taken for granted when a file is read, because
/// only the window knows whether the editor could make sense of it. A file
/// that fails to open must not become the document: the next Save would write
/// the drawing still on screen straight over it.
#[tauri::command]
pub fn adopt_file(app: State<'_, App>, path: String) {
    remember(&app, &PathBuf::from(path));
}

fn remember(app: &App, path: &Path) {
    app.update(|s| s.remember(path));
    *app.open_path.lock().expect("the open file") = Some(path.to_path_buf());
}

/// Where a document can be written, as the dialog offers it.
fn savable(kind: &str) -> (&'static str, &'static [&'static str]) {
    match kind {
        "mol" => ("Molfile", &["mol"]),
        "png" => ("PNG picture", &["png"]),
        "pdf" => ("PDF", &["pdf"]),
        "svg" => ("SVG picture", &["svg"]),
        "smi" => ("SMILES", &["smi"]),
        _ => ("ChemDraw XML", &["cdxml"]),
    }
}

fn write(path: &Path, contents: &Contents) -> Result<(), String> {
    let name = path
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    let failed = |e: std::io::Error| format!("{name} could not be saved: {e}");
    if let Some(text) = &contents.text {
        std::fs::write(path, text).map_err(failed)
    } else if let Some(bytes) = &contents.bytes {
        let raw = base64::engine::general_purpose::STANDARD
            .decode(bytes)
            .map_err(|e| format!("{name} could not be saved: {e}"))?;
        std::fs::write(path, raw).map_err(failed)
    } else {
        Err(format!("{name} was given nothing to save"))
    }
}

/// Ask where to put a document and write it. Returns the path written, or
/// `None` when the user cancels.
#[tauri::command]
pub async fn save_dialog(
    window: tauri::Window,
    app: State<'_, App>,
    name: String,
    kind: String,
    contents: Contents,
) -> Result<Option<String>, String> {
    let (label, exts) = savable(&kind);
    let (tx, rx) = tokio::sync::oneshot::channel();
    window
        .dialog()
        .file()
        .set_title("Save as")
        .set_file_name(&name)
        .add_filter(label, exts)
        .save_file(move |picked| {
            let _ = tx.send(picked);
        });
    let Ok(Some(picked)) = rx.await else { return Ok(None) };
    let mut path = picked.into_path().map_err(|e| e.to_string())?;
    // A user who typed a bare name gets the extension they chose in the dialog.
    if path.extension().is_none() {
        if let Some(ext) = exts.first() {
            path.set_extension(ext);
        }
    }
    write(&path, &contents)?;
    // Only a drawing saved as a drawing is the document now: a picture exported
    // from it is not what Save would write over.
    if matches!(kind.as_str(), "cdxml" | "mol") {
        remember(&app, &path);
    }
    Ok(Some(path.display().to_string()))
}

/// Write over the file the window is showing. `None` when there is none yet,
/// which the page answers by asking where to put it.
#[tauri::command]
pub fn save_open_file(app: State<'_, App>, contents: Contents) -> Result<Option<String>, String> {
    let path = app.open_path.lock().expect("the open file").clone();
    let Some(path) = path else { return Ok(None) };
    write(&path, &contents)?;
    Ok(Some(path.display().to_string()))
}

/// The file the window is showing, for the title bar.
#[tauri::command]
pub fn open_file_path(app: State<'_, App>) -> Option<String> {
    app.open_path
        .lock()
        .expect("the open file")
        .as_ref()
        .map(|p| p.display().to_string())
}

/// Forget which file is open, as New does.
#[tauri::command]
pub fn close_file(app: State<'_, App>) {
    *app.open_path.lock().expect("the open file") = None;
}

/// The file the window should open next, if one is waiting.
///
/// Taken, not read: whoever asks first gets it and it is gone. The window asks
/// once as it starts, and again whenever it is told one has arrived, so a file
/// is opened exactly once however it turned up and whichever got there first.
#[tauri::command]
pub fn take_pending_file(app: State<'_, App>) -> Option<Document> {
    app.pending.lock().expect("the waiting file").take()
}

/// Read a file the operating system has handed over and leave it for the
/// window, then say so. True when there was something to hand over.
///
/// The window is only told, not given: a file that arrives before the window
/// is listening still waits, and one that arrives after is picked up at once.
/// That the window may be told twice does not matter, because the second ask
/// finds nothing.
pub fn accept(app: &AppHandle, path: &Path) -> bool {
    let Ok(doc) = read(path) else { return false };
    let Some(state) = app.try_state::<App>() else {
        return false;
    };
    // Not adopted here: whether this is the document is the window's to say,
    // once the editor has actually read it.
    *state.pending.lock().expect("the waiting file") = Some(doc);
    let _ = app.emit("file-waiting", ());
    true
}

/// A file named on the command line: the one the operating system opened
/// HexSketch for on Windows and Linux, by double-click or by "Open with".
///
/// macOS does not do it this way. There a double-clicked file arrives as an
/// event to the running application, handled where the event loop is, so this
/// finds nothing there and is not what makes associations work on a Mac.
pub fn file_in_args<I: IntoIterator<Item = std::ffi::OsString>>(args: I) -> Option<PathBuf> {
    args.into_iter().skip(1).map(PathBuf::from).find(|p| p.is_file())
}

/// Hand over the files macOS says to open. Only the first is taken: HexSketch
/// shows one drawing in one window, so the rest would only replace it.
#[cfg(target_os = "macos")]
pub fn accept_urls(app: &AppHandle, urls: &[tauri::Url]) {
    for url in urls {
        if let Ok(path) = url.to_file_path() {
            if accept(app, &path) {
                // Opened from Finder while hidden or behind something, the
                // window has to be asked for.
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.set_focus();
                }
                return;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::file_in_args;
    use std::ffi::OsString;

    fn args(parts: &[&str]) -> Vec<OsString> {
        parts.iter().map(OsString::from).collect()
    }

    #[test]
    fn the_program_itself_is_not_the_file_to_open() {
        // argv[0] is the application, and on a Mac that is a real path inside
        // the bundle, so taking it would try to open the binary as a drawing.
        let me = std::env::current_exe().expect("this test binary");
        assert_eq!(file_in_args(args(&[me.to_str().expect("a path")])), None);
    }

    #[test]
    fn nothing_to_open_when_started_on_its_own() {
        assert_eq!(file_in_args(args(&[])), None);
        assert_eq!(file_in_args(args(&["hexsketch-desktop"])), None);
    }

    #[test]
    fn a_file_that_is_there_is_the_one_to_open() {
        let dir = std::env::temp_dir().join("hexsketch-args-test");
        std::fs::create_dir_all(&dir).expect("a directory to test in");
        let file = dir.join("benzene.cdxml");
        std::fs::write(&file, "<CDXML/>").expect("a file to find");
        let found = file_in_args(args(&["hexsketch-desktop", file.to_str().expect("a path")]));
        assert_eq!(found.as_deref(), Some(file.as_path()));
        let _ = std::fs::remove_file(&file);
    }

    #[test]
    fn a_switch_or_a_missing_file_is_not_opened() {
        // The webview puts its own arguments on the command line, and a path
        // that is not there must not be taken for a drawing.
        let found = file_in_args(args(&[
            "hexsketch-desktop",
            "--no-sandbox",
            "/this/does/not/exist.cdxml",
        ]));
        assert_eq!(found, None);
    }

    #[test]
    fn a_directory_is_not_a_drawing() {
        let dir = std::env::temp_dir();
        let found = file_in_args(args(&["hexsketch-desktop", dir.to_str().expect("a path")]));
        assert_eq!(found, None);
    }
}
