//! Password-reset and verify-email template loading and placeholder substitution (`T-513`).
//!
//! Templates are generated at build time by `packages/email-templates` into
//! `src/email/templates/generated/password-reset.<locale>.{html,txt,subject}` with only the three
//! placeholders `{{username}}`, `{{link}}`, and `{{minutes}}`.
//! spec: docs/specs/networking/accounts.md#password-reset

use crate::email::adapter::OutgoingEmail;

/// English HTML password-reset template.
const RESET_EN_HTML: &str = include_str!("templates/generated/password-reset.en.html");
/// English plain-text password-reset template.
const RESET_EN_TXT: &str = include_str!("templates/generated/password-reset.en.txt");
/// English subject password-reset template.
const RESET_EN_SUBJECT: &str = include_str!("templates/generated/password-reset.en.subject");

/// Brazilian Portuguese HTML password-reset template.
const RESET_PT_BR_HTML: &str = include_str!("templates/generated/password-reset.pt-BR.html");
/// Brazilian Portuguese plain-text password-reset template.
const RESET_PT_BR_TXT: &str = include_str!("templates/generated/password-reset.pt-BR.txt");
/// Brazilian Portuguese subject password-reset template.
const RESET_PT_BR_SUBJECT: &str = include_str!("templates/generated/password-reset.pt-BR.subject");

/// English HTML verify-email template.
const VERIFY_EN_HTML: &str = include_str!("templates/generated/verify-email.en.html");
/// English plain-text verify-email template.
const VERIFY_EN_TXT: &str = include_str!("templates/generated/verify-email.en.txt");
/// English subject verify-email template.
const VERIFY_EN_SUBJECT: &str = include_str!("templates/generated/verify-email.en.subject");

/// Brazilian Portuguese HTML verify-email template.
const VERIFY_PT_BR_HTML: &str = include_str!("templates/generated/verify-email.pt-BR.html");
/// Brazilian Portuguese plain-text verify-email template.
const VERIFY_PT_BR_TXT: &str = include_str!("templates/generated/verify-email.pt-BR.txt");
/// Brazilian Portuguese subject verify-email template.
const VERIFY_PT_BR_SUBJECT: &str = include_str!("templates/generated/verify-email.pt-BR.subject");

/// Supported e-mail locales.
// spec: docs/specs/networking/accounts.md#password-reset
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum EmailLocale {
    /// English (`en`).
    En,
    /// Brazilian Portuguese (`pt-BR`, URL segment `br`).
    PtBr,
}

impl EmailLocale {
    /// Parses a requested locale string into a supported [`EmailLocale`], defaulting to English.
    // spec: docs/specs/networking/accounts.md#password-reset
    #[must_use]
    pub fn from_request(raw: &str) -> Self {
        let trimmed = raw.trim();
        if trimmed.eq_ignore_ascii_case("pt-br")
            || trimmed.eq_ignore_ascii_case("pt_br")
            || trimmed.eq_ignore_ascii_case("pt")
            || trimmed.eq_ignore_ascii_case("br")
        {
            Self::PtBr
        } else {
            Self::En
        }
    }

    /// Returns the URL path segment used in `<site>/<en|br>/#reset=<token>`.
    // spec: docs/specs/networking/accounts.md#password-reset
    #[must_use]
    pub const fn path_segment(self) -> &'static str {
        match self {
            Self::En => "en",
            Self::PtBr => "br",
        }
    }
}

/// Escapes HTML special characters for safe interpolation inside HTML templates.
// spec: docs/specs/networking/accounts.md#password-reset
#[must_use]
pub fn escape_html(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for ch in input.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&#39;"),
            other => out.push(other),
        }
    }
    out
}

/// Replaces `{{username}}`, `{{link}}`, `{{assets}}` and the template's own `{{<unit>}}` (`minutes` or
/// `hours`) in `template`.
fn fill_placeholders(
    template: &str,
    username: &str,
    link: &str,
    (unit, amount): (&str, &str),
    assets: &str,
) -> String {
    template
        .replace("{{assets}}", assets)
        .replace("{{username}}", username)
        .replace("{{link}}", link)
        .replace(&format!("{{{{{unit}}}}}"), amount)
}

/// Builds the verification link `<site>/<en|br>/#verify=<token>`.
// spec: docs/specs/networking/accounts.md#e-mail-verification
#[must_use]
pub fn build_verify_link(site_url: &str, locale: EmailLocale, token: &str) -> String {
    let base = site_url.trim_end_matches('/');
    format!("{base}/{}/#verify={token}", locale.path_segment())
}

/// Renders the verify-email message for `locale` like [`render_password_reset_email`], with `{{hours}}`.
// spec: docs/specs/networking/accounts.md#e-mail-verification
#[must_use]
pub fn render_verify_email(
    to: &str,
    locale: EmailLocale,
    username: &str,
    link: &str,
    hours: u64,
    assets: &str,
) -> OutgoingEmail {
    let (html_tpl, txt_tpl, subject_tpl) = match locale {
        EmailLocale::En => (VERIFY_EN_HTML, VERIFY_EN_TXT, VERIFY_EN_SUBJECT),
        EmailLocale::PtBr => (VERIFY_PT_BR_HTML, VERIFY_PT_BR_TXT, VERIFY_PT_BR_SUBJECT),
    };
    let amount = hours.to_string();
    let part = ("hours", amount.as_str());
    OutgoingEmail {
        to: to.to_owned(),
        subject: fill_placeholders(subject_tpl.trim(), username, link, part, assets),
        html: fill_placeholders(
            html_tpl,
            &escape_html(username),
            &escape_html(link),
            part,
            &escape_html(assets),
        ),
        text: fill_placeholders(txt_tpl, username, link, part, assets),
    }
}

/// Builds the reset link `<site>/<en|br>/#reset=<token>`.
// spec: docs/specs/networking/accounts.md#password-reset
#[must_use]
pub fn build_reset_link(site_url: &str, locale: EmailLocale, token: &str) -> String {
    let base = site_url.trim_end_matches('/');
    format!("{base}/{}/#reset={token}", locale.path_segment())
}

/// Renders the password-reset e-mail for `locale`, HTML-escaping placeholder values in the HTML
/// part while leaving plain text and subject unescaped.
// spec: docs/specs/networking/accounts.md#password-reset
#[must_use]
pub fn render_password_reset_email(
    to: &str,
    locale: EmailLocale,
    username: &str,
    link: &str,
    minutes: u64,
    assets: &str,
) -> OutgoingEmail {
    let (html_tpl, txt_tpl, subject_tpl) = match locale {
        EmailLocale::En => (RESET_EN_HTML, RESET_EN_TXT, RESET_EN_SUBJECT),
        EmailLocale::PtBr => (RESET_PT_BR_HTML, RESET_PT_BR_TXT, RESET_PT_BR_SUBJECT),
    };
    let minutes_str = minutes.to_string();
    let html_username = escape_html(username);
    let html_link = escape_html(link);

    OutgoingEmail {
        to: to.to_owned(),
        subject: fill_placeholders(
            subject_tpl.trim(),
            username,
            link,
            ("minutes", &minutes_str),
            assets,
        ),
        html: fill_placeholders(
            html_tpl,
            &html_username,
            &html_link,
            ("minutes", &minutes_str),
            &escape_html(assets),
        ),
        text: fill_placeholders(txt_tpl, username, link, ("minutes", &minutes_str), assets),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Verifies HTML escaping, placeholder substitution, and `<site>/<en|br>/#reset=<token>` links.
    // spec: docs/specs/networking/accounts.md#password-reset
    #[test]
    fn renders_reset_templates_with_html_escaping() {
        assert_eq!(
            build_reset_link("https://botzin.example/", EmailLocale::En, "tok123"),
            "https://botzin.example/en/#reset=tok123"
        );
        assert_eq!(
            build_reset_link("https://botzin.example", EmailLocale::PtBr, "tok123"),
            "https://botzin.example/br/#reset=tok123"
        );
        assert_eq!(EmailLocale::from_request("pt-BR"), EmailLocale::PtBr);
        assert_eq!(EmailLocale::from_request("br"), EmailLocale::PtBr);
        assert_eq!(EmailLocale::from_request("en"), EmailLocale::En);
        assert_eq!(EmailLocale::from_request("fr"), EmailLocale::En);

        let rendered = render_password_reset_email(
            "player@example.com",
            EmailLocale::En,
            "Bot<One>&\"'",
            "https://botzin.example/en/#reset=a&b",
            30,
            "https://botzin.example/api/account/email/v1",
        );
        assert!(rendered.html.contains("Bot&lt;One&gt;&amp;&quot;&#39;"));
        assert!(
            rendered
                .html
                .contains("https://botzin.example/en/#reset=a&amp;b")
        );
        assert!(rendered.html.contains("30"));
        assert!(!rendered.html.contains("{{username}}"));
        assert!(!rendered.html.contains("{{link}}"));
        assert!(!rendered.html.contains("{{minutes}}"));
        assert!(!rendered.html.contains("{{assets}}"));

        assert!(rendered.text.contains("Bot<One>&\"'"));
        assert!(
            rendered
                .text
                .contains("https://botzin.example/en/#reset=a&b")
        );
        assert!(rendered.text.contains("30"));
    }

    /// Verifies the verify-email message fills every placeholder, escapes the HTML and builds `#verify=` links.
    // spec: docs/specs/networking/accounts.md#e-mail-verification
    #[test]
    fn renders_verify_templates_with_html_escaping() {
        assert_eq!(
            build_verify_link("https://botzin.example/", EmailLocale::PtBr, "tok123"),
            "https://botzin.example/br/#verify=tok123"
        );
        for locale in [EmailLocale::En, EmailLocale::PtBr] {
            let rendered = render_verify_email(
                "player@example.com",
                locale,
                "Bot<One>",
                "https://botzin.example/en/#verify=a&b",
                24,
                "https://botzin.example/api/account/email/v1",
            );
            assert!(rendered.html.contains("Bot&lt;One&gt;"));
            assert!(rendered.html.contains("#verify=a&amp;b"));
            assert!(rendered.html.contains("24"));
            assert!(rendered.text.contains("#verify=a&b"));
            for part in [&rendered.html, &rendered.text, &rendered.subject] {
                assert!(!part.contains("{{"), "{part}");
            }
        }
    }
}
