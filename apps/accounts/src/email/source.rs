//! Selects the active [`EmailAdapter`] from the `EMAIL_ADAPTER` environment variable (`T-513`).
//!
//! `log` selects [`LogEmailAdapter`], `cloudflare` the Worker's `send_email` binding (`EMAIL`, sender `EMAIL_FROM`);
//! unset or unknown values select [`DisabledEmailAdapter`].
//! spec: docs/specs/networking/accounts.md#e-mail-adapters

use crate::email::adapter::{EmailAdapter, EmailError, OutgoingEmail};
use crate::email::adapters::disabled::DisabledEmailAdapter;
use crate::email::adapters::log::LogEmailAdapter;
use crate::store::BoxFuture;

/// Environment-selected e-mail adapter.
// spec: docs/specs/networking/accounts.md#e-mail-adapters
#[derive(Debug, Clone)]
pub enum ConfiguredEmailAdapter {
    /// Writes recipient and action link to the worker log.
    Log(LogEmailAdapter),
    /// Refuses every send and causes `POST forgot` to return `503 email_unavailable`.
    Disabled(DisabledEmailAdapter),
    /// Cloudflare Email Sending through the `send_email` binding.
    #[cfg(target_arch = "wasm32")]
    Cloudflare(crate::email::adapters::cloudflare::CloudflareEmailAdapter),
}

/// Picks a host-independent adapter from `EMAIL_ADAPTER` (`"log"`, else [`DisabledEmailAdapter`]); the Worker uses
/// `select_email_adapter_from_env`, which also knows `"cloudflare"`.
// spec: docs/specs/networking/accounts.md#e-mail-adapters
#[must_use]
pub fn select_email_adapter(adapter_var: Option<&str>) -> ConfiguredEmailAdapter {
    match adapter_var.map(str::trim) {
        Some("log") => ConfiguredEmailAdapter::Log(LogEmailAdapter),
        _ => ConfiguredEmailAdapter::Disabled(DisabledEmailAdapter),
    }
}

/// Picks the adapter from the Worker's environment: `EMAIL_ADAPTER`, and for `cloudflare` the `EMAIL` binding and
/// the sender `EMAIL_FROM` (display name `EMAIL_FROM_NAME`, default `Botzin`). A `cloudflare` choice without the
/// binding or the sender falls back to [`DisabledEmailAdapter`].
// spec: docs/specs/networking/accounts.md#e-mail-adapters
#[cfg(target_arch = "wasm32")]
#[must_use]
pub fn select_email_adapter_from_env(env: &worker::Env) -> ConfiguredEmailAdapter {
    let var = |name: &str| env.var(name).ok().map(|value| value.to_string());
    let choice = var("EMAIL_ADAPTER");
    if choice.as_deref().map(str::trim) != Some("cloudflare") {
        return select_email_adapter(choice.as_deref());
    }
    let binding = worker::js_sys::Reflect::get(
        &worker::wasm_bindgen::JsValue::from(env.clone()),
        &worker::wasm_bindgen::JsValue::from_str("EMAIL"),
    )
    .ok()
    .filter(|value| !value.is_undefined() && !value.is_null());
    match (binding, var("EMAIL_FROM")) {
        (Some(binding), Some(from)) => ConfiguredEmailAdapter::Cloudflare(
            crate::email::adapters::cloudflare::CloudflareEmailAdapter::new(
                binding,
                from,
                var("EMAIL_FROM_NAME").unwrap_or_else(|| "Botzin".to_owned()),
            ),
        ),
        _ => ConfiguredEmailAdapter::Disabled(DisabledEmailAdapter),
    }
}

impl EmailAdapter for ConfiguredEmailAdapter {
    fn is_available(&self) -> bool {
        match self {
            Self::Log(adapter) => adapter.is_available(),
            #[cfg(target_arch = "wasm32")]
            Self::Cloudflare(adapter) => adapter.is_available(),
            Self::Disabled(adapter) => adapter.is_available(),
        }
    }

    fn send<'a>(&'a self, message: &'a OutgoingEmail) -> BoxFuture<'a, Result<(), EmailError>> {
        match self {
            Self::Log(adapter) => adapter.send(message),
            #[cfg(target_arch = "wasm32")]
            Self::Cloudflare(adapter) => adapter.send(message),
            Self::Disabled(adapter) => adapter.send(message),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Verifies `EMAIL_ADAPTER` selection maps `log` to available and unset/unknown to disabled.
    // spec: docs/specs/networking/accounts.md#e-mail-adapters
    #[test]
    fn selects_adapter_from_env_var() {
        assert!(select_email_adapter(Some("log")).is_available());
        assert!(!select_email_adapter(None).is_available());
        assert!(!select_email_adapter(Some("")).is_available());
        assert!(!select_email_adapter(Some("disabled")).is_available());
        assert!(!select_email_adapter(Some("unknown-provider")).is_available());
    }
}
