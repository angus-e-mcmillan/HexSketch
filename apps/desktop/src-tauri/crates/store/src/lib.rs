//! Where the desktop application keeps what it must remember between runs.
//!
//! Two kinds of thing, kept apart on purpose. Settings, recent files and
//! window size are ordinary preferences: a JSON file beside the application's
//! other data, which the user can read, copy between machines or delete. The
//! OpenRouter key is a secret, and goes to the operating system's own store --
//! the Keychain on macOS, the Credential Manager on Windows -- where it is
//! encrypted with the user's login and never sits in a readable file.
//!
//! The website cannot do this: a browser has only local storage, which is why
//! hexsketch.com says the key stays in that browser. On the desktop we can do
//! better, so we do.

pub mod keys;
mod private;
pub mod settings;

pub use keys::{KeyStore, Keyring, Memory};
pub use private::PrivateFile;
pub use settings::{Recent, Settings, SettingsFile, WindowState};

#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("could not read {path}: {why}")]
    Read { path: String, why: String },
    #[error("could not save {path}: {why}")]
    Write { path: String, why: String },
    #[error("the operating system's password store refused: {0}")]
    Keyring(String),
}
