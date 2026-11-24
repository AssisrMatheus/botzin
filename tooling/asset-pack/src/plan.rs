//! From walks to an asset list: one entry per file, with every place that names it.
//!
//! The list also holds the files that files name: a terrain's material textures, a material list's textures, and
//! the `.dsq` files a `TSShapeConstructor` loads for a shape.

use std::collections::BTreeMap;
use std::fs;
use std::path::Path;

use crate::error::PackError;
use crate::paths::{Kind, asset_relative, expand, join_virtual, locate, normalize, os_path};
use crate::refs::{FileRef, Scripts};

/// Where an asset is named.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Citation {
    /// `script` for scripts and missions, `ter` and `dml` for the files that name textures.
    pub scheme: &'static str,
    /// The file, relative to its root (scripts root, or `work/assets` for `ter` and `dml`).
    pub file: String,
    /// 1-based line (`script`, `dml`) or material index (`ter`).
    pub line: usize,
    /// The text at the place.
    pub token: String,
}

impl Citation {
    /// `script:<file>:<line> "<token>"`, the form `docs/research` uses.
    #[must_use]
    pub fn render(&self) -> String {
        format!(
            "{}:{}:{} \"{}\"",
            self.scheme, self.file, self.line, self.token
        )
    }
}

/// One file the MVP needs.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Asset {
    /// What the file is.
    pub kind: Kind,
    /// The install-root path it was named by (`base/data/...`).
    pub install_path: String,
    /// The real path under `work/assets` (case as on disk), `None` when the install has no such file.
    pub source: Option<String>,
    /// Every place that names it; the first is the primary citation.
    pub cites: Vec<Citation>,
    /// The roots that need it (`world_1`, `Bot01Shape`, `SingleCannon`).
    pub roots: Vec<String>,
    /// The datablocks the first reference came through, root first.
    pub via: Vec<String>,
    /// The animation name a `TSShapeConstructor` gives a `.dsq`.
    pub sequence_name: Option<String>,
    /// For a `.dsq`: the install-root path of the shape it animates.
    pub part_of: Option<String>,
}

/// The asset list.
#[derive(Debug, Default)]
pub struct Plan {
    /// Assets sorted by kind then path.
    pub assets: Vec<Asset>,
}

/// A file named somewhere, before it is merged into the list.
struct Named {
    /// What the file is.
    kind: Kind,
    /// The install-root path it was named by.
    install_path: String,
    /// Where it was named.
    cite: Citation,
    /// The root that needs it.
    root: String,
    /// The datablocks it was reached through.
    via: Vec<String>,
    /// The animation name a constructor gives a `.dsq`.
    sequence_name: Option<String>,
    /// For a `.dsq`: the shape it animates.
    part_of: Option<String>,
}

impl Named {
    /// A script reference.
    fn script(found: &FileRef, root: &str) -> Self {
        Self {
            kind: found.kind,
            install_path: found.install_path.clone(),
            cite: Citation {
                scheme: "script",
                file: found.file.clone(),
                line: found.line,
                token: found.raw.clone(),
            },
            root: root.to_owned(),
            via: found.via.clone(),
            sequence_name: None,
            part_of: None,
        }
    }
}

/// Builds the asset list from the walks of every root (`(root name, files named)`).
///
/// # Errors
///
/// If an asset directory cannot be listed, or a terrain or material list cannot be read.
pub fn build(
    scripts: &Scripts,
    assets: &Path,
    walks: &[(String, Vec<FileRef>)],
) -> Result<Plan, PackError> {
    let mut named: Vec<Named> = walks
        .iter()
        .flat_map(|(root, files)| files.iter().map(move |found| Named::script(found, root)))
        .collect();
    let mut index = 0;
    // Files that name files are expanded in place, so a texture named by a terrain is expanded like any other.
    while let Some(entry) = named.get(index) {
        let extra = derived(scripts, assets, entry)?;
        named.extend(extra);
        index += 1;
    }
    let mut merged: BTreeMap<(Kind, String), Asset> = BTreeMap::new();
    for entry in named {
        let source = match asset_relative(&entry.install_path) {
            Some(relative) => locate(assets, relative)?,
            None => None,
        };
        let key = (
            entry.kind,
            source
                .as_deref()
                .unwrap_or(&entry.install_path)
                .to_ascii_lowercase(),
        );
        let asset = merged.entry(key).or_insert_with(|| Asset {
            kind: entry.kind,
            install_path: entry.install_path.clone(),
            source,
            cites: Vec::new(),
            roots: Vec::new(),
            via: entry.via.clone(),
            sequence_name: entry.sequence_name.clone(),
            part_of: entry.part_of.clone(),
        });
        if !asset.cites.contains(&entry.cite) {
            asset.cites.push(entry.cite);
        }
        if !asset.roots.contains(&entry.root) {
            asset.roots.push(entry.root);
        }
    }
    Ok(Plan {
        assets: merged.into_values().collect(),
    })
}

/// The files one named file leads to.
fn derived(scripts: &Scripts, assets: &Path, entry: &Named) -> Result<Vec<Named>, PackError> {
    let Some(relative) = asset_relative(&entry.install_path) else {
        return Ok(Vec::new());
    };
    match entry.kind {
        Kind::Terrain => terrain_textures(assets, relative, entry),
        Kind::List if relative.to_ascii_lowercase().ends_with(".dml") => {
            list_textures(assets, relative, entry)
        }
        Kind::Shape
            if entry.cite.file == "base/client/gamelobby.cs"
                && entry.cite.token.contains("GameLobbyObjView.setObject(") =>
        {
            // clientCmdSetBotType loads the preview DSQ and selects its root sequence (gamelobby.cs:123-124).
            let directory = relative
                .strip_prefix("data/shapes/")
                .and_then(|path| path.rsplit_once('/'))
                .map(|(dir, _)| format!("{dir}/"));
            let animation = directory
                .and_then(|dir| scripts.lobby_file(&entry.root, &dir, "GameLobbyObjView.loadDSQ("))
                .map(|file| Named {
                    sequence_name: Some("root".to_owned()),
                    part_of: Some(entry.install_path.clone()),
                    ..Named::script(&file, &entry.root)
                });
            Ok(animation.into_iter().collect())
        }
        Kind::Shape => Ok(constructor_sequences(scripts, entry)),
        _ => Ok(Vec::new()),
    }
}

/// The material textures a `.ter` file names (`base/data/terrains/stone`).
fn terrain_textures(assets: &Path, relative: &str, entry: &Named) -> Result<Vec<Named>, PackError> {
    let Some(real) = locate(assets, relative)? else {
        return Ok(Vec::new());
    };
    let path = os_path(assets, &real);
    let bytes = fs::read(&path).map_err(|e| PackError::io(&path, e))?;
    let terrain = botzin_terrain::parse(&bytes).map_err(|e| PackError::Parse {
        path: real.clone(),
        line: 0,
        what: e.to_string(),
    })?;
    Ok(terrain
        .material_names
        .iter()
        .enumerate()
        .map(|(number, name)| Named {
            kind: Kind::Image,
            install_path: normalize(name),
            cite: Citation {
                scheme: "ter",
                file: real.clone(),
                line: number,
                token: name.clone(),
            },
            root: entry.root.clone(),
            via: entry.via.clone(),
            sequence_name: None,
            part_of: None,
        })
        .collect())
}

/// The textures a `.dml` material list names, one per line, next to the list.
fn list_textures(assets: &Path, relative: &str, entry: &Named) -> Result<Vec<Named>, PackError> {
    let Some(real) = locate(assets, relative)? else {
        return Ok(Vec::new());
    };
    let path = os_path(assets, &real);
    let text = fs::read_to_string(&path).map_err(|e| PackError::io(&path, e))?;
    let directory = real.rsplit_once('/').map_or("", |(directory, _)| directory);
    Ok(text
        .lines()
        .enumerate()
        .filter(|(_, line)| !line.trim().is_empty())
        .map(|(number, line)| Named {
            kind: Kind::Image,
            install_path: normalize(&join_virtual(&["base", directory, line.trim()])),
            cite: Citation {
                scheme: "dml",
                file: real.clone(),
                line: number + 1,
                token: line.trim().to_owned(),
            },
            root: entry.root.clone(),
            via: entry.via.clone(),
            sequence_name: None,
            part_of: None,
        })
        .collect())
}

/// The `.dsq` files a `TSShapeConstructor` loads for the shape `entry`: `sequenceN = "./x.dsq name"`.
fn constructor_sequences(scripts: &Scripts, entry: &Named) -> Vec<Named> {
    let mut out = Vec::new();
    for block in scripts.constructors() {
        let base = block
            .props
            .iter()
            .find(|prop| prop.key.eq_ignore_ascii_case("baseShape"));
        let Some(base) = base else { continue };
        if !expand(&base.value, &block.file).eq_ignore_ascii_case(&entry.install_path) {
            continue;
        }
        for prop in &block.props {
            let lower = prop.key.to_ascii_lowercase();
            if !lower.starts_with("sequence") {
                continue;
            }
            let Some((path, name)) = prop.value.split_once(' ') else {
                continue;
            };
            let mut via = entry.via.clone();
            via.push(block.name.clone());
            out.push(Named {
                kind: Kind::Animation,
                install_path: expand(path, &block.file),
                cite: Citation {
                    scheme: "script",
                    file: block.file.clone(),
                    line: prop.line,
                    token: prop.value.clone(),
                },
                root: entry.root.clone(),
                via,
                sequence_name: Some(name.trim().to_owned()),
                part_of: Some(entry.install_path.clone()),
            });
        }
    }
    out
}
