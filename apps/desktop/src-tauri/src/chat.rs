//! The commands the chat in the window calls.
//!
//! The model is reached from here, in Rust, rather than from the page: the key
//! then never enters the webview, and the request carries no browser origin.
//! The chemistry tools the model asks for are not run here -- they are the
//! editor's, and they run where the drawing is -- so a turn goes: the page
//! sends the conversation, Rust streams the reply back as it is written, the
//! page runs any tool the model asked for and sends the conversation again.

use hexsketch_openrouter::{Cancel, Message, Model, Tool};
use serde::Serialize;
use tauri::ipc::Channel;
use tauri::State;

use crate::state::App;

/// A failure as the page sees it. `signs_out` means the key is the problem, so
/// the chat shows the sign-in again; `cancelled` is the user pressing Stop,
/// which is not shown at all.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Failed {
    pub message: String,
    pub signs_out: bool,
    pub cancelled: bool,
}

impl From<hexsketch_openrouter::Error> for Failed {
    fn from(e: hexsketch_openrouter::Error) -> Self {
        Self {
            message: e.to_string(),
            signs_out: e.signs_out(),
            cancelled: e.is_cancelled(),
        }
    }
}

/// What the page is told while a turn runs.
#[derive(Clone, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Progress {
    /// The reply so far, as the model writes it.
    Text { text: String },
    /// What the turn has cost on the user's account.
    Cost { usd: f64 },
}

/// Whether a key saved now would still be there at the next start.
///
/// False only where the password store could not be reached at all, which on
/// macOS and Windows means something is wrong with it. The chat says so, so
/// that being asked to sign in again tomorrow is explained rather than
/// looking like a fault in HexSketch.
#[tauri::command]
pub fn keys_remembered(app: State<'_, App>) -> bool {
    app.keys.remembers()
}

#[tauri::command]
pub fn signed_in(app: State<'_, App>) -> bool {
    app.key().is_some()
}

/// Keep a key the user pasted, or forget the one we have when signing out.
#[tauri::command]
pub fn set_key(app: State<'_, App>, key: Option<String>) -> Result<bool, String> {
    app.keys.set(key.as_deref()).map_err(|e| e.to_string())?;
    Ok(app.key().is_some())
}

#[tauri::command]
pub async fn models(app: State<'_, App>) -> Result<Vec<Model>, Failed> {
    Ok(app.client.tool_models().await?)
}

/// One turn of the model. The reply is streamed to `progress` as it is
/// written; the finished message, tool calls and all, is the return value.
#[tauri::command]
pub async fn complete(
    app: State<'_, App>,
    model: String,
    messages: Vec<Message>,
    tools: Vec<Tool>,
    progress: Channel<Progress>,
) -> Result<Message, Failed> {
    let Some(key) = app.key() else {
        return Err(hexsketch_openrouter::Error::NotSignedIn.into());
    };
    let cancel = Cancel::new();
    *app.turn.lock().expect("the turn") = Some(cancel.clone());
    let reply = app
        .client
        .complete(&key, &model, &messages, &tools, &cancel, |event| {
            // A send that fails means the window has gone; the turn ends with it.
            let _ = progress.send(match event {
                hexsketch_openrouter::Event::Text(text) => Progress::Text { text },
                hexsketch_openrouter::Event::Cost(usd) => Progress::Cost { usd },
            });
        })
        .await;
    // Only put down this turn. A turn that was stopped can still be unwinding
    // here while the next one is already under way and has put itself in this
    // place: clearing it blindly would leave Stop with nothing to stop, and
    // the user watching a reply they asked to end with a button that does
    // nothing.
    {
        let mut under_way = app.turn.lock().expect("the turn");
        if under_way.as_ref().is_some_and(|t| t.is(&cancel)) {
            *under_way = None;
        }
    }
    if let Err(err) = &reply {
        if err.signs_out() {
            // The key will not work again: forget it rather than leave the user
            // pressing Send against it.
            let _ = app.keys.set(None);
        }
    }
    Ok(reply?)
}

/// Stop the turn under way, wherever it has got to.
#[tauri::command]
pub fn stop(app: State<'_, App>) {
    if let Some(cancel) = app.turn.lock().expect("the turn").as_ref() {
        cancel.stop();
    }
}

#[cfg(test)]
mod tests {
    use super::Failed;

    /// The page looks for these names, and takes a failure without them for an
    /// ordinary one: a refused key then never brings the sign-in back, and
    /// Stop reads as something having gone wrong.
    #[test]
    fn a_failure_is_spelled_the_way_the_page_reads_it() {
        let refused = Failed::from(hexsketch_openrouter::Error::Unauthorized);
        let said = serde_json::to_value(&refused).expect("a failure as JSON");
        assert_eq!(said["signsOut"], true);
        assert_eq!(said["cancelled"], false);
        let stopped = Failed::from(hexsketch_openrouter::Error::Cancelled);
        let said = serde_json::to_value(&stopped).expect("a failure as JSON");
        assert_eq!((&said["signsOut"], &said["cancelled"]), (&false.into(), &true.into()));
    }
}
