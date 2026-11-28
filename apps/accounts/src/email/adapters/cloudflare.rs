//! Cloudflare Email Sending adapter: the Worker's `send_email` binding (`T-515`).
//!
//! On the Workers Free plan the binding reaches only the account's verified destination addresses; the Workers Paid
//! plan reaches any recipient. The sender must belong to an onboarded Email Sending domain.
//! spec: docs/specs/networking/accounts.md#e-mail-adapters

use worker::js_sys::{Function, Object, Promise, Reflect};
use worker::wasm_bindgen::{JsCast as _, JsValue};
use worker::wasm_bindgen_futures::JsFuture;

use crate::email::adapter::{EmailAdapter, EmailError, OutgoingEmail};
use crate::store::BoxFuture;

/// Sends through a `send_email` binding from one fixed sender.
#[derive(Debug, Clone)]
pub struct CloudflareEmailAdapter {
    /// The binding object (`env.EMAIL`).
    binding: JsValue,
    /// Sender address on the onboarded domain.
    from: String,
    /// Sender display name.
    from_name: String,
}

impl CloudflareEmailAdapter {
    /// Wraps a `send_email` binding.
    #[must_use]
    pub const fn new(binding: JsValue, from: String, from_name: String) -> Self {
        Self {
            binding,
            from,
            from_name,
        }
    }
}

/// Sets one property on a JS object.
fn set(target: &Object, key: &str, value: &JsValue) -> Result<(), EmailError> {
    Reflect::set(target, &JsValue::from_str(key), value)
        .map(|_| ())
        .map_err(|_| EmailError::SendFailed(format!("cannot set {key}")))
}

/// Reads a thrown binding error's `code` and `message` for the log.
fn describe(error: &JsValue) -> String {
    let field = |name: &str| {
        Reflect::get(error, &JsValue::from_str(name))
            .ok()
            .and_then(|value| value.as_string())
            .unwrap_or_default()
    };
    format!("{} {}", field("code"), field("message"))
}

impl EmailAdapter for CloudflareEmailAdapter {
    fn send<'a>(&'a self, message: &'a OutgoingEmail) -> BoxFuture<'a, Result<(), EmailError>> {
        Box::pin(async move {
            let sender = Object::new();
            set(&sender, "email", &JsValue::from_str(&self.from))?;
            set(&sender, "name", &JsValue::from_str(&self.from_name))?;
            let email = Object::new();
            set(&email, "to", &JsValue::from_str(&message.to))?;
            set(&email, "from", &sender)?;
            set(&email, "subject", &JsValue::from_str(&message.subject))?;
            set(&email, "html", &JsValue::from_str(&message.html))?;
            set(&email, "text", &JsValue::from_str(&message.text))?;
            let send: Function = Reflect::get(&self.binding, &JsValue::from_str("send"))
                .ok()
                .and_then(|value| value.dyn_into().ok())
                .ok_or_else(|| EmailError::SendFailed("binding has no send()".to_owned()))?;
            let promise: Promise = send
                .call1(&self.binding, &email)
                .map_err(|error| EmailError::SendFailed(describe(&error)))?
                .dyn_into()
                .map_err(|_| EmailError::SendFailed("send() returned no promise".to_owned()))?;
            JsFuture::from(promise)
                .await
                .map(|_| ())
                .map_err(|error| EmailError::SendFailed(describe(&error)))
        })
    }
}
