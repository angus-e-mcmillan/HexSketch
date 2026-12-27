//! The menu bar the operating system draws.
//!
//! There is one set of menus, and the window owns it: the same items the
//! editor shows on the website, in the same order, with the same shortcuts and
//! the same check marks. The window sends that tree over at startup and this
//! builds a real menu from it, naming each item by where it sits
//! ("File/New", "Object/Align/Left Edges"). A click comes back to the window,
//! which looks the item up and runs it -- so the native menu and the editor
//! cannot drift apart, and an item added to the editor appears here with no
//! change to this file.
//!
//! What cannot cross: an item that opens a panel of colour swatches rather
//! than a list. Those stay on the right-click menu in the window, where they
//! are on the website too.
//!
//! Two items are the window's own and not the editor's: Save, which writes
//! over the file being edited (a website has nothing to write over), and Ask
//! AI.

use std::collections::HashMap;
use std::sync::Mutex;

use serde::Deserialize;
use tauri::menu::{
    AboutMetadata, CheckMenuItem, IsMenuItem, Menu, MenuItem, MenuItemBuilder, PredefinedMenuItem, SubmenuBuilder,
};
use tauri::{AppHandle, Emitter, Manager, Runtime};

/// An item as the window describes it.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Node {
    /// Where it sits, which is also what a click sends back.
    pub id: String,
    pub label: String,
    /// A separator has no label and nothing else.
    #[serde(default)]
    pub separator: bool,
    #[serde(default)]
    pub accelerator: Option<String>,
    /// Set only on an item that shows a check mark.
    #[serde(default)]
    pub checked: Option<bool>,
    #[serde(default = "yes")]
    pub enabled: bool,
    #[serde(default)]
    pub children: Vec<Node>,
    /// A place for one of the operating system's own items: "quit", "copy"…
    #[serde(default)]
    pub predefined: Option<String>,
}

fn yes() -> bool {
    true
}

/// Whether an item can be greyed out or ticked later, and how to reach it.
enum Changeable<R: Runtime> {
    Plain(MenuItem<R>),
    Check(CheckMenuItem<R>),
}

/// The items that can be greyed out or ticked after the menu is built, kept so
/// the window can bring them up to date as the drawing changes.
pub struct LiveMenu<R: Runtime>(Mutex<HashMap<String, Changeable<R>>>);

// Written out rather than derived: a derived Default would ask the runtime
// itself to have one, which it does not.
impl<R: Runtime> Default for LiveMenu<R> {
    fn default() -> Self {
        Self(Mutex::new(HashMap::new()))
    }
}

impl<R: Runtime> LiveMenu<R> {
    /// Grey out, or tick, the items the window names.
    pub fn apply(&self, states: &[State]) {
        let items = self.0.lock().expect("the menu");
        for s in states {
            match items.get(&s.id) {
                Some(Changeable::Plain(item)) => {
                    let _ = item.set_enabled(s.enabled);
                }
                Some(Changeable::Check(item)) => {
                    let _ = item.set_enabled(s.enabled);
                    let _ = item.set_checked(s.checked);
                }
                None => {}
            }
        }
    }

    fn remember(&self, id: String, item: Changeable<R>) {
        self.0.lock().expect("the menu").insert(id, item);
    }

    fn forget_all(&self) {
        self.0.lock().expect("the menu").clear();
    }
}

/// What the window says about one item now.
#[derive(Debug, Deserialize)]
pub struct State {
    pub id: String,
    pub enabled: bool,
    #[serde(default)]
    pub checked: bool,
}

/// One of the operating system's own items, which do what they are named and
/// need no help from the window: the webview's copy and paste raise the events
/// the editor already listens for, so a copy still carries the structure.
fn predefined<R: Runtime>(app: &AppHandle<R>, which: &str, label: &str) -> tauri::Result<Box<dyn IsMenuItem<R>>> {
    let text = Some(label);
    Ok(match which {
        "cut" => Box::new(PredefinedMenuItem::cut(app, text)?),
        "copy" => Box::new(PredefinedMenuItem::copy(app, text)?),
        "paste" => Box::new(PredefinedMenuItem::paste(app, text)?),
        "selectAll" => Box::new(PredefinedMenuItem::select_all(app, text)?),
        "undo" => Box::new(PredefinedMenuItem::undo(app, text)?),
        "redo" => Box::new(PredefinedMenuItem::redo(app, text)?),
        "fullscreen" => Box::new(PredefinedMenuItem::fullscreen(app, text)?),
        "minimize" => Box::new(PredefinedMenuItem::minimize(app, text)?),
        "maximize" => Box::new(PredefinedMenuItem::maximize(app, text)?),
        "closeWindow" => Box::new(PredefinedMenuItem::close_window(app, text)?),
        "quit" => Box::new(PredefinedMenuItem::quit(app, text)?),
        "hide" => Box::new(PredefinedMenuItem::hide(app, text)?),
        "hideOthers" => Box::new(PredefinedMenuItem::hide_others(app, text)?),
        "showAll" => Box::new(PredefinedMenuItem::show_all(app, text)?),
        "about" => Box::new(PredefinedMenuItem::about(
            app,
            text,
            Some(AboutMetadata {
                name: Some("HexSketch".into()),
                version: Some(env!("CARGO_PKG_VERSION").into()),
                copyright: Some("Developed by Angus McMillan".into()),
                ..Default::default()
            }),
        )?),
        _ => Box::new(PredefinedMenuItem::separator(app)?),
    })
}

/// Turn one node into a menu item, keeping hold of anything that can change.
fn make<R: Runtime>(app: &AppHandle<R>, node: &Node, live: &LiveMenu<R>) -> tauri::Result<Box<dyn IsMenuItem<R>>> {
    if node.separator {
        return Ok(Box::new(PredefinedMenuItem::separator(app)?));
    }
    if let Some(which) = &node.predefined {
        return predefined(app, which, &node.label);
    }
    if !node.children.is_empty() {
        let mut b = SubmenuBuilder::new(app, &node.label);
        for child in &node.children {
            b = b.item(make(app, child, live)?.as_ref());
        }
        return Ok(Box::new(b.build()?));
    }
    if let Some(checked) = node.checked {
        let item = CheckMenuItem::with_id(
            app,
            &node.id,
            &node.label,
            node.enabled,
            checked,
            node.accelerator.as_deref(),
        )?;
        live.remember(node.id.clone(), Changeable::Check(item.clone()));
        return Ok(Box::new(item));
    }
    let mut b = MenuItemBuilder::with_id(&node.id, &node.label).enabled(node.enabled);
    if let Some(key) = &node.accelerator {
        b = b.accelerator(key);
    }
    let item = b.build(app)?;
    live.remember(node.id.clone(), Changeable::Plain(item.clone()));
    Ok(Box::new(item))
}

/// Build the whole bar from what the window sent.
pub fn build<R: Runtime>(app: &AppHandle<R>, tree: &[Node], live: &LiveMenu<R>) -> tauri::Result<Menu<R>> {
    live.forget_all();
    let menu = Menu::new(app)?;
    for node in tree {
        menu.append(make(app, node, live)?.as_ref())?;
    }
    Ok(menu)
}

/// Whether the menu was meant for one of the system's own panels -- Save, Open,
/// Print -- and has been dealt with.
///
/// The menu bar stays live while one is up, and its Select All, Undo and Redo
/// are the drawing's: ⌘A in the name of a file selected the structures
/// behind it. Those three go to whatever is being typed in, and the rest wait
/// until the panel is gone.
#[cfg(target_os = "macos")]
fn for_a_panel(id: &str) -> bool {
    use objc2::{sel, MainThreadMarker};
    let Some(mtm) = MainThreadMarker::new() else {
        return false;
    };
    let app = objc2_app_kit::NSApplication::sharedApplication(mtm);
    let up = app.modalWindow().is_some() || app.windows().iter().any(|w| w.attachedSheet().is_some());
    if !up {
        return false;
    }
    let action = match id {
        "Edit/Select All" => sel!(selectAll:),
        "Edit/Undo" => sel!(undo:),
        "Edit/Redo" => sel!(redo:),
        _ => return true,
    };
    // Safety: these are the standard editing actions, which take the sender
    // and nothing else, sent to whatever has the keyboard.
    unsafe { app.sendAction_to_from(action, None, None) };
    true
}

/// Pass a click on to the window, which knows what each item does.
pub fn clicked<R: Runtime>(app: &AppHandle<R>, id: &str) {
    #[cfg(target_os = "macos")]
    if for_a_panel(id) {
        return;
    }
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.emit("menu", id);
    }
}

/// Alt and a letter, or Alt alone, on Windows: open the menu with that letter,
/// or step onto the bar.
///
/// Windows does this by itself for a window that is given the key. Here the
/// page is given it, and keeps it, so the window is told what it would have
/// been told: that its menu was asked for from the keyboard.
#[tauri::command]
pub fn open_with_alt(window: tauri::WebviewWindow, letter: Option<char>) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        use windows_sys::Win32::UI::WindowsAndMessaging::{PostMessageW, SC_KEYMENU, WM_SYSCOMMAND};
        let hwnd = window.hwnd().map_err(|e| e.to_string())?;
        // Safety: a message to our own window, carrying a number and no pointer.
        unsafe {
            PostMessageW(
                hwnd.0 as _,
                WM_SYSCOMMAND,
                SC_KEYMENU as usize,
                letter.map_or(0, |c| c as isize),
            );
        }
    }
    #[cfg(not(target_os = "windows"))]
    let _ = (window, letter);
    Ok(())
}
