//! The review state and the request router: pure, so tests need no socket.
//!
//! [`Board::route`] turns one HTTP request into a [`Response`] and the stdout lines the request causes
//! (`OPEN`, `ANSWER`, `RESULT`, `DONE`). Only images listed in the manifest are reachable, by index
//! (`/img/<item>/<n>`); no request path is ever joined onto a file system path.

use std::fs::{self, File};
use std::io::Read;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use serde_json::json;

use crate::manifest::{Manifest, ManifestError};

/// The page, embedded so the binary is self-contained.
const PAGE: &str = include_str!("page.html");
/// Largest accepted request body, in bytes.
pub const MAX_BODY: usize = 64 * 1024;
/// Largest accepted note, in characters.
const MAX_NOTE: usize = 20_000;

/// The answer to one item, as reported on stdout and in the result file.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Answer {
    /// The item id.
    pub id: String,
    /// The chosen button, or `null` when none is chosen (yet).
    #[serde(default)]
    pub choice: Option<String>,
    /// The free-text note, empty when none.
    #[serde(default)]
    pub note: String,
}

/// What the router wants sent back and printed.
#[derive(Debug, PartialEq, Eq)]
pub struct Response {
    /// HTTP status code.
    pub status: u16,
    /// `Content-Type` header value.
    pub content_type: &'static str,
    /// Response body.
    pub body: Vec<u8>,
    /// Lines for stdout, without newline, in order.
    pub lines: Vec<String>,
    /// True once the review is submitted and the server should stop after replying.
    pub finish: bool,
}

/// The parts of a request the router looks at.
#[derive(Debug, Clone, Copy)]
pub struct Request<'a> {
    /// HTTP method, upper case.
    pub method: &'a str,
    /// Request target, path and optional query.
    pub url: &'a str,
    /// Request body.
    pub body: &'a [u8],
    /// `User-Agent` header, empty when absent.
    pub user_agent: &'a str,
    /// `Host` header, if sent.
    pub host: Option<&'a str>,
    /// `Origin` header, if sent.
    pub origin: Option<&'a str>,
}

/// The manifest, the resolved image files and the answers so far.
#[derive(Debug)]
pub struct Board {
    /// The validated manifest.
    manifest: Manifest,
    /// Resolved file path of each image, per item.
    paths: Vec<Vec<PathBuf>>,
    /// Resolved files of each compare, per item: left, right, left masked, right masked.
    compare_paths: Vec<Vec<[Option<PathBuf>; 4]>>,
    /// One answer per item, in item order.
    answers: Vec<Answer>,
}

/// Width and height from the IHDR chunk of a PNG file.
///
/// # Errors
///
/// A message when the file cannot be read or does not start with a PNG signature and IHDR chunk.
pub fn png_size(path: &Path) -> Result<(u32, u32), String> {
    let mut head = [0_u8; 24];
    File::open(path)
        .and_then(|mut f| f.read_exact(&mut head))
        .map_err(|e| e.to_string())?;
    if head.get(..8) != Some(&[0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a][..])
        || head.get(12..16) != Some(&b"IHDR"[..])
    {
        return Err("not a PNG".into());
    }
    let be = |at: usize| {
        head.get(at..at + 4)
            .and_then(|b| <[u8; 4]>::try_from(b).ok())
            .map(u32::from_be_bytes)
            .ok_or_else(|| "short header".to_string())
    };
    Ok((be(16)?, be(20)?))
}

impl Board {
    /// Builds the board, resolving each image against `base` and checking it is a file.
    ///
    /// # Errors
    ///
    /// [`ManifestError::MissingImage`] for the first listed image that is not a file.
    pub fn new(manifest: Manifest, base: &Path) -> Result<Self, ManifestError> {
        let mut paths = Vec::new();
        for item in &manifest.items {
            let mut item_paths = Vec::new();
            for image in &item.images {
                let path = base.join(&image.path);
                if !path.is_file() {
                    return Err(ManifestError::MissingImage {
                        item: item.id.clone(),
                        path: path.display().to_string(),
                    });
                }
                item_paths.push(path);
            }
            paths.push(item_paths);
        }
        let compare_paths = Self::resolve_compares(&manifest, base)?;
        let answers = manifest
            .items
            .iter()
            .map(|item| Answer {
                id: item.id.clone(),
                choice: None,
                note: String::new(),
            })
            .collect();
        Ok(Self {
            manifest,
            paths,
            compare_paths,
            answers,
        })
    }

    /// Resolves every compare's files and checks they exist, are PNGs and share the left image's size.
    fn resolve_compares(
        manifest: &Manifest,
        base: &Path,
    ) -> Result<Vec<Vec<[Option<PathBuf>; 4]>>, ManifestError> {
        let mut all = Vec::new();
        for item in &manifest.items {
            let mut item_compares = Vec::new();
            for (index, c) in item.compares.iter().enumerate() {
                let bad = |reason: String| ManifestError::BadCompare {
                    item: item.id.clone(),
                    index,
                    reason,
                };
                let names = [
                    Some(c.left.as_str()),
                    Some(c.right.as_str()),
                    c.left_masked.as_deref(),
                    c.right_masked.as_deref(),
                ];
                let mut slots: [Option<PathBuf>; 4] = [None, None, None, None];
                let mut size = None;
                for (slot, name) in slots.iter_mut().zip(names) {
                    let Some(name) = name else { continue };
                    let path = base.join(name);
                    if !path.is_file() {
                        return Err(ManifestError::MissingImage {
                            item: item.id.clone(),
                            path: path.display().to_string(),
                        });
                    }
                    let found = png_size(&path).map_err(|e| bad(format!("{name}: {e}")))?;
                    if *size.get_or_insert(found) != found {
                        return Err(bad(format!(
                            "{name} is {}x{}, expected {}x{}",
                            found.0,
                            found.1,
                            size.map_or(0, |s: (u32, u32)| s.0),
                            size.map_or(0, |s: (u32, u32)| s.1)
                        )));
                    }
                    *slot = Some(path);
                }
                item_compares.push(slots);
            }
            all.push(item_compares);
        }
        Ok(all)
    }

    /// One-line JSON array of every answer so far (the `RESULT` payload and the result file).
    #[must_use]
    pub fn result_json(&self) -> String {
        serde_json::to_string(&self.answers).unwrap_or_else(|_| "[]".into())
    }

    /// Ids of the items that need a choice and have none.
    fn missing(&self) -> Vec<&str> {
        self.manifest
            .items
            .iter()
            .zip(&self.answers)
            .filter(|(item, answer)| !item.choices.is_empty() && answer.choice.is_none())
            .map(|(item, _)| item.id.as_str())
            .collect()
    }

    /// Routes one request.
    pub fn route(&mut self, request: &Request<'_>) -> Response {
        let path = request.url.split('?').next().unwrap_or("");
        match (request.method, path) {
            ("GET" | "HEAD", "/") => {
                let mut r = reply(200, "text/html; charset=utf-8", PAGE.as_bytes().to_vec());
                r.lines
                    .push(format!("OPEN {}", short_agent(request.user_agent)));
                r
            }
            ("GET" | "HEAD", "/manifest.json") => self.manifest_reply(),
            ("GET" | "HEAD", _) => path
                .strip_prefix("/img/")
                .and_then(|rest| self.image(rest))
                .or_else(|| {
                    path.strip_prefix("/cmp/")
                        .and_then(|rest| self.compare_file(rest))
                })
                .unwrap_or_else(|| error(404, "not found")),
            ("POST", "/answer" | "/submit") if !same_origin(request) => {
                error(403, "cross-origin request refused")
            }
            ("POST", _) if request.body.len() > MAX_BODY => error(413, "body too large"),
            ("POST", "/answer") => self.answer(request.body),
            ("POST", "/submit") => self.submit(),
            _ => error(404, "not found"),
        }
    }

    /// The manifest as the page needs it: image URLs instead of paths, plus the current answers.
    fn manifest_reply(&self) -> Response {
        let items: Vec<_> = self
            .manifest
            .items
            .iter()
            .enumerate()
            .map(|(i, item)| {
                let images: Vec<_> = item
                    .images
                    .iter()
                    .enumerate()
                    .map(|(n, image)| {
                        json!({"src": format!("/img/{i}/{n}"), "caption": image.caption,
                               "highlights": image.highlights})
                    })
                    .collect();
                let compares: Vec<_> = item
                    .compares
                    .iter()
                    .zip(self.compare_paths.get(i).into_iter().flatten())
                    .enumerate()
                    .map(|(n, (c, files))| {
                        let url = |slot: usize| {
                            files
                                .get(slot)
                                .and_then(Option::as_ref)
                                .map(|_| format!("/cmp/{i}/{n}/{slot}"))
                        };
                        json!({"caption": c.caption, "left": url(0), "right": url(1),
                               "left_masked": url(2), "right_masked": url(3),
                               "left_label": c.left_label, "right_label": c.right_label,
                               "highlights": c.highlights})
                    })
                    .collect();
                json!({"id": item.id, "title": item.title, "body": item.body,
                       "look_for": item.look_for, "images": images, "compares": compares,
                       "choices": item.choices, "note": item.note})
            })
            .collect();
        let value = json!({"title": self.manifest.title, "intro": self.manifest.intro,
                           "items": items, "answers": self.answers});
        reply(200, "application/json", value.to_string().into_bytes())
    }

    /// Serves `<item>/<n>` if it names an image of the manifest.
    fn image(&self, rest: &str) -> Option<Response> {
        let (item, n) = rest.split_once('/')?;
        let path = self
            .paths
            .get(item.parse::<usize>().ok()?)?
            .get(n.parse::<usize>().ok()?)?;
        let bytes = fs::read(path).ok()?;
        Some(reply(200, content_type(path), bytes))
    }

    /// Serves `<item>/<n>/<slot>` if it names a listed file of a compare (slot 0..4: left, right, masked pair).
    fn compare_file(&self, rest: &str) -> Option<Response> {
        let mut parts = rest.split('/');
        let (item, n, slot) = (parts.next()?, parts.next()?, parts.next()?);
        if parts.next().is_some() {
            return None;
        }
        let files = self
            .compare_paths
            .get(item.parse::<usize>().ok()?)?
            .get(n.parse::<usize>().ok()?)?;
        let path = files.get(slot.parse::<usize>().ok()?)?.as_ref()?;
        let bytes = fs::read(path).ok()?;
        Some(reply(200, content_type(path), bytes))
    }

    /// Records one answer; prints `ANSWER` only when it changed.
    fn answer(&mut self, body: &[u8]) -> Response {
        let Ok(incoming) = serde_json::from_slice::<Answer>(body) else {
            return error(400, "body is not an answer");
        };
        let Some(index) = self.manifest.items.iter().position(|i| i.id == incoming.id) else {
            return error(400, "unknown item id");
        };
        let (Some(item), Some(slot)) =
            (self.manifest.items.get(index), self.answers.get_mut(index))
        else {
            return error(400, "unknown item id");
        };
        let choice = incoming.choice.filter(|c| !c.is_empty());
        if choice.as_ref().is_some_and(|c| !item.choices.contains(c)) {
            return error(400, "not a choice of this item");
        }
        if incoming.note.chars().count() > MAX_NOTE {
            return error(400, "note too long");
        }
        let note = if item.note {
            incoming.note
        } else {
            String::new()
        };
        let next = Answer {
            id: incoming.id,
            choice,
            note,
        };
        let mut r = reply(200, "application/json", b"{\"ok\":true}".to_vec());
        if *slot != next {
            if let Ok(line) = serde_json::to_string(&next) {
                r.lines.push(format!("ANSWER {line}"));
            }
            *slot = next;
        }
        r
    }

    /// Finishes the review when every item that needs a choice has one.
    fn submit(&self) -> Response {
        let missing = self.missing();
        if !missing.is_empty() {
            let body = json!({"error": "items without a choice", "missing": missing});
            return reply(409, "application/json", body.to_string().into_bytes());
        }
        let mut r = reply(200, "application/json", b"{\"ok\":true}".to_vec());
        r.lines.push(format!("RESULT {}", self.result_json()));
        r.lines.push("DONE".into());
        r.finish = true;
        r
    }
}

/// A reply with no stdout lines.
fn reply(status: u16, content_type: &'static str, body: Vec<u8>) -> Response {
    Response {
        status,
        content_type,
        body,
        lines: Vec::new(),
        finish: false,
    }
}

/// A JSON error reply.
fn error(status: u16, message: &str) -> Response {
    reply(
        status,
        "application/json",
        json!({"error": message}).to_string().into_bytes(),
    )
}

/// True when a request carries no `Origin`, or one whose authority equals the `Host` header.
fn same_origin(request: &Request<'_>) -> bool {
    match (request.origin, request.host) {
        (None, _) => true,
        (Some(origin), Some(host)) => origin
            .split_once("://")
            .is_some_and(|(_, authority)| authority == host),
        (Some(_), None) => false,
    }
}

/// `Content-Type` of an image by extension.
fn content_type(path: &Path) -> &'static str {
    match path
        .extension()
        .and_then(|e| e.to_str())
        .map(str::to_ascii_lowercase)
        .as_deref()
    {
        Some("png") => "image/png",
        Some("jpg" | "jpeg") => "image/jpeg",
        Some("gif") => "image/gif",
        Some("webp") => "image/webp",
        Some("svg") => "image/svg+xml",
        _ => "application/octet-stream",
    }
}

/// A short `Browser/OS` label from a `User-Agent`, for the `OPEN` line.
#[must_use]
pub fn short_agent(user_agent: &str) -> String {
    let browser = if user_agent.contains("Edg/") {
        "Edge"
    } else if user_agent.contains("Firefox/") {
        "Firefox"
    } else if user_agent.contains("Chrome/") || user_agent.contains("CriOS/") {
        "Chrome"
    } else if user_agent.contains("Safari/") {
        "Safari"
    } else if user_agent.is_empty() {
        return "unknown".into();
    } else {
        "other"
    };
    let os = if user_agent.contains("iPhone") || user_agent.contains("iPad") {
        "iOS"
    } else if user_agent.contains("Android") {
        "Android"
    } else if user_agent.contains("Macintosh") {
        "macOS"
    } else if user_agent.contains("Windows") {
        "Windows"
    } else if user_agent.contains("Linux") {
        "Linux"
    } else {
        "unknown-os"
    };
    format!("{browser}/{os}")
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A temporary directory with two images and a board over them.
    fn board(name: &str) -> (Board, PathBuf) {
        let dir =
            std::env::temp_dir().join(format!("review-board-test-{name}-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("a.png"), b"PNGA").unwrap();
        fs::write(dir.join("b.png"), b"PNGB").unwrap();
        fs::write(dir.join("secret.txt"), b"secret").unwrap();
        let manifest = Manifest::parse(
            r#"{"title":"T","intro":"I","items":[
            {"id":"one","title":"One","images":[{"path":"a.png"},{"path":"b.png"}],
             "choices":["approve","reject"],"note":true},
            {"id":"two","title":"Two","choices":["yes","no"]},
            {"id":"info","title":"Info"}]}"#,
        )
        .unwrap();
        (Board::new(manifest, &dir).unwrap(), dir)
    }

    /// A request with the given parts and no browser headers.
    fn req<'a>(method: &'a str, url: &'a str, body: &'a [u8]) -> Request<'a> {
        Request {
            method,
            url,
            body,
            user_agent: "",
            host: None,
            origin: None,
        }
    }

    /// A missing image fails construction with the item and path.
    #[test]
    fn missing_image_is_an_error() {
        let manifest = Manifest::parse(
            r#"{"title":"T","items":[{"id":"a","title":"A","images":[{"path":"nope.png"}]}]}"#,
        )
        .unwrap();
        let err = Board::new(manifest, Path::new("/nonexistent-dir")).unwrap_err();
        assert!(matches!(err, ManifestError::MissingImage { ref item, .. } if item == "a"));
    }

    /// Images are served by index only; anything else, including traversal, is 404.
    #[test]
    fn image_routing_has_no_traversal() {
        let (mut b, _) = board("img");
        let ok = b.route(&req("GET", "/img/0/1", b""));
        assert_eq!(
            (ok.status, ok.content_type, ok.body.as_slice()),
            (200, "image/png", &b"PNGB"[..])
        );
        for url in [
            "/img/0/2",
            "/img/1/0",
            "/img/3/0",
            "/img/../secret.txt",
            "/img/0/../secret.txt",
            "/img/0/0/x",
            "/img/-1/0",
            "/img/a.png",
            "/img/0",
            "/secret.txt",
            "/img/0/%2e%2e/secret.txt",
        ] {
            assert_eq!(b.route(&req("GET", url, b"")).status, 404, "{url}");
        }
        assert_eq!(b.route(&req("GET", "/img/0/0?x=1", b"")).body, b"PNGA");
    }

    /// The page load prints OPEN with the short agent.
    #[test]
    fn open_line() {
        let (mut b, _) = board("open");
        let mut r = req("GET", "/", b"");
        r.user_agent = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/17.4 Safari/605.1.15";
        let resp = b.route(&r);
        assert_eq!(resp.status, 200);
        assert_eq!(resp.lines, ["OPEN Safari/macOS"]);
    }

    /// Agents are shortened by browser and system.
    #[test]
    fn short_agents() {
        assert_eq!(
            short_agent("Mozilla/5.0 (Windows NT 10.0) Chrome/120 Safari/537 Edg/120"),
            "Edge/Windows"
        );
        assert_eq!(short_agent("curl/8"), "other/unknown-os");
        assert_eq!(short_agent(""), "unknown");
    }

    /// An answer prints once, a repeat prints nothing, and bad answers are refused.
    #[test]
    fn answers() {
        let (mut b, _) = board("ans");
        let r = b.route(&req(
            "POST",
            "/answer",
            br#"{"id":"one","choice":"approve","note":"ok"}"#,
        ));
        assert_eq!(r.status, 200);
        assert_eq!(
            r.lines,
            [r#"ANSWER {"id":"one","choice":"approve","note":"ok"}"#]
        );
        let again = b.route(&req(
            "POST",
            "/answer",
            br#"{"id":"one","choice":"approve","note":"ok"}"#,
        ));
        assert_eq!(again.lines.len(), 0);
        let changed = b.route(&req(
            "POST",
            "/answer",
            br#"{"id":"one","choice":"reject","note":"ok"}"#,
        ));
        assert_eq!(
            changed.lines,
            [r#"ANSWER {"id":"one","choice":"reject","note":"ok"}"#]
        );
        for body in [
            &br#"{"id":"zzz","choice":"x"}"#[..],
            br#"{"id":"one","choice":"maybe"}"#,
            b"not json",
            br#"{"choice":"approve"}"#,
        ] {
            assert_eq!(b.route(&req("POST", "/answer", body)).status, 400);
        }
        let big = format!(r#"{{"id":"one","note":"{}"}}"#, "x".repeat(MAX_BODY));
        assert_eq!(b.route(&req("POST", "/answer", big.as_bytes())).status, 413);
    }

    /// A note on an item without a note box is dropped, and a null choice clears the choice.
    #[test]
    fn note_and_clear() {
        let (mut b, _) = board("note");
        let r = b.route(&req(
            "POST",
            "/answer",
            br#"{"id":"two","choice":"yes","note":"x"}"#,
        ));
        assert_eq!(r.lines, [r#"ANSWER {"id":"two","choice":"yes","note":""}"#]);
        let cleared = b.route(&req("POST", "/answer", br#"{"id":"two","choice":null}"#));
        assert_eq!(
            cleared.lines,
            [r#"ANSWER {"id":"two","choice":null,"note":""}"#]
        );
    }

    /// Submit needs a choice on every item that has choices, then prints RESULT and DONE and finishes.
    #[test]
    fn submit_flow() {
        let (mut b, _) = board("submit");
        let early = b.route(&req("POST", "/submit", b""));
        assert_eq!(early.status, 409);
        assert!(!early.finish && early.lines.is_empty());
        assert!(String::from_utf8_lossy(&early.body).contains(r#""missing":["one","two"]"#));
        let _ = b.route(&req(
            "POST",
            "/answer",
            br#"{"id":"one","choice":"approve","note":"n\n1"}"#,
        ));
        let _ = b.route(&req("POST", "/answer", br#"{"id":"two","choice":"no"}"#));
        let done = b.route(&req("POST", "/submit", b""));
        assert!(done.finish);
        assert_eq!(done.lines.len(), 2);
        assert_eq!(done.lines.last().map(String::as_str), Some("DONE"));
        let payload = done
            .lines
            .first()
            .and_then(|l| l.strip_prefix("RESULT "))
            .unwrap();
        assert!(!payload.contains('\n'));
        let parsed: Vec<Answer> = serde_json::from_str(payload).unwrap();
        assert_eq!(parsed.len(), 3);
        assert_eq!(parsed.first().map(|a| a.note.as_str()), Some("n\n1"));
        assert_eq!(parsed.get(2).and_then(|a| a.choice.clone()), None);
        assert_eq!(payload, b.result_json());
    }

    /// A cross-origin POST is refused; a same-origin one passes.
    #[test]
    fn origin_check() {
        let (mut b, _) = board("origin");
        let mut r = req("POST", "/answer", br#"{"id":"two","choice":"yes"}"#);
        r.host = Some("localhost:8790");
        r.origin = Some("http://evil.example");
        assert_eq!(b.route(&r).status, 403);
        r.origin = Some("http://localhost:8790");
        assert_eq!(b.route(&r).status, 200);
    }

    /// The manifest reply hides file paths and carries the answers.
    #[test]
    fn manifest_reply_has_urls_not_paths() {
        let (mut b, dir) = board("manifest");
        let text = String::from_utf8(b.route(&req("GET", "/manifest.json", b"")).body).unwrap();
        assert!(
            text.contains("/img/0/0")
                && !text.contains("a.png")
                && !text.contains(&*dir.to_string_lossy())
        );
        assert!(text.contains(r#""answers""#));
    }

    /// The first 24 bytes of a PNG of the given size (signature, IHDR length, type, width, height).
    fn fake_png(w: u32, h: u32) -> Vec<u8> {
        let mut b = vec![0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13];
        b.extend_from_slice(b"IHDR");
        b.extend_from_slice(&w.to_be_bytes());
        b.extend_from_slice(&h.to_be_bytes());
        b
    }

    /// A board with one compare, with the given right-image size and a masked left image.
    fn compare_board(name: &str, right: (u32, u32)) -> (Manifest, PathBuf) {
        let dir =
            std::env::temp_dir().join(format!("review-board-cmp-{name}-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("l.png"), fake_png(40, 20)).unwrap();
        fs::write(dir.join("lm.png"), fake_png(40, 20)).unwrap();
        fs::write(dir.join("r.png"), fake_png(right.0, right.1)).unwrap();
        fs::write(dir.join("secret.txt"), b"secret").unwrap();
        let manifest = Manifest::parse(
            r#"{"title":"T","items":[{"id":"a","title":"A","compares":[
            {"left":"l.png","right":"r.png","left_masked":"lm.png"}]}]}"#,
        )
        .unwrap();
        (manifest, dir)
    }

    /// The board of [`compare_board`].
    fn compare_result(name: &str, right: (u32, u32)) -> Result<Board, ManifestError> {
        let (manifest, dir) = compare_board(name, right);
        Board::new(manifest, &dir)
    }

    /// PNG sizes are read from the header; other files are refused.
    #[test]
    fn png_sizes() {
        let dir = std::env::temp_dir().join(format!("review-board-png-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("a.png"), fake_png(7, 9)).unwrap();
        fs::write(dir.join("b.png"), b"PNGPNGPNGPNGPNGPNGPNGPNGPNG").unwrap();
        assert_eq!(png_size(&dir.join("a.png")), Ok((7, 9)));
        assert!(png_size(&dir.join("b.png")).is_err());
        assert!(png_size(&dir.join("missing.png")).is_err());
    }

    /// Compares of different sizes fail at construction; equal sizes pass.
    #[test]
    fn compare_size_check() {
        assert!(compare_result("same", (40, 20)).is_ok());
        let err = compare_result("diff", (40, 21)).unwrap_err();
        assert!(matches!(err, ManifestError::BadCompare { ref item, index: 0, .. } if item == "a"));
    }

    /// Compare files are served by slot only when listed; unlisted masked slots and traversal are 404.
    #[test]
    fn compare_routing() {
        let mut b = compare_result("route", (40, 20)).unwrap();
        for (url, status) in [
            ("/cmp/0/0/0", 200),
            ("/cmp/0/0/1", 200),
            ("/cmp/0/0/2", 200),
            ("/cmp/0/0/3", 404),
            ("/cmp/0/0/4", 404),
            ("/cmp/0/1/0", 404),
            ("/cmp/1/0/0", 404),
            ("/cmp/0/0", 404),
            ("/cmp/0/0/0/0", 404),
            ("/cmp/0/0/../../secret.txt", 404),
            ("/cmp/../secret.txt", 404),
        ] {
            assert_eq!(b.route(&req("GET", url, b"")).status, status, "{url}");
        }
        let text = String::from_utf8(b.route(&req("GET", "/manifest.json", b"")).body).unwrap();
        assert!(
            text.contains(r#""left_masked":"/cmp/0/0/2""#)
                && text.contains(r#""right_masked":null"#)
        );
        assert!(!text.contains("l.png"));
    }
}
