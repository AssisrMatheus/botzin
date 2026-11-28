//! The reset e-mail's pictures, cropped from the original login art by `build.rs` and served by the account worker
//! at `/api/account/email/<version>/<name>` (T-515). E-mail clients load them over HTTPS: background pictures cannot
//! come from `cid:` attachments. A checkout without `originals/` builds them empty and the routes answer 404.
//! spec: docs/specs/networking/accounts.md#password-reset

/// The content hash that versions the picture URLs, so a changed crop is never served from a stale cache.
pub const VERSION: &str = include_str!(concat!(env!("OUT_DIR"), "/email-version.txt"));

/// The route prefix the pictures live under.
pub const ROUTE: &str = "/api/account/email/";

/// Every served picture by file name.
const PICTURES: [(&str, &[u8]); 4] = [
    (
        "logo.png",
        include_bytes!(concat!(env!("OUT_DIR"), "/email-logo.png")),
    ),
    (
        "mascot.png",
        include_bytes!(concat!(env!("OUT_DIR"), "/email-mascot.png")),
    ),
    (
        "backdrop.png",
        include_bytes!(concat!(env!("OUT_DIR"), "/email-backdrop.png")),
    ),
    (
        "steel.png",
        include_bytes!(concat!(env!("OUT_DIR"), "/email-steel.png")),
    ),
];

/// The base URL the template's `{{assets}}` placeholder becomes: `<site>/api/account/email/<version>`.
#[must_use]
pub fn base_url(site: &str) -> String {
    format!("{}{ROUTE}{VERSION}", site.trim_end_matches('/'))
}

/// The picture a request path names (`/api/account/email/<version>/<name>`), when it exists and is not empty. Any
/// version is accepted: the URL's version only defeats caches.
#[must_use]
pub fn picture(path: &str) -> Option<&'static [u8]> {
    let rest = path.strip_prefix(ROUTE)?;
    let (_, name) = rest.split_once('/')?;
    PICTURES
        .iter()
        .find(|(file, bytes)| *file == name && !bytes.is_empty())
        .map(|(_, bytes)| *bytes)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Pictures resolve by name under any version, and only under the e-mail route.
    // spec: docs/specs/networking/accounts.md#password-reset
    #[test]
    fn serves_pictures_by_name() {
        let art = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../originals/game-pt-br/lang/pt-br/base/client/ui/menu/login/bg_login.png");
        assert_eq!(picture("/api/account/email/x/nope.png"), None);
        assert_eq!(picture("/api/account/logo.png"), None);
        if art.exists() {
            for name in ["logo.png", "mascot.png", "backdrop.png", "steel.png"] {
                let path = format!("{ROUTE}{VERSION}/{name}");
                assert!(picture(&path).is_some_and(|bytes| bytes.starts_with(b"\x89PNG")));
            }
            assert_eq!(VERSION.len(), 16);
        }
        assert_eq!(
            base_url("https://botzin.example/"),
            format!("https://botzin.example/api/account/email/{VERSION}")
        );
    }
}
