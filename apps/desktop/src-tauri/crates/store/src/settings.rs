//! Settings, recent files and where the window was: a JSON file the user can
//! read, copy to another machine or delete.
//!
//! Saving is write-then-rename, so a crash or a full disk leaves the old file
//! whole rather than half a new one. A file that cannot be read at all is
//! treated as absent and the defaults are used: a corrupt preferences file
//! should never stop the application opening.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::Error;

/// Where the window was when it was last closed, so it opens there again.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct WindowState {
    pub width: f64,
    pub height: f64,
    pub x: Option<f64>,
    pub y: Option<f64>,
    pub maximised: bool,
}

impl Default for WindowState {
    fn default() -> Self {
        // Wide enough for the palette, an A4 sheet and the chat beside it.
        Self {
            width: 1280.0,
            height: 860.0,
            x: None,
            y: None,
            maximised: false,
        }
    }
}

/// A file the user opened, kept for the File menu.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Recent {
    pub path: PathBuf,
    /// What to show in the menu: the file's name, not its whole path.
    pub name: String,
}

/// At most this many in the Open Recent menu.
const RECENT: usize = 10;

#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Settings {
    pub window: WindowState,
    pub recent: Vec<Recent>,
    /// The model the chat last used, so it opens on the same one.
    pub model: Option<String>,
    /// Whether the getting-started guide has been shown.
    pub guide_seen: bool,
}

impl Settings {
    /// Put a file at the top of the recent list, moving it there if it is
    /// already in it, and drop the oldest past [`RECENT`].
    pub fn remember(&mut self, path: impl AsRef<Path>) {
        let path = path.as_ref().to_path_buf();
        let name = path
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_else(|| path.to_string_lossy().into_owned());
        self.recent.retain(|r| r.path != path);
        self.recent.insert(0, Recent { path, name });
        self.recent.truncate(RECENT);
    }

    /// Take out the files that are no longer there, so the menu never offers a
    /// file that has been moved or deleted.
    pub fn forget_missing(&mut self) {
        self.recent.retain(|r| r.path.exists());
    }
}

/// The settings and the file they came from.
pub struct SettingsFile {
    path: PathBuf,
}

impl SettingsFile {
    pub fn at(path: impl Into<PathBuf>) -> Self {
        Self { path: path.into() }
    }

    pub fn path(&self) -> &Path {
        &self.path
    }

    /// The settings, or the defaults where there is no file yet. A file that
    /// cannot be parsed is reported, so the caller may say so, but the caller
    /// is expected to carry on with the defaults.
    pub fn load(&self) -> Result<Settings, Error> {
        let text = match std::fs::read_to_string(&self.path) {
            Ok(t) => t,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Settings::default()),
            Err(e) => {
                return Err(Error::Read {
                    path: self.path.display().to_string(),
                    why: e.to_string(),
                })
            }
        };
        serde_json::from_str(&text).map_err(|e| Error::Read {
            path: self.path.display().to_string(),
            why: e.to_string(),
        })
    }

    /// The settings, falling back to the defaults rather than failing.
    pub fn load_or_default(&self) -> Settings {
        self.load().unwrap_or_default()
    }

    /// Write, then rename over the old file, so it is replaced in one step.
    pub fn save(&self, settings: &Settings) -> Result<(), Error> {
        let write = |path: &Path, why: std::io::Error| Error::Write {
            path: path.display().to_string(),
            why: why.to_string(),
        };
        if let Some(dir) = self.path.parent() {
            std::fs::create_dir_all(dir).map_err(|e| write(dir, e))?;
        }
        let text = serde_json::to_string_pretty(settings).map_err(|e| Error::Write {
            path: self.path.display().to_string(),
            why: e.to_string(),
        })?;
        let temp = self.path.with_extension("json.new");
        std::fs::write(&temp, text).map_err(|e| write(&temp, e))?;
        std::fs::rename(&temp, &self.path).map_err(|e| write(&self.path, e))
    }
}
