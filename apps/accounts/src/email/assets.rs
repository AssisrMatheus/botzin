//! Account e-mail artwork. Production mail links directly to four versioned CDN images. For local development
//! the account Worker serves the crops from `build.rs` under `/api/account/email/<version>/<name>` (T-515).
//! spec: docs/specs/networking/accounts.md#password-reset

/// The content hash that versions the picture URLs, so a changed crop is never served from a stale cache.
pub const VERSION: &str = include_str!(concat!(env!("OUT_DIR"), "/email-version.txt"));

/// Content hash of the four published CDN pictures, also available in builds without the originals.
pub const CDN_VERSION: &str = include_str!("../../email-art-version.txt").trim_ascii();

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

/// Resolves e-mail artwork beside the game's CDN assets directory or under the local account Worker.
#[must_use]
pub fn base_url(site: &str, assets_base: Option<&str>) -> String {
    match assets_base.and_then(|base| base.trim().trim_end_matches('/').strip_suffix("/assets")) {
        Some(root) if root.starts_with("https://") || root.starts_with("http://") => {
            format!("{root}/email/{CDN_VERSION}")
        }
        _ => format!("{}{ROUTE}{VERSION}", site.trim_end_matches('/')),
    }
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

    /// A relative game asset path in development still produces an absolute URL in the message.
    #[test]
    fn relative_assets_use_local_crops() {
        assert_eq!(
            base_url("http://localhost:4321/", Some("/assets")),
            format!("http://localhost:4321{ROUTE}{VERSION}")
        );
    }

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
            assert_eq!(
                VERSION, CDN_VERSION,
                "publish the new crops and update the CDN pin"
            );
        }
        assert_eq!(
            base_url("https://botzin.example/", None),
            format!("https://botzin.example/api/account/email/{VERSION}")
        );
    }
}
