//! Native reference output for the TypeScript reader test (`src/snapshot.test.ts`).
//!
//! `cargo run --example encode -- <content.json> <snapshot.json> <out.bin> [--skip-tail]` writes the snapshot
//! bytes the native writer produces. The shell reads the same bytes with its reader, which proves the TypeScript
//! reader decodes what native Rust writes.

use std::{env, error::Error, fs};

use botzin_snapshot::{ContentIndex, TailMode, write};

/// Encodes the snapshot named on the command line.
fn main() -> Result<(), Box<dyn Error>> {
    let args: Vec<String> = env::args().skip(1).collect();
    let [content, snapshot, out, rest @ ..] = args.as_slice() else {
        return Err("usage: encode <content.json> <snapshot.json> <out.bin> [--skip-tail]".into());
    };
    let index = ContentIndex::from_content_json(&fs::read_to_string(content)?)?;
    let mode = if rest.iter().any(|arg| arg == "--skip-tail") {
        TailMode::Skip
    } else {
        TailMode::Include
    };
    fs::write(
        out,
        write(&serde_json::from_slice(&fs::read(snapshot)?)?, &index, mode)?,
    )?;
    Ok(())
}
