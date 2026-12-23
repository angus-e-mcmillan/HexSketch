//! Why a request failed, in words a chemist can act on.

/// `sign_out` marks the failures that mean the key itself is no longer good,
/// so the app clears it and asks the user to sign in again rather than
/// leaving them to press Send against a key that will never work.
#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("Sign in to OpenRouter first")]
    NotSignedIn,
    #[error("OpenRouter no longer accepts this sign-in: sign in again")]
    Unauthorized,
    #[error("Your OpenRouter credit has run out: add some at openrouter.ai/settings/credits")]
    OutOfCredit,
    #[error("Too many requests just now: wait a moment and try again")]
    RateLimited,
    #[error("OpenRouter: {0}")]
    Api(String),
    #[error("Could not reach OpenRouter: {0}")]
    Transport(String),
    #[error("{0}")]
    SignIn(String),
    /// The user pressed Stop, or closed the window: not a fault, and not shown.
    #[error("cancelled")]
    Cancelled,
}

impl Error {
    /// Whether the app should forget the key it has.
    pub fn signs_out(&self) -> bool {
        matches!(self, Error::NotSignedIn | Error::Unauthorized)
    }

    /// Whether this is the user stopping the turn rather than something going wrong.
    pub fn is_cancelled(&self) -> bool {
        matches!(self, Error::Cancelled)
    }
}

impl From<reqwest::Error> for Error {
    fn from(e: reqwest::Error) -> Self {
        Error::Transport(e.to_string())
    }
}

/// What an HTTP status from OpenRouter means, with the provider's own words
/// where it sent any.
pub(crate) fn from_status(status: u16, message: &str) -> Error {
    match status {
        401 | 403 => Error::Unauthorized,
        402 => Error::OutOfCredit,
        429 => Error::RateLimited,
        _ if message.is_empty() => Error::Api(format!("request failed ({status})")),
        _ => Error::Api(message.to_owned()),
    }
}
