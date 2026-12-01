//! Command-line front end of `frame-compare`: parses arguments, runs the library, prints one report (T-197).

use std::fs;
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::process::ExitCode;

use botzin_log::logger;
use frame_compare::sheet::{SheetOptions, Tile, contact_sheet};
use frame_compare::{
    CellOptions, CellsReport, CompareError, Frame, KeyColour, Options, Rect, Report, cell_overlay,
    compare, compare_cells, decode_image, decode_png, encode_png, look, mask_overlay, percent,
    region, side_by_side,
};

/// Usage text printed for `--help` and after an argument error.
const HELP: &str = "\
# frame-compare: a port frame beside a capture of the original, by the 95% look rule (T-197)

synopsis:
  frame-compare compare <port.png> <original.png> [options]   score the port against the original
  frame-compare cells <port.png> <original.png> [options]     score by the cell rule (owner, 2026-11-11)
  frame-compare region <frame.png> <x,y,w,h>...               mean colour and luma of each rectangle
  frame-compare look <frame.png|jpg> [name=]x,y,w,h...        tonal measures of each rectangle (T-467)
  frame-compare sheet --out <sheet.png> [options] <label>=<frame.png>[,<frame.png>]...
                                                              contact sheet of labelled frames or pairs (T-532)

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

cells options (defaults in brackets): the cell rule cuts the frame into --cell px cells; a cell is compared when at
least --min-unmasked of its pixels are unmasked (masks apply to both frames), and passes when the mean R, G, B and
luma of the port over those pixels are each within --bound of the original's. A region passes when it compared a
cell and every compared cell passes.
  --cell <n>               cell side in pixels [50]
  --bound <n>              largest mean difference, 0..255 units [13]
  --min-unmasked <share>   share of a cell's pixels that must be unmasked [0.5]
  --mask [name=]x,y,w,h    mask a rectangle (repeatable)
  --masks <file.json>      masks from JSON: [{\"name\":\"hud\",\"rect\":[x,y,w,h]}, ...] or {\"masks\":[...]}
  --specks <luma>, --speck-radius <n>, --grow <n>   the speck mask, as in compare [off, 4, 2]
  --region name=x,y,w,h    score only cells whose centre is inside (repeatable) [the whole frame]
  --heat <out.png>         write port | original | cell verdicts (green pass, red fail, blue masked)
  --masked-out <dir>       write port.masked.png and original.masked.png: each frame with every masked pixel
                           (rectangles and specks of either frame, the set the score leaves out) 60% blue

look measures each rectangle (PNG or JPEG frame): Rec. 601 luma at p1, p5, p50, p95 and p99, the mean, the mean HSV
saturation, the local contrast (mean luma standard deviation of its 8x8 blocks) and the share of pixels below luma 32.
It compares a port frame's tone with a reference frame's; crop out HUD and UI with the rectangles.

sheet options (defaults in brackets): each argument is one tile, `label=frame.png` or a pair
`label=left.png,right.png` (left and right side by side, tagged); a missing file draws as a grey MISSING tile.
  --out <sheet.png>        where the sheet is written (required)
  --columns <n>            tiles per row [3]
  --width <px>             tile width; a pair splits it [480]
  --title <text>           title line over the sheet [none]
  --tags <left>,<right>    the pair tags [ORIGINAL,PORT]
  --scale <n>              label font scale, 5x7 pixels each n px square [2]

The first line is PASS or FAIL (compare, cells) or PASS (region, look). Exit 0 on PASS, 1 on FAIL, 2 on a usage or I/O error.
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

/// Everything `cells` was asked for.
struct CellsArgs {
    /// The port's frame.
    port: PathBuf,
    /// The original's capture.
    original: PathBuf,
    /// Named mask rectangles, in the order given (command line first, then the JSON file).
    masks: Vec<NamedRect>,
    /// The library's options (rectangles filled from `masks`).
    options: CellOptions,
    /// Where to write port | original | verdicts.
    heat: Option<PathBuf>,
    /// Directory for `port.masked.png` and `original.masked.png`.
    masked_out: Option<PathBuf>,
}

/// Reads the masks of a `--masks` JSON file.
fn read_masks(path: &Path) -> Result<Vec<NamedRect>, String> {
    let bad = |what: &str| format!("{}: {what}", path.display());
    let text = fs::read_to_string(path).map_err(|e| bad(&e.to_string()))?;
    let value: serde_json::Value = serde_json::from_str(&text).map_err(|e| bad(&e.to_string()))?;
    let list = value
        .get("masks")
        .unwrap_or(&value)
        .as_array()
        .ok_or_else(|| bad("expected an array of masks or {\"masks\": [...]}"))?;
    list.iter()
        .enumerate()
        .map(|(i, entry)| {
            let name = entry
                .get("name")
                .and_then(serde_json::Value::as_str)
                .map_or_else(|| format!("mask-{i}"), String::from);
            let parts: Option<Vec<u32>> = entry
                .get("rect")
                .and_then(serde_json::Value::as_array)
                .and_then(|a| {
                    a.iter()
                        .map(|n| n.as_u64().and_then(|n| u32::try_from(n).ok()))
                        .collect()
                });
            match parts.as_deref() {
                Some(&[x, y, w, h]) => Ok(NamedRect {
                    name,
                    rect: Rect { x, y, w, h },
                }),
                _ => Err(bad(&format!(
                    "mask {i} ({name}) needs \"rect\": [x, y, w, h]"
                ))),
            }
        })
        .collect()
}

/// Parses the arguments of `cells`.
fn parse_cells(args: &[String], cwd: &Path) -> Result<CellsArgs, String> {
    let (Some(port), Some(original)) = (args.first(), args.get(1)) else {
        return Err("cells needs <port.png> <original.png>".into());
    };
    let mut parsed = CellsArgs {
        port: cwd.join(port),
        original: cwd.join(original),
        masks: Vec::new(),
        options: CellOptions::default(),
        heat: None,
        masked_out: None,
    };
    let mut flags = args.iter().skip(2);
    while let Some(flag) = flags.next() {
        let value = flags.next();
        let text = value.map_or("", String::as_str);
        let o = &mut parsed.options;
        match flag.as_str() {
            "--cell" => o.cell = number("--cell", value).map_err(|e| e.to_string())?,
            "--bound" => o.bound = number("--bound", value).map_err(|e| e.to_string())?,
            "--min-unmasked" => {
                o.min_unmasked = number("--min-unmasked", value).map_err(|e| e.to_string())?;
            }
            "--specks" => o.specks = Some(number("--specks", value).map_err(|e| e.to_string())?),
            "--speck-radius" => {
                o.speck_radius = number("--speck-radius", value).map_err(|e| e.to_string())?;
            }
            "--grow" => o.grow = number("--grow", value).map_err(|e| e.to_string())?,
            "--mask" => {
                let (name, spec) = text.split_once('=').unwrap_or((text, text));
                let rect = Rect::parse(spec).map_err(|e| e.to_string())?;
                parsed.masks.push(NamedRect {
                    name: name.into(),
                    rect,
                });
            }
            "--masks" => parsed.masks.extend(read_masks(&cwd.join(text))?),
            "--region" => {
                let (name, spec) = text.split_once('=').unwrap_or((text, text));
                let rect = Rect::parse(spec).map_err(|e| e.to_string())?;
                o.regions.push((name.into(), rect));
            }
            "--heat" => parsed.heat = value.map(|v| cwd.join(v)),
            "--masked-out" => parsed.masked_out = value.map(|v| cwd.join(v)),
            _ => return Err(format!("unknown option {flag:?}; see --help")),
        }
    }
    parsed.options.rects = parsed.masks.iter().map(|m| m.rect).collect();
    Ok(parsed)
}

/// The report lines of one cell-rule score.
fn cells_lines(args: &CellsArgs, report: &CellsReport) -> Vec<String> {
    let o = &args.options;
    let failing: u32 = report.regions.iter().map(|r| r.failing).sum();
    let verdict = if report.pass { "PASS" } else { "FAIL" };
    let mut lines = vec![
        format!(
            "{verdict} frame-compare cells: {} regions, {failing} failing cell(s) (bound {}, cell {} px, min unmasked {})",
            report.regions.len(),
            o.bound,
            o.cell,
            o.min_unmasked
        ),
        format!(
            "# frame-compare cells: {} vs {}",
            args.port.display(),
            args.original.display()
        ),
        String::new(),
        format!(
            "size: {}x{}, {} cells ({} per row); masked {} px ({} rectangles, specks {})",
            report.width,
            report.height,
            report.cells.len(),
            report.columns,
            report.masked,
            args.masks.len(),
            o.specks.map_or_else(|| "off".into(), |s| s.to_string())
        ),
        String::new(),
        "## Regions".into(),
        String::new(),
        "| Region | Cells | Compared | Failing | Verdict |".into(),
        "| --- | --- | --- | --- | --- |".into(),
    ];
    for r in &report.regions {
        let v = if r.compared == 0 {
            "FAIL (nothing compared)"
        } else if r.failing == 0 {
            "PASS"
        } else {
            "FAIL"
        };
        lines.push(format!(
            "| {} | {} | {} | {} | {v} |",
            r.name,
            r.members.len(),
            r.compared,
            r.failing
        ));
    }
    lines.extend(failing_cell_lines(report));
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
    lines
}

/// The table of failing cells (empty when none fails).
fn failing_cell_lines(report: &CellsReport) -> Vec<String> {
    let in_region = |index: u32| {
        let at = usize::try_from(index).unwrap_or(usize::MAX);
        report.regions.iter().any(|r| r.members.contains(&at))
    };
    let fails: Vec<_> = report
        .cells
        .iter()
        .filter(|c| c.compared && !c.pass && in_region(c.index))
        .collect();
    if fails.is_empty() {
        return Vec::new();
    }
    let mut lines = vec![
        String::new(),
        "## Failing cells (delta = port - original over the unmasked pixels)".into(),
        String::new(),
        "| Cell | Regions | x | y | w | h | Unmasked | dR | dG | dB | dLuma |".into(),
        "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |".into(),
    ];
    for c in fails {
        let at = usize::try_from(c.index).unwrap_or(usize::MAX);
        let names: Vec<&str> = report
            .regions
            .iter()
            .filter(|r| r.members.contains(&at))
            .map(|r| r.name.as_str())
            .collect();
        let d = c.delta();
        lines.push(format!(
            "| {} | {} | {} | {} | {} | {} | {} | {:+.1} | {:+.1} | {:+.1} | {:+.1} |",
            c.index,
            names.join(","),
            c.rect.x,
            c.rect.y,
            c.rect.w,
            c.rect.h,
            c.unmasked,
            d[0],
            d[1],
            d[2],
            d[3]
        ));
    }
    lines
}

/// Runs `cells`; returns the report lines and whether it passed.
fn run_cells(args: &[String], cwd: &Path) -> Result<(Vec<String>, bool), String> {
    let parsed = parse_cells(args, cwd)?;
    let port = read_frame(&parsed.port)?;
    let original = read_frame(&parsed.original)?;
    let report = compare_cells(&port, &original, &parsed.options).map_err(|e| e.to_string())?;
    let mut lines = cells_lines(&parsed, &report);
    if let Some(path) = &parsed.heat {
        let overlay = cell_overlay(&original, &report);
        write_frame(path, &side_by_side(&[&port, &original, &overlay]))?;
        lines.push(format!("\nwrote heat: {}", path.display()));
    }
    if let Some(dir) = &parsed.masked_out {
        fs::create_dir_all(dir).map_err(|e| format!("{}: {e}", dir.display()))?;
        for (name, frame) in [("port", &port), ("original", &original)] {
            let path = dir.join(format!("{name}.masked.png"));
            write_frame(&path, &mask_overlay(frame, &report))?;
            lines.push(format!("wrote masked {name}: {}", path.display()));
        }
    }
    Ok((lines, report.pass))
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

/// Reads a PNG or JPEG frame (`look`).
fn read_any_frame(path: &Path) -> Result<Frame, String> {
    let bytes = fs::read(path).map_err(|e| format!("{}: {e}", path.display()))?;
    decode_image(&bytes).map_err(|e| format!("{}: {e}", path.display()))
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

/// The value after a flag (`sheet`).
fn value<'a>(rest: &mut std::slice::Iter<'a, String>, name: &str) -> Result<&'a String, String> {
    rest.next().ok_or_else(|| format!("{name} needs a value"))
}

/// A positive integer flag value (`sheet`).
fn count(text: &str, name: &str) -> Result<u32, String> {
    text.parse::<u32>()
        .ok()
        .filter(|n| *n > 0)
        .ok_or_else(|| format!("{name} must be a positive integer, not {text}"))
}

/// `sheet`: one picture of labelled frames or original/port pairs (T-532).
fn run_sheet(args: &[String], cwd: &Path) -> Result<Vec<String>, String> {
    let mut options = SheetOptions::default();
    let mut out: Option<PathBuf> = None;
    let mut tiles = Vec::new();
    let mut missing = 0usize;
    let mut rest = args.iter();
    while let Some(arg) = rest.next() {
        match arg.as_str() {
            "--out" => out = Some(cwd.join(value(&mut rest, "--out")?)),
            "--columns" => options.columns = count(value(&mut rest, "--columns")?, "--columns")?,
            "--width" => options.tile_width = count(value(&mut rest, "--width")?, "--width")?,
            "--scale" => options.scale = count(value(&mut rest, "--scale")?, "--scale")?,
            "--title" => options.title.clone_from(value(&mut rest, "--title")?),
            "--tags" => {
                let text = value(&mut rest, "--tags")?;
                let (left, right) = text
                    .split_once(',')
                    .ok_or_else(|| format!("--tags is left,right, not {text}"))?;
                options.pair_tags = (left.into(), right.into());
            }
            tile => {
                let (label, files) = tile
                    .split_once('=')
                    .ok_or_else(|| format!("a tile is label=frame.png[,frame.png], not {tile}"))?;
                let mut read = |file: &str| {
                    let path = cwd.join(file);
                    if path.is_file() {
                        read_any_frame(&path).map(Some)
                    } else {
                        missing += 1;
                        Ok(None)
                    }
                };
                let tile = match files.split_once(',') {
                    Some((left, right)) => Tile {
                        label: label.into(),
                        left: read(left)?,
                        right: Some(read(right)?),
                    },
                    None => Tile {
                        label: label.into(),
                        left: read(files)?,
                        right: None,
                    },
                };
                tiles.push(tile);
            }
        }
    }
    let out = out.ok_or("sheet needs --out <sheet.png>")?;
    if tiles.is_empty() {
        return Err("sheet needs at least one label=frame.png".into());
    }
    let sheet = contact_sheet(&tiles, &options);
    let bytes = encode_png(&sheet).map_err(|e| e.to_string())?;
    if let Some(dir) = out.parent() {
        fs::create_dir_all(dir).map_err(|e| format!("{}: {e}", dir.display()))?;
    }
    fs::write(&out, bytes).map_err(|e| format!("{}: {e}", out.display()))?;
    Ok(vec![
        format!(
            "PASS frame-compare: sheet of {} tiles ({missing} frames missing), {}x{}",
            tiles.len(),
            sheet.width,
            sheet.height
        ),
        format!("# frame-compare sheet: {}", out.display()),
    ])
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

/// Runs `look`; returns the report lines.
fn run_look(args: &[String], cwd: &Path) -> Result<Vec<String>, String> {
    let Some((path, rects)) = args.split_first() else {
        return Err("look needs <frame> and at least one [name=]x,y,w,h".into());
    };
    if rects.is_empty() {
        return Err("look needs at least one [name=]x,y,w,h".into());
    }
    let path = cwd.join(path);
    let frame = read_any_frame(&path)?;
    let mut lines = vec![
        format!("PASS frame-compare: {} rectangles measured", rects.len()),
        format!("# frame-compare look: {}", path.display()),
        String::new(),
        "| Rectangle | p1 | p5 | p50 | p95 | p99 | Mean | Saturation | Local contrast | Below 32 |"
            .into(),
        "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |".into(),
    ];
    for text in rects {
        let (name, rect_text) = text
            .split_once('=')
            .unwrap_or((text.as_str(), text.as_str()));
        let rect = Rect::parse(rect_text).map_err(|e| e.to_string())?;
        let s = look(&frame, rect).map_err(|e| e.to_string())?;
        let [p1, p5, p50, p95, p99] = s.percentiles;
        lines.push(format!(
            "| {name} | {p1} | {p5} | {p50} | {p95} | {p99} | {:.1} | {:.3} | {:.2} | {:.3} |",
            s.mean, s.saturation, s.local_contrast, s.dark_share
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
        Some((command, rest)) if command == "cells" => run_cells(rest, &cwd),
        Some((command, rest)) if command == "region" => run_region(rest, &cwd).map(|l| (l, true)),
        Some((command, rest)) if command == "look" => run_look(rest, &cwd).map(|l| (l, true)),
        Some((command, rest)) if command == "sheet" => run_sheet(rest, &cwd).map(|l| (l, true)),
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
