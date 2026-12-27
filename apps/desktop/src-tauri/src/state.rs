//! What the application holds while it runs.

use std::path::PathBuf;
use std::sync::{LazyLock, Mutex};

use hexsketch_openrouter::{Cancel, Client};
use hexsketch_store::{KeyStore, PrivateFile, Settings, SettingsFile};

use crate::account::Account;

pub struct App {
    pub client: Client,
    /// Opened when the chat first asks: a Mac may want a password for it, which nobody expects just to draw.
    pub keys: LazyLock<Box<dyn KeyStore>>,
    pub account: Account,
    pub file: SettingsFile,
    pub settings: Mutex<Settings>,
    /// The turn under way, if any, so Stop can end it.
    pub turn: Mutex<Option<Cancel>>,
    /// The document the window is showing, for Save (as against Save As).
    pub open_path: Mutex<Option<PathBuf>>,
    /// A file the operating system has handed over, waiting for the window to
    /// come and take it. Held rather than pushed, so a file that arrives
    /// before the window is listening is not lost.
    pub pending: Mutex<Option<crate::files::Document>>,
}

impl App {
    pub fn new(settings_path: PathBuf) -> Self {
        let account = Account::shipped(PrivateFile::at(settings_path.with_file_name("account.json")));
        let file = SettingsFile::at(settings_path);
        let mut settings = file.load_or_default();
        // A file that has been moved or deleted should not be offered again.
        settings.forget_missing();
        Self {
            client: Client::new().expect("an HTTP client"),
            keys: LazyLock::new(hexsketch_store::keys::best_available),
            account,
            file,
            settings: Mutex::new(settings),
            turn: Mutex::new(None),
            open_path: Mutex::new(None),
            pending: Mutex::new(None),
        }
    }

    pub fn settings(&self) -> Settings {
        self.settings.lock().expect("settings").clone()
    }

    /// Change the settings and write them out. Saving is best effort: a
    /// read-only disk must not stop the user working.
    pub fn update(&self, change: impl FnOnce(&mut Settings)) {
        let mut settings = self.settings.lock().expect("settings");
        change(&mut settings);
        let _ = self.file.save(&settings);
    }

    pub fn key(&self) -> Option<String> {
        self.keys.get().ok().flatten().filter(|k| !k.is_empty())
    }
}
