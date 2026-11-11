//! The socket loop: serves the board, prints protocol lines flushed, and stops on submit or timeout.

use std::fs;
use std::io::{self, Read, Write};
use std::path::Path;
use std::time::{Duration, Instant};

use tiny_http::{Header, Response as HttpResponse, Server};

use crate::board::{Board, MAX_BODY, Request};

/// How the server stopped.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Outcome {
    /// The owner submitted.
    Done,
    /// The timeout expired first.
    Timeout,
}

/// Why serving failed.
#[derive(Debug, thiserror::Error)]
pub enum ServeError {
    /// The address could not be bound.
    #[error("cannot listen on {0}: {1}")]
    Bind(String, String),
    /// Writing a protocol line failed.
    #[error("cannot write to stdout: {0}")]
    Output(#[from] io::Error),
}

/// Prints one protocol line and flushes it, so a reader of the log sees it live.
fn emit<W: Write>(out: &mut W, line: &str) -> io::Result<()> {
    writeln!(out, "{line}")?;
    out.flush()
}

/// Value of the first header called `name`, if any.
fn header<'a>(request: &'a tiny_http::Request, name: &str) -> Option<&'a str> {
    request
        .headers()
        .iter()
        .find(|h| h.field.as_str().as_str().eq_ignore_ascii_case(name))
        .map(|h| h.value.as_str())
}

/// Serves `board` on `host:port` until the owner submits or `timeout` passes.
///
/// Prints `READY`, then the lines each request causes; on timeout prints `TIMEOUT` with the answers so far.
/// On submit it writes the result JSON to `result_path` before printing `RESULT`.
///
/// # Errors
///
/// [`ServeError`] when the address cannot be bound or stdout cannot be written.
pub fn serve<W: Write>(
    mut board: Board,
    host: &str,
    port: u16,
    timeout: Duration,
    result_path: &Path,
    out: &mut W,
) -> Result<Outcome, ServeError> {
    let server = Server::http((host, port))
        .map_err(|e| ServeError::Bind(format!("{host}:{port}"), e.to_string()))?;
    let actual = server.server_addr().to_ip().map_or(port, |a| a.port());
    emit(out, &format!("READY http://{host}:{actual}/"))?;
    let deadline = Instant::now() + timeout;
    loop {
        let now = Instant::now();
        if now >= deadline {
            emit(out, &format!("TIMEOUT {}", board.result_json()))?;
            return Ok(Outcome::Timeout);
        }
        let wait = (deadline - now).min(Duration::from_millis(250));
        let Ok(Some(mut request)) = server.recv_timeout(wait) else {
            continue;
        };
        let mut body = Vec::new();
        // A body read error leaves a short body, which the router rejects as not an answer.
        let _ = request
            .as_reader()
            .take(MAX_BODY as u64 + 1)
            .read_to_end(&mut body);
        let method = request.method().as_str().to_ascii_uppercase();
        let url = request.url().to_owned();
        let routed = board.route(&Request {
            method: &method,
            url: &url,
            body: &body,
            user_agent: header(&request, "User-Agent").unwrap_or(""),
            host: header(&request, "Host"),
            origin: header(&request, "Origin"),
        });
        if routed.finish
            && let Err(e) = fs::write(result_path, format!("{}\n", board.result_json()))
        {
            emit(
                out,
                &format!("WARN cannot write {}: {e}", result_path.display()),
            )?;
        }
        for line in &routed.lines {
            emit(out, line)?;
        }
        let mut response = HttpResponse::from_data(routed.body).with_status_code(routed.status);
        for (name, value) in [
            ("Content-Type", routed.content_type),
            ("Cache-Control", "no-store"),
        ] {
            if let Ok(h) = Header::from_bytes(name, value) {
                response = response.with_header(h);
            }
        }
        // The client may have gone; the answer is already recorded and printed.
        let _ = request.respond(response);
        if routed.finish {
            return Ok(Outcome::Done);
        }
    }
}
