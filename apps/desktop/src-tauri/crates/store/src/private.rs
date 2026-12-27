//! A small file only the person at this computer can read.
//!
//! The HexSketch sign-in is kept here and not in the operating system's
//! password store, because a Mac asks for the login password again whenever
//! an application that is not signed with an Apple certificate has been
//! updated and wants something it stored. For the OpenRouter key, which is
//! money, that is worth it. For a free account it would only look alarming.

use std::io::Write;
use std::path::PathBuf;

pub struct PrivateFile(PathBuf);

impl PrivateFile {
    pub fn at(path: PathBuf) -> Self {
        Self(path)
    }

    pub fn read(&self) -> Option<String> {
        std::fs::read_to_string(&self.0).ok()
    }

    /// Written beside itself and moved into place, so there is never half of one.
    pub fn write(&self, text: &str) -> std::io::Result<()> {
        if let Some(folder) = self.0.parent() {
            std::fs::create_dir_all(folder)?;
        }
        let beside = self.0.with_extension("new");
        // One left by a crash could have been made readable by others.
        let _ = std::fs::remove_file(&beside);
        let mut how = std::fs::OpenOptions::new();
        how.write(true).create_new(true);
        #[cfg(unix)]
        std::os::unix::fs::OpenOptionsExt::mode(&mut how, 0o600);
        let mut file = how.open(&beside)?;
        file.write_all(text.as_bytes())?;
        file.sync_all()?;
        std::fs::rename(&beside, &self.0)
    }

    pub fn forget(&self) {
        let _ = std::fs::remove_file(&self.0);
    }
}

#[cfg(test)]
mod tests {
    use super::PrivateFile;

    #[test]
    fn it_is_kept_replaced_and_forgotten() {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("deeper").join("account.json");
        let file = PrivateFile::at(path.clone());
        assert_eq!(file.read(), None);
        file.write("one").unwrap();
        file.write("two").unwrap();
        assert_eq!(file.read().as_deref(), Some("two"));
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(std::fs::metadata(&path).unwrap().permissions().mode() & 0o777, 0o600);
        }
        file.forget();
        assert_eq!(file.read(), None);
        assert_eq!(std::fs::read_dir(path.parent().unwrap()).unwrap().count(), 0);
    }
}
