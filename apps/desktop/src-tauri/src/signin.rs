//! Signing in to OpenRouter.
//!
//! The user's browser does the signing in, as it must -- that is where their
//! OpenRouter session is -- and comes back to a port this application is
//! listening on. See `hexsketch-openrouter`'s `auth` for why not a website.

use std::time::Duration;

use hexsketch_openrouter::{Loopback, Pkce};
use tauri::State;
use tauri_plugin_opener::OpenerExt;

use crate::chat::Failed;
use crate::state::App;

/// How long to wait for the browser to come back before giving up. Long enough
/// to make an account and read what is being asked, short enough that a port
/// is not left open all afternoon.
pub const WAIT: Duration = Duration::from_secs(300);

/// Open the browser at OpenRouter, wait for it to come back, and keep the key.
///
/// Returns false when the user closed the window without finishing, which is
/// not a fault and is not shown as one.
#[tauri::command]
pub async fn sign_in(window: tauri::Window, app: State<'_, App>) -> Result<bool, Failed> {
    let back = Loopback::bind().map_err(Failed::from)?;
    let url = back.sign_in_url();
    let verifier = back.pkce.verifier.clone();
    window.opener().open_url(&url, None::<&str>).map_err(|e| Failed {
        message: format!("Could not open your browser: {e}"),
        signs_out: false,
        cancelled: false,
    })?;
    // Listening blocks, so it waits on a thread of its own rather than holding
    // up the window: the user can go on drawing while they sign in.
    let caught = tokio::task::spawn_blocking(move || back.wait_for_code(WAIT))
        .await
        .map_err(|e| Failed {
            message: format!("The sign-in could not be waited for: {e}"),
            signs_out: false,
            cancelled: false,
        })?;
    let Ok(code) = caught else { return Ok(false) };
    let key = app.client.exchange_code(&code, &Pkce::from_verifier(verifier)).await?;
    app.keys.set(Some(&key)).map_err(|e| Failed {
        message: e.to_string(),
        signs_out: false,
        cancelled: false,
    })?;
    Ok(true)
}
