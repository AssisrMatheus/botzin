//! Command-line front end of `frame-compare`: parses arguments, runs the library, prints one report (T-197).

use std::fs;
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::process::ExitCode;

use botzin_log::logger;
use frame_compare::{
    CompareError, Frame, KeyColour, Options, Rect, Report, compare, decode_png, encode_png,
    percent, region, side_by_side,
};

/// Usage text printed for `--help` and after an argument error.
const HELP: &str = "\
# frame-compare: a port frame beside a capture of the original, by the 95% look rule (T-197)

synopsis:
  frame-compare compare <port.png> <original.png> [options]   score the port against the original
  frame-compare region <frame.png> <x,y,w,h>...               mean colour and luma of each rectangle

compare options (defaults in brackets):
  --tolerance <n>          largest channel difference of a pixel that is within [24]
  --shift <n>              search radius for a matching original pixel [0]
  --mask [name=]x,y,w,h    leave a rectangle out (repeatable; name it for the report)
  --key r,g,b,d            leave out pixels within d of a colour in either image (repeatable)
  --specks <luma>          leave out bright specks above the ring's 75th percentile by <luma> [off]
  --speck-radius <n>       ring radius of the speck test [4]
  --grow <n>               pixels the key and speck masks grow by [2]
  --pass <percent>         share within that passes [95]
  --grid <n>               cells per side of the diagnostic grid [4]
  --diff <out.png>         write the diff image (blue masked, red failing, grey within)
  --side <out.png>         write port | original | diff side by side

The first line is PASS or FAIL (compare) or PASS (region). Exit 0 on PASS, 1 on FAIL, 2 on a usage or I/O error.
Paths resolve from where pnpm was run. Diagnostics: BOTZIN_LOG=info or =debug.

example:
  frame-compare compare work/t-197/port/snow-pink.png work/t-185/original/frames/snow-pink.png \\
    --mask hud-top=0,0,1024,50 --specks 40 --diff work/t-197/frames/snow-pink-diff.png
";

/// A named mask rectangle from `--mask`.
struct NamedRect {
    /// The name given before `=`, or the rectangle's own text.
    name: String,
    /// The rectangle.
    rect: Rect,
}

/// Everything `compare` was asked for.
struct CompareArgs {
    /// The port's frame.
    port: PathBuf,
    /// The original's capture.
    original: PathBuf,
    /// Named rectangles, in the order given.
    masks: Vec<NamedRect>,
    /// The library's options.
    options: Options,
    /// Where to write the diff image.
    diff: Option<PathBuf>,
    /// Where to write port | original | diff.
    side: Option<PathBuf>,
}

/// Parses a number argument.
fn number<T: std::str::FromStr>(
    flag: &'static str,
    value: Option<&String>,
) -> Result<T, CompareError> {
    let text = value.cloned().unwrap_or_default();
    text.parse()
        .map_err(|_| CompareError::Argument(flag, text, "a number"))
}

/// Parses the arguments of `compare`.
fn parse_compare(args: &[String], cwd: &Path) -> Result<CompareArgs, CompareError> {
    let (Some(port), Some(original)) = (args.first(), args.get(1)) else {
        return Err(CompareError::Argument(
            "arguments",
            args.join(" "),
            "<port.png> <original.png>",
        ));
    };
    let mut parsed = CompareArgs {
        port: cwd.join(port),
        original: cwd.join(original),
        masks: Vec::new(),
        options: Options::default(),
        diff: None,
        side: None,
    };
    let mut flags = args.iter().skip(2);
    while let Some(flag) = flags.next() {
        let value = flags.next();
        match flag.as_str() {
            "--tolerance" => parsed.options.tolerance = number("--tolerance", value)?,
            "--shift" => parsed.options.shift = number("--shift", value)?,
            "--specks" => parsed.options.specks = Some(number("--specks", value)?),
            "--speck-radius" => parsed.options.speck_radius = number("--speck-radius", value)?,
            "--grow" => parsed.options.grow = number("--grow", value)?,
            "--pass" => parsed.options.pass_percent = number("--pass", value)?,
            "--grid" => parsed.options.grid = number("--grid", value)?,
            "--key" => parsed
                .options
                .keys
                .push(KeyColour::parse(value.map_or("", String::as_str))?),
            "--mask" => {
                let text = value.map_or("", String::as_str);
                let (name, spec) = text.split_once('=').unwrap_or((text, text));
                let rect = Rect::parse(spec)?;
                parsed.options.rects.push(rect);
                parsed.masks.push(NamedRect {
                    name: name.into(),
                    rect,
                });
            }
            "--diff" => parsed.diff = value.map(|v| cwd.join(v)),
            "--side" => parsed.side = value.map(|v| cwd.join(v)),
            _ => {
                return Err(CompareError::Argument(
                    "option",
                    flag.clone(),
                    "an option listed in --help",
                ));
            }
        }
    }
    Ok(parsed)
}

/// Reads and decodes one PNG.
fn read_frame(path: &Path) -> Result<Frame, String> {
    let bytes = fs::read(path).map_err(|e| format!("{}: {e}", path.display()))?;
    decode_png(&bytes).map_err(|e| format!("{}: {e}", path.display()))
}

/// Writes one PNG.
fn write_frame(path: &Path, frame: &Frame) -> Result<(), String> {
    let bytes = encode_png(frame).map_err(|e| format!("{}: {e}", path.display()))?;
    fs::write(path, bytes).map_err(|e| format!("{}: {e}", path.display()))
}

/// The report lines of one comparison.
fn report_lines(args: &CompareArgs, report: &Report) -> Vec<String> {
    let o = &args.options;
    let total = report.width * report.height;
    let verdict = if report.pass { "PASS" } else { "FAIL" };
    let mut lines = vec![
        format!(
            "{verdict} frame-compare: {:.2}% of compared pixels within {} (pass at {}%)",
            report.percent(),
            o.tolerance,
            o.pass_percent
        ),
        format!(
            "# frame-compare compare: {} vs {}",
            args.port.display(),
            args.original.display()
        ),
        String::new(),
        format!("size: {}x{} ({total} px)", report.width, report.height),
        format!(
            "compared: {} px ({:.2}% of the frame); within: {} px",
            report.compared,
            percent(report.compared, total),
            report.within
        ),
        format!(
            "masked: rectangles {} px, key colours {} px, specks {} px",
            report.masked_rect, report.masked_key, report.masked_speck
        ),
        format!(
            "options: tolerance {}, shift {}, specks {}, speck radius {}, grow {}",
            o.tolerance,
            o.shift,
            o.specks.map_or_else(|| "off".into(), |s| s.to_string()),
            o.speck_radius,
            o.grow
        ),
        format!(
            "bias (port - original, mean over compared): R {:+.1}, G {:+.1}, B {:+.1}; luma port {:.1}, original {:.1}",
            report.bias[0], report.bias[1], report.bias[2], report.luma[0], report.luma[1]
        ),
    ];
    if !args.masks.is_empty() {
        lines.extend([
            String::new(),
            "## Masks".into(),
            String::new(),
            "| Name | x | y | w | h |".into(),
            "| --- | --- | --- | --- | --- |".into(),
        ]);
        for m in &args.masks {
            let r = m.rect;
            lines.push(format!(
                "| {} | {} | {} | {} | {} |",
                m.name, r.x, r.y, r.w, r.h
            ));
        }
    }
    for k in &o.keys {
        lines.push(format!(
            "key colour: {},{},{} within {}",
            k.rgb[0], k.rgb[1], k.rgb[2], k.distance
        ));
    }
    lines.extend([
        String::new(),
        "## Grid (within / compared per cell)".into(),
        String::new(),
        "| Cell | x | y | w | h | Compared | Within % |".into(),
        "| --- | --- | --- | --- | --- | --- | --- |".into(),
    ]);
    for (i, cell) in report.cells.iter().enumerate() {
        let r = cell.rect;
        let share = if cell.compared == 0 {
            "-".into()
        } else {
            format!("{:.1}", percent(cell.within, cell.compared))
        };
        lines.push(format!(
            "| {i} | {} | {} | {} | {} | {} | {share} |",
            r.x, r.y, r.w, r.h, cell.compared
        ));
    }
    lines
}

/// Runs `compare`; returns the report lines and whether it passed.
fn run_compare(args: &[String], cwd: &Path) -> Result<(Vec<String>, bool), String> {
    let parsed = parse_compare(args, cwd).map_err(|e| e.to_string())?;
    let port = read_frame(&parsed.port)?;
    let original = read_frame(&parsed.original)?;
    let report = compare(&port, &original, &parsed.options).map_err(|e| e.to_string())?;
    let mut lines = report_lines(&parsed, &report);
    if let Some(path) = &parsed.diff {
        write_frame(path, &report.diff)?;
        lines.push(format!("\nwrote diff: {}", path.display()));
    }
    if let Some(path) = &parsed.side {
        write_frame(path, &side_by_side(&[&port, &original, &report.diff]))?;
        lines.push(format!("wrote side by side: {}", path.display()));
    }
    Ok((lines, report.pass))
}

/// Runs `region`; returns the report lines.
fn run_region(args: &[String], cwd: &Path) -> Result<Vec<String>, String> {
    let Some((path, rects)) = args.split_first() else {
        return Err("region needs <frame.png> and at least one x,y,w,h".into());
    };
    if rects.is_empty() {
        return Err("region needs at least one x,y,w,h".into());
    }
    let path = cwd.join(path);
    let frame = read_frame(&path)?;
    let mut lines = vec![
        format!("PASS frame-compare: {} regions measured", rects.len()),
        format!("# frame-compare region: {}", path.display()),
        String::new(),
        "| Rectangle | Pixels | R | G | B | Luma |".into(),
        "| --- | --- | --- | --- | --- | --- |".into(),
    ];
    for text in rects {
        let rect = Rect::parse(text).map_err(|e| e.to_string())?;
        let s = region(&frame, rect).map_err(|e| e.to_string())?;
        lines.push(format!(
            "| {},{},{},{} | {} | {:.1} | {:.1} | {:.1} | {:.1} |",
            s.rect.x,
            s.rect.y,
            s.rect.w,
            s.rect.h,
            s.count,
            s.mean[0],
            s.mean[1],
            s.mean[2],
            s.luma
        ));
    }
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
    let result = match args.split_first() {
        Some((command, _)) if command == "--help" || command == "-h" => {
            write!(out, "{HELP}")?;
            return Ok(ExitCode::SUCCESS);
        }
        Some((command, rest)) if command == "compare" => run_compare(rest, &cwd),
        Some((command, rest)) if command == "region" => run_region(rest, &cwd).map(|l| (l, true)),
        _ => {
            writeln!(io::stderr().lock(), "bad arguments\n\n{HELP}")?;
            return Ok(ExitCode::from(2));
        }
    };
    match result {
        Ok((lines, pass)) => {
            logger::info("frame-compare", "done", &[]);
            for line in lines {
                writeln!(out, "{line}")?;
            }
            Ok(if pass {
                ExitCode::SUCCESS
            } else {
                ExitCode::from(1)
            })
        }
        Err(message) => {
            logger::error("frame-compare", "failed", &[message.as_str().into()]);
            writeln!(
                out,
                "FAIL frame-compare: {message}\n\n## Error\n\n{message}\n\nnext step: check the paths and the \
                 option values against --help"
            )?;
            Ok(ExitCode::from(2))
        }
    }
}

/// Entry point: maps a failure to write the report onto exit code 2.
fn main() -> ExitCode {
    run().unwrap_or(ExitCode::from(2))
}
