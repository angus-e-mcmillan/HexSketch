//! The account HexSketch needs, and the lock it opens.
//!
//! The lock is here and not in the page: [`allowed`] is asked before every
//! command the window sends, and without a good pass the ones that open
//! files, talk to a model or do anything else with a drawing are refused. The
//! page does not load the editor until there is one either (`src/gate.ts`).
//!
//! Saving is always allowed. An account that is closed while somebody works
//! must not take the drawing on their screen with it.

use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

use hexsketch_account::{Client, Details, Error, Pass, Saved, Standing, Verified};
use hexsketch_openrouter::Loopback;
use hexsketch_store::PrivateFile;
use serde::Serialize;
use tauri::State;
use tauri_plugin_opener::OpenerExt;

use crate::state::App;

/// The public half of the key hexsketch.com signs passes with.
/// `npm run accounts:setup` writes it; the other half is only ever in Cloudflare.
const KEY: &str = include_str!("../account-key.pub");

pub struct Account {
    client: Client,
    file: PrivateFile,
    /// The sign-in, and the pass in it already checked.
    now: Mutex<Option<(Saved, Pass)>>,
}

/// How things stand, for the page.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub signed_in: bool,
    /// Whose sign-in there is, good or not.
    pub email: Option<String>,
    /// Why it is not good, if there is one.
    pub why: Option<String>,
}

fn seconds() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs())
}

impl Account {
    pub fn new(client: Client, file: PrivateFile) -> Self {
        // One that was edited, or belongs to another build, is no sign-in at all.
        let now = file
            .read()
            .and_then(|text| serde_json::from_str::<Saved>(&text).ok())
            .and_then(|saved| client.read(&saved).map(|pass| (saved, pass)));
        Self {
            client,
            file,
            now: Mutex::new(now),
        }
    }

    pub fn shipped(file: PrivateFile) -> Self {
        Self::new(Client::new(KEY), file)
    }

    fn saved(&self) -> Option<Saved> {
        self.now
            .lock()
            .expect("the account")
            .as_ref()
            .map(|(saved, _)| saved.clone())
    }

    fn keep(&self, saved: Saved) -> Result<(), String> {
        let pass = self
            .client
            .read(&saved)
            .ok_or_else(|| Error::NotUnderstood.to_string())?;
        // A disk that will not take it is no reason to keep anybody out today.
        let _ = self.file.write(&serde_json::to_string(&saved).unwrap_or_default());
        *self.now.lock().expect("the account") = Some((saved, pass));
        Ok(())
    }

    fn forget(&self) {
        *self.now.lock().expect("the account") = None;
        self.file.forget();
    }

    fn status_at(&self, now: u64) -> Status {
        match self.now.lock().expect("the account").as_ref() {
            None => Status {
                signed_in: false,
                email: None,
                why: None,
            },
            Some((_, pass)) => {
                let why = match pass.standing(now) {
                    Standing::Good => None,
                    Standing::RunOut => Some("HexSketch needs to reach hexsketch.com once every 30 days. Connect to the internet and try again"),
                    Standing::ClockWrong => Some("The date on this computer is wrong. Set it right and try again"),
                };
                Status {
                    signed_in: why.is_none(),
                    email: Some(pass.email.clone()),
                    why: why.map(str::to_owned),
                }
            }
        }
    }

    pub fn status(&self) -> Status {
        self.status_at(seconds())
    }

    /// Ask hexsketch.com for a new pass. Without a connection the one there is
    /// stands, until it runs out.
    async fn renew(&self) -> Status {
        let Some(saved) = self.saved() else {
            return self.status();
        };
        let answer = self.client.renew(&saved).await;
        // Signed out, or in as somebody else, while the question was on its way: the answer is about nobody here.
        if self.saved().is_none_or(|s| s.token != saved.token) {
            return self.status();
        }
        match answer {
            Ok(new) => {
                let _ = self.keep(new);
                self.status()
            }
            Err(Error::SignedOut(_)) => {
                let email = self.status().email;
                self.forget();
                Status {
                    signed_in: false,
                    email,
                    why: Some("You were signed out of HexSketch. Sign in to carry on".into()),
                }
            }
            Err(_) => self.status(),
        }
    }
}

/// What the window may ask for whether or not anybody is signed in: signing
/// in, what a window does to itself, and keeping work that is already there.
const ALWAYS: [&str; 17] = [
    "account_status",
    "account_code",
    "account_verify",
    "account_create",
    "account_browser",
    "account_user",
    "account_renew",
    "account_sign_out",
    "remember_window",
    "set_menu",
    "show_menu",
    "update_menu",
    "open_with_alt",
    "save_dialog",
    "save_open_file",
    "open_file_path",
    "stop",
];

/// Whether a command from the window may run now.
pub fn allowed(command: &str, account: &Account) -> bool {
    ALWAYS.contains(&command) || account.status().signed_in
}

#[tauri::command]
pub fn account_status(app: State<'_, App>) -> Status {
    app.account.status()
}

#[tauri::command]
pub async fn account_code(app: State<'_, App>, email: String) -> Result<(), String> {
    app.account.client.code(&email).await.map_err(|e| e.to_string())
}

/// A ticket if the address is new, and nothing if that signed in.
#[tauri::command]
pub async fn account_verify(app: State<'_, App>, email: String, code: String) -> Result<Option<String>, String> {
    match app
        .account
        .client
        .verify(&email, &code)
        .await
        .map_err(|e| e.to_string())?
    {
        Verified::New(ticket) => Ok(Some(ticket)),
        Verified::SignedIn(saved) => app.account.keep(saved).map(|()| None),
    }
}

#[tauri::command]
pub async fn account_create(app: State<'_, App>, ticket: String, details: Details) -> Result<(), String> {
    let saved = app
        .account
        .client
        .create(&ticket, &details)
        .await
        .map_err(|e| e.to_string())?;
    app.account.keep(saved)
}

/// Sign in with the browser: hexsketch.com asks there, where somebody may be
/// signed in already, and sends the answer back to a port on this machine.
///
/// False when nothing came back, which is not a fault. If somebody has signed
/// in another way by the time it does, theirs is the sign-in that stands.
#[tauri::command]
pub async fn account_browser(window: tauri::Window, app: State<'_, App>) -> Result<bool, String> {
    let back = Loopback::bind_for("HexSketch").map_err(|e| e.to_string())?;
    let client = &app.account.client;
    let url = client.connect_url(back.port(), &back.pkce.challenge, back.state());
    let verifier = back.pkce.verifier.clone();
    window
        .opener()
        .open_url(url, None::<&str>)
        .map_err(|e| format!("Could not open your browser: {e}"))?;
    let caught = tokio::task::spawn_blocking(move || back.wait_for_code(crate::signin::WAIT))
        .await
        .map_err(|e| e.to_string())?;
    let Ok(code) = caught else { return Ok(false) };
    if !app.account.status().signed_in {
        let saved = client.exchange(&code, &verifier).await.map_err(|e| e.to_string())?;
        app.account.keep(saved)?;
    }
    // They are looking at the browser; what they wanted is here.
    let _ = window.unminimize();
    let _ = window.set_focus();
    Ok(true)
}

/// What this computer calls whoever is using it, to fill in their name for
/// them. It goes nowhere until they send it.
#[tauri::command]
pub async fn account_user() -> Option<String> {
    #[cfg(target_os = "macos")]
    return Some(objc2_foundation::NSFullUserName().to_string());
    #[cfg(target_os = "windows")]
    {
        use windows_sys::Win32::Security::Authentication::Identity::{GetUserNameExW, NameDisplay};
        let mut name = [0u16; 256];
        let mut length = name.len() as u32;
        // SAFETY: the length given is that of the buffer, and is set to what was written.
        let good = unsafe { GetUserNameExW(NameDisplay, name.as_mut_ptr(), &mut length) };
        return good.then(|| String::from_utf16_lossy(&name[..(length as usize).min(name.len())]));
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    None
}

#[tauri::command]
pub async fn account_renew(app: State<'_, App>) -> Result<Status, String> {
    Ok(app.account.renew().await)
}

/// Sign out here, whatever hexsketch.com says; it is told if it can be.
#[tauri::command]
pub async fn account_sign_out(app: State<'_, App>) -> Result<(), String> {
    let saved = app.account.saved();
    app.account.forget();
    if let Some(saved) = saved {
        let _ = app.account.client.sign_out(&saved).await;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    const WEBSITE: &str = include_str!("../crates/account/tests/pass-from-the-website.txt");

    /// Somebody signed in on `site`, with a pass the website once wrote.
    fn signed_in(folder: &std::path::Path, site: &str) -> (Account, u64) {
        let (key, pass) = WEBSITE.trim().split_once('\n').unwrap();
        let file = PrivateFile::at(folder.join("account.json"));
        let saved = Saved {
            token: "t".into(),
            pass: pass.into(),
        };
        file.write(&serde_json::to_string(&saved).unwrap()).unwrap();
        let account = Account::new(Client::at(site, key), file);
        let from = Pass::read(pass, key).unwrap().from;
        (account, from)
    }

    #[test]
    fn it_opens_for_thirty_days_and_no_longer() {
        let folder = tempfile::tempdir().unwrap();
        let (account, from) = signed_in(folder.path(), "http://127.0.0.1:1");
        let day = 24 * 60 * 60;
        assert!(account.status_at(from + 29 * day).signed_in);
        let after = account.status_at(from + 31 * day);
        assert!(!after.signed_in && after.why.unwrap().contains("30 days"));
        assert!(!account.status_at(from - 2 * day).signed_in);
    }

    #[test]
    fn the_shipped_key_is_a_key_and_not_the_one_in_the_tests() {
        use base64::Engine;
        let key = base64::engine::general_purpose::STANDARD.decode(KEY.trim()).unwrap();
        assert_eq!(key.len(), 32);
        assert!(!WEBSITE.contains(KEY.trim()));
        // So a sign-in the tests can write opens nothing that is shipped.
        let folder = tempfile::tempdir().unwrap();
        signed_in(folder.path(), "http://127.0.0.1:1");
        let shipped = Account::shipped(PrivateFile::at(folder.path().join("account.json")));
        assert_eq!(shipped.status().email, None);
    }

    #[test]
    fn with_nobody_signed_in_only_signing_in_and_saving_work() {
        let folder = tempfile::tempdir().unwrap();
        let account = Account::shipped(PrivateFile::at(folder.path().join("account.json")));
        for command in [
            "account_code",
            "account_browser",
            "save_open_file",
            "save_dialog",
            "set_menu",
            "show_menu",
        ] {
            assert!(allowed(command, &account), "{command}");
        }
        for command in [
            "open_dialog",
            "open_file",
            "take_pending_file",
            "recent_files",
            "complete",
            "models",
            "sign_in",
            "set_key",
            "anything new",
        ] {
            assert!(!allowed(command, &account), "{command}");
        }
    }

    #[tokio::test]
    async fn no_connection_signs_nobody_out() {
        let folder = tempfile::tempdir().unwrap();
        let (account, _) = signed_in(folder.path(), "http://127.0.0.1:1");
        assert_eq!(account.renew().await.email.as_deref(), Some("marie@example.org"));
        assert!(account.saved().is_some());
        account.forget();
        assert_eq!(account.status().email, None);
        assert!(!folder.path().join("account.json").exists());
    }
}
