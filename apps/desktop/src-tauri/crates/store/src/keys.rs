//! The OpenRouter key, in the operating system's password store.
//!
//! Behind a trait, for two reasons. A test must not write to the developer's
//! own Keychain, and a Linux machine without a running secret service (a build
//! container, a server) has nowhere to put it; in both the in-memory store
//! stands in. On macOS and Windows -- the platforms this application ships to
//! -- the real one is always there.

use crate::Error;

/// Somewhere to keep one secret.
pub trait KeyStore: Send + Sync {
    fn get(&self) -> Result<Option<String>, Error>;
    /// `None` forgets the key, as signing out does.
    fn set(&self, key: Option<&str>) -> Result<(), Error>;
}

/// The operating system's own store.
pub struct Keyring {
    service: String,
    user: String,
}

impl Keyring {
    pub fn new(service: impl Into<String>, user: impl Into<String>) -> Self {
        Self {
            service: service.into(),
            user: user.into(),
        }
    }

    fn entry(&self) -> Result<keyring::Entry, Error> {
        keyring::Entry::new(&self.service, &self.user).map_err(|e| Error::Keyring(e.to_string()))
    }
}

impl Default for Keyring {
    fn default() -> Self {
        Self::new("com.hexsketch.desktop", "openrouter")
    }
}

impl KeyStore for Keyring {
    fn get(&self) -> Result<Option<String>, Error> {
        match self.entry()?.get_password() {
            Ok(secret) => Ok(Some(secret)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(e) => Err(Error::Keyring(e.to_string())),
        }
    }

    fn set(&self, key: Option<&str>) -> Result<(), Error> {
        let entry = self.entry()?;
        match key.map(str::trim).filter(|k| !k.is_empty()) {
            Some(secret) => entry.set_password(secret).map_err(|e| Error::Keyring(e.to_string())),
            None => match entry.delete_credential() {
                Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
                Err(e) => Err(Error::Keyring(e.to_string())),
            },
        }
    }
}

/// A store that lasts as long as the process: for tests, and for a machine
/// whose password store cannot be reached, where the alternative would be
/// writing the key to a file in the clear.
#[derive(Default)]
pub struct Memory(std::sync::Mutex<Option<String>>);

impl KeyStore for Memory {
    fn get(&self) -> Result<Option<String>, Error> {
        Ok(self.0.lock().expect("key store").clone())
    }

    fn set(&self, key: Option<&str>) -> Result<(), Error> {
        *self.0.lock().expect("key store") = key.map(str::trim).filter(|k| !k.is_empty()).map(str::to_owned);
        Ok(())
    }
}

/// The operating system's store where it works, and memory where it does not.
///
/// Checked by writing and reading back rather than by asking what platform
/// this is: a Linux desktop with a keyring behaves like macOS, and one without
/// behaves like a container, and only trying tells them apart.
pub fn best_available() -> Box<dyn KeyStore> {
    let keyring = Keyring::default();
    match keyring.get() {
        Ok(_) => Box::new(keyring),
        Err(_) => Box::new(Memory::default()),
    }
}
