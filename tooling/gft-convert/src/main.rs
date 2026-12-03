//! Command-line front end of `gft-convert`: parses arguments, runs the library, prints one report (T-115).

use std::fs;
use std::io::{self, Write};
use std::path::Path;
use std::process::ExitCode;

use botzin_log::logger;

/// Usage text printed for `--help` and after an argument error.
const HELP: &str = "\
# gft-convert: Torque .gft bitmap fonts to PNG sheets plus metrics JSON (T-115)

synopsis:
  gft-convert convert <font.gft> --out <dir>   write <dir>/<stem>.png (or <stem>.<n>.png) and <dir>/<stem>.json
  gft-convert measure <font.gft> <text>        print the font's cell, the advance of <text> and each glyph's rows

Output is original-derived: keep it under work/ (spec: docs/specs/release/versions.md#static-release-staging). Last line is PASS or FAIL.
Exit code 0 on PASS, 1 on FAIL, 2 on a usage or I/O error. Diagnostics: BOTZIN_LOG=info or =debug.
";

/// Converts one font; returns the report lines.
fn convert(font_path: &Path, out: &Path) -> Result<Vec<String>, String> {
    let bytes = fs::read(font_path).map_err(|e| format!("{}: {e}", font_path.display()))?;
    let font = gft_convert::parse(&bytes).map_err(|e| format!("{}: {e}", font_path.display()))?;
    let stem = font_path
        .file_stem()
        .and_then(|s| s.to_str())
        .ok_or("font path has no file name")?;
    fs::create_dir_all(out).map_err(|e| format!("{}: {e}", out.display()))?;
    let mut lines = Vec::new();
    for (index, sheet) in font.sheets.iter().enumerate() {
        let path = out.join(font.sheet_file(stem, index));
        fs::write(&path, &sheet.png).map_err(|e| format!("{}: {e}", path.display()))?;
        lines.push(format!(
            "wrote {} ({}x{})",
            path.display(),
            sheet.width,
            sheet.height
        ));
    }
    let json = out.join(format!("{stem}.json"));
    fs::write(&json, font.metrics_json(stem)).map_err(|e| format!("{}: {e}", json.display()))?;
    lines.push(format!("wrote {}", json.display()));
    lines.push(format!(
        "PASS gft-convert: {stem} height {} baseline {} glyphs {} sheets {}",
        font.height,
        font.baseline,
        font.chars.len(),
        font.sheets.len()
    ));
    Ok(lines)
}

/// Measures a string; returns the report lines.
fn measure(font_path: &Path, text: &str) -> Result<Vec<String>, String> {
    let bytes = fs::read(font_path).map_err(|e| format!("{}: {e}", font_path.display()))?;
    let font = gft_convert::parse(&bytes).map_err(|e| format!("{}: {e}", font_path.display()))?;
    let mut lines = vec![format!(
        "cell: height {} baseline {}",
        font.height, font.baseline
    )];
    for code in text.bytes() {
        if let Some(g) = font.glyph(code) {
            lines.push(format!(
                "glyph {:?}: {}x{} rows {} xOrigin {} yOrigin {} advance {}",
                char::from(code),
                g.width,
                g.height,
                g.height,
                g.x_origin,
                g.y_origin,
                g.x_increment
            ));
        }
    }
    let width = font.string_width(text);
    lines.push(format!("PASS gft-convert: {text:?} advance {width} px"));
    Ok(lines)
}

/// Runs the tool and returns its exit code, or an I/O error from writing the report.
fn run() -> io::Result<ExitCode> {
    let mut out = io::stdout().lock();
    let args: Vec<String> = std::env::args().skip(1).collect();
    // `pnpm --filter` runs in the package directory and records where it was invoked in `INIT_CWD`.
    let cwd = match std::env::var_os("INIT_CWD") {
        Some(dir) => dir.into(),
        None => std::env::current_dir()?,
    };
    let result = match args
        .iter()
        .map(String::as_str)
        .collect::<Vec<_>>()
        .as_slice()
    {
        ["--help" | "-h"] => {
            write!(out, "{HELP}")?;
            return Ok(ExitCode::SUCCESS);
        }
        ["convert", font, "--out", dir] => convert(&cwd.join(font), &cwd.join(dir)),
        ["measure", font, text] => measure(&cwd.join(font), text),
        _ => {
            writeln!(io::stderr().lock(), "bad arguments\n\n{HELP}")?;
            return Ok(ExitCode::from(2));
        }
    };
    match result {
        Ok(lines) => {
            logger::info("gft-convert", "done", &[]);
            for line in lines {
                writeln!(out, "{line}")?;
            }
            Ok(ExitCode::SUCCESS)
        }
        Err(message) => {
            logger::error("gft-convert", "failed", &[message.as_str().into()]);
            writeln!(out, "FAIL gft-convert: {message}")?;
            Ok(ExitCode::from(2))
        }
    }
}

/// Entry point: maps a failure to write the report onto exit code 2.
fn main() -> ExitCode {
    run().unwrap_or(ExitCode::from(2))
}
