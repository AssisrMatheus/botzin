//! Cloudflare Worker `#[event(fetch)]` entry point (`wasm32-unknown-unknown`, `T-509`, `ADR 0060`).
//!
//! Binds the D1 database (`DB`), reads `ACCOUNT_PEPPER` (or `ENVIRONMENT=development`), checks the
//! optional per-IP `LOGIN_LIMITER` binding on `POST /api/account/login`, and delegates routing to
//! [`AccountService`].
//! spec: docs/specs/networking/accounts.md#routes

use botzin_account::{ErrorResponse, RateLimitResponse};
use worker::js_sys::{Function, Reflect, Uint8Array};
use worker::wasm_bindgen::{JsCast as _, JsValue};
use worker::{Context, Date, Env, Headers, Request, Response, event};

use crate::adapter_d1::D1Executor;
use crate::crypto::{resolve_pepper, resolve_service_secret};
use crate::email::source::select_email_adapter_from_env;
use crate::service::{AccountService, Clock, Entropy, HttpRequest, HttpResponse};
use crate::store::SqlAccountStore;
use crate::turnstile::WorkerTurnstile;

/// Worker wall clock backed by `Date.now()`.
struct WorkerClock;

impl Clock for WorkerClock {
    fn now_unix(&self) -> i64 {
        let millis = Date::now().as_millis();
        i64::try_from(millis / 1_000).unwrap_or(0)
    }
}

/// Worker CSPRNG backed by `WebCrypto` `crypto.getRandomValues`.
struct WorkerEntropy;

impl Entropy for WorkerEntropy {
    fn fill_bytes(&self, dst: &mut [u8]) -> Result<(), String> {
        let global = worker::js_sys::global();
        let crypto = Reflect::get(&global, &JsValue::from_str("crypto"))
            .map_err(|_| "missing global crypto".to_owned())?;
        let get_random = Reflect::get(&crypto, &JsValue::from_str("getRandomValues"))
            .map_err(|_| "missing crypto.getRandomValues".to_owned())?;
        let func: Function = get_random
            .dyn_into()
            .map_err(|_| "crypto.getRandomValues is not a function".to_owned())?;
        let len = u32::try_from(dst.len()).map_err(|_| "entropy request too large".to_owned())?;
        let arr = Uint8Array::new_with_length(len);
        let _ = func
            .call1(&crypto, &arr)
            .map_err(|_| "crypto.getRandomValues threw".to_owned())?;
        arr.copy_to(dst);
        Ok(())
    }
}

/// Sends a Rust panic's message to the Worker's log before the module aborts.
#[event(start)]
fn start() {
    console_error_panic_hook::set_once();
}

/// Cloudflare Worker HTTP entry point for `/api/account/*`.
///
/// # Errors
/// Returns [`worker::Error`] only when constructing a [`Response`] fails.
// spec: docs/specs/networking/accounts.md#routes
#[event(fetch)]
pub async fn fetch(req: Request, env: Env, _ctx: Context) -> worker::Result<Response> {
    let url = req.url()?;
    let path = url.path().to_owned();
    let query = url.query().unwrap_or_default().to_owned();
    let request_origin = url.origin().ascii_serialization();
    let method = req.method().to_string();

    // Optional per-IP rate limiting before any database or crypto work on login.
    if method == "POST"
        && path == "/api/account/login"
        && let Ok(limiter) = env.rate_limiter("LOGIN_LIMITER")
    {
        let ip = req
            .headers()
            .get("CF-Connecting-IP")
            .ok()
            .flatten()
            .unwrap_or_else(|| "unknown".to_owned());
        if let Ok(outcome) = limiter.limit(ip).await
            && !outcome.success
        {
            return json_worker_response(
                429,
                &RateLimitResponse {
                    error: "rate_limited".to_owned(),
                    retry_after: 60,
                },
            );
        }
    }

    let secret = env.secret("ACCOUNT_PEPPER").ok().map(|s| s.to_string());
    let environment = env.var("ENVIRONMENT").ok().map(|v| v.to_string());
    let Ok(pepper) = resolve_pepper(secret.as_deref(), environment.as_deref()) else {
        return json_worker_response(
            500,
            &ErrorResponse {
                error: "misconfigured_pepper".to_owned(),
            },
        );
    };

    let Ok(db) = env.d1("DB") else {
        return json_worker_response(
            500,
            &ErrorResponse {
                error: "missing_database".to_owned(),
            },
        );
    };

    let headers = req.headers();
    let origin = headers.get("Origin").ok().flatten();
    let sec_fetch_site = headers.get("Sec-Fetch-Site").ok().flatten();
    let cookie = headers.get("Cookie").ok().flatten();
    let remote_ip = headers.get("CF-Connecting-IP").ok().flatten();
    let service_secret = headers.get("X-Botzin-Service-Secret").ok().flatten();
    // A GET or HEAD has no body; reading one would wait for a stream that never ends.
    let body = if matches!(method.as_str(), "GET" | "HEAD") {
        Vec::new()
    } else {
        match bounded_body(&req, &path).await? {
            Some(bytes) => bytes,
            None => return Response::error("Request too large", 413),
        }
    };

    let http_req = HttpRequest {
        method,
        path,
        request_origin,
        origin,
        sec_fetch_site,
        cookie,
        remote_ip,
        query,
        service_secret,
        body,
    };

    let turnstile_secret = env
        .secret("TURNSTILE_SECRET_KEY")
        .ok()
        .map(|s| s.to_string());
    let var = |name: &str| env.var(name).ok().map(|value| value.to_string());

    let service_secret = resolve_service_secret(
        env.secret("ACCOUNTS_SERVICE_SECRET")
            .ok()
            .map(|s| s.to_string())
            .as_deref(),
        environment.as_deref(),
    );
    let service = AccountService::new(
        SqlAccountStore::new(D1Executor::new(db)),
        pepper,
        WorkerClock,
        WorkerEntropy,
        WorkerTurnstile::from_secret(turnstile_secret, environment.as_deref()),
        select_email_adapter_from_env(&env),
        var("ACCOUNT_SITE_URL"),
    )
    .with_assets_base(var("PUBLIC_ASSETS_BASE_URL"))
    .with_service_secret(service_secret);
    let http_resp = service.handle(&http_req).await;
    to_worker_response(http_resp)
}

/// Converts a framework-agnostic [`HttpResponse`] into a [`worker::Response`].
fn to_worker_response(resp: HttpResponse) -> worker::Result<Response> {
    let mut worker_resp = if resp.status == 204 {
        Response::empty()?
    } else {
        Response::from_bytes(resp.body)?
    }
    .with_status(resp.status);

    let headers = Headers::new();
    for (name, value) in resp.headers {
        headers.append(&name, &value)?;
    }
    worker_resp = worker_resp.with_headers(headers);
    Ok(worker_resp)
}

/// Serializes a JSON body into a [`worker::Response`].
fn json_worker_response<T: serde::Serialize>(status: u16, value: &T) -> worker::Result<Response> {
    let bytes =
        serde_json::to_vec(value).unwrap_or_else(|_| b"{\"error\":\"encode_error\"}".to_vec());
    let headers = Headers::new();
    headers.set("Content-Type", "application/json; charset=utf-8")?;
    Ok(Response::from_bytes(bytes)?
        .with_status(status)
        .with_headers(headers))
}

/// Reads the request stream in bounded chunks, checking the cumulative size before copying.
async fn bounded_body(req: &Request, path: &str) -> worker::Result<Option<Vec<u8>>> {
    let limit = crate::service::body_limit(path);
    if req
        .headers()
        .get("Content-Length")?
        .and_then(|v| v.parse::<u64>().ok())
        .is_some_and(|n| n > limit as u64)
    {
        return Ok(None);
    }

    let mut bytes = Vec::new();
    if let Some(stream) = req.inner().body() {
        let reader: worker::web_sys::ReadableStreamDefaultReader =
            stream.get_reader().dyn_into().map_err(JsValue::from)?;
        loop {
            let chunk = worker::wasm_bindgen_futures::JsFuture::from(reader.read()).await?;
            if Reflect::get(&chunk, &"done".into())?.is_truthy() {
                break;
            }
            let data: Uint8Array = Reflect::get(&chunk, &"value".into())?.dyn_into()?;
            let len = data.length() as usize;
            if len > limit.saturating_sub(bytes.len()) {
                drop(reader.cancel());
                return Ok(None);
            }
            let start = bytes.len();
            bytes.resize(start + len, 0);
            data.copy_to(bytes.split_at_mut(start).1);
        }
    }
    Ok(Some(bytes))
}
