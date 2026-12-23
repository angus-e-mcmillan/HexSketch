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
use tauri::{AppHandle, Manager, State};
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
pub async fn open_dialog(window: tauri::Window, app: State<'_, App>) -> Result<Option<Document>, String> {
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
    let doc = read(&path)?;
    remember(&app, &path);
    Ok(Some(doc))
}

/// Read a file the application already knows of: one chosen from Open Recent,
/// one dropped on the window, or one the operating system opened HexSketch for.
#[tauri::command]
pub fn open_file(app: State<'_, App>, path: String) -> Result<Document, String> {
    let path = PathBuf::from(path);
    let doc = read(&path)?;
    remember(&app, &path);
    Ok(doc)
}

fn remember(app: &State<'_, App>, path: &Path) {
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

/// A file named on the command line: the one the operating system opened
/// HexSketch for, by double-click or by "Open with".
pub fn opened_with(app: &AppHandle) -> Option<Document> {
    let path = std::env::args_os().skip(1).map(PathBuf::from).find(|p| p.is_file())?;
    let doc = read(&path).ok()?;
    if let Some(state) = app.try_state::<App>() {
        state.update(|s| s.remember(&path));
        *state.open_path.lock().expect("the open file") = Some(path);
    }
    Some(doc)
}
