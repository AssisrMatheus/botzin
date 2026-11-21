//! The reference graph: from a root (a mission or a datablock), every file and datablock it names.
//!
//! A datablock names a file in a `key = "~/data/..."` property, and names another datablock in a `key = Name;`
//! property (`Projectile = SingleCannonProjectile;`). The engine also runs script functions in the namespaces of
//! a datablock, its parents and its `className` (`SingleCannon::equipPlayer`, `Armor::onDisabled`), and those
//! bodies name datablocks and files too, so they are scanned the same way. Every reference keeps the file and line
//! it was read from.

use std::collections::{BTreeMap, BTreeSet, HashMap, VecDeque};
use std::fs;
use std::path::Path;

use crate::error::PackError;
use crate::paths::{Kind, expand, is_file_reference};
use crate::script::{Block, Function, Keyword, Parsed, Prop, parse};

/// Property keys whose value is a label, not a reference (`damageType = "SingleCannonProjectile"`).
const LABEL_KEYS: [&str; 6] = [
    "classname",
    "category",
    "damagetype",
    "cmdcategory",
    "pickupname",
    "itemtype",
];

/// Everything parsed from the decompiled scripts and missions.
#[derive(Debug, Default)]
pub struct Scripts {
    /// Every block of every file, in the order read.
    blocks: Vec<Block>,
    /// Datablock name (lower case) to its index in `blocks`; the first definition wins.
    datablocks: HashMap<String, usize>,
    /// Every function.
    functions: Vec<Function>,
    /// Function namespace (lower case) to indices in `functions`.
    namespaces: HashMap<String, Vec<usize>>,
    /// Free functions without a namespace (lower case) to indices in `functions`.
    free_functions: HashMap<String, Vec<usize>>,
}

/// A file named by the scripts, with where it was named.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct FileRef {
    /// The path as written (`~/data/shapes/x.dts`).
    pub raw: String,
    /// The install-root path it expands to (`base/data/shapes/x.dts`).
    pub install_path: String,
    /// What the extension says it is.
    pub kind: Kind,
    /// Script or mission, relative to the scripts root.
    pub file: String,
    /// 1-based line.
    pub line: usize,
    /// The datablocks the reference was reached through, root first.
    pub via: Vec<String>,
}

/// What a walk from one root found.
#[derive(Debug, Default)]
pub struct Walk {
    /// Files named, in discovery order, repeats included.
    pub files: Vec<FileRef>,
    /// Datablock names visited, in discovery order.
    pub datablocks: Vec<String>,
}

impl Scripts {
    /// Reads every `.cs` and `.mis` under `root` (the decompiled scripts), recursively.
    ///
    /// # Errors
    ///
    /// If a directory or file cannot be read.
    pub fn load(root: &Path) -> Result<Self, PackError> {
        let mut files = Vec::new();
        collect(root, root, &mut files)?;
        files.sort();
        let mut texts = Vec::new();
        for relative in files {
            let path = root.join(&relative);
            let text = fs::read_to_string(&path).map_err(|e| PackError::io(&path, e))?;
            texts.push((relative, text));
        }
        Ok(Self::from_texts(
            texts.iter().map(|(f, t)| (f.as_str(), t.as_str())),
        ))
    }

    /// Builds the index from `(path, text)` pairs; paths are relative to the scripts root.
    pub fn from_texts<'a>(texts: impl IntoIterator<Item = (&'a str, &'a str)>) -> Self {
        let mut scripts = Self::default();
        for (file, text) in texts {
            let Parsed { blocks, functions } = parse(file, text);
            for block in blocks {
                // `new AudioProfile(Name)` (the client's profiles) is looked up by name like a datablock.
                let named_profile = block.keyword == Keyword::New
                    && block.class.eq_ignore_ascii_case("AudioProfile");
                if (block.keyword == Keyword::Datablock || named_profile) && !block.name.is_empty()
                {
                    let _ = scripts
                        .datablocks
                        .entry(block.name.to_ascii_lowercase())
                        .or_insert(scripts.blocks.len());
                }
                scripts.blocks.push(block);
            }
            for function in functions {
                if let Some((namespace, _)) = function.name.split_once("::") {
                    scripts
                        .namespaces
                        .entry(namespace.to_ascii_lowercase())
                        .or_default()
                        .push(scripts.functions.len());
                } else if !function.name.is_empty() {
                    scripts
                        .free_functions
                        .entry(function.name.to_ascii_lowercase())
                        .or_default()
                        .push(scripts.functions.len());
                }
                scripts.functions.push(function);
            }
        }
        scripts
    }

    /// The first definition of a datablock, by name.
    #[must_use]
    pub fn datablock(&self, name: &str) -> Option<&Block> {
        self.datablocks
            .get(&name.to_ascii_lowercase())
            .and_then(|&index| self.blocks.get(index))
    }

    /// Every block defined in `file`.
    pub fn blocks_in<'a>(&'a self, file: &'a str) -> impl Iterator<Item = &'a Block> {
        self.blocks.iter().filter(move |block| block.file == file)
    }

    /// Every `TSShapeConstructor` datablock: the sequences a shape loads from `.dsq` files.
    pub fn constructors(&self) -> impl Iterator<Item = &Block> {
        self.blocks
            .iter()
            .filter(|block| block.class.eq_ignore_ascii_case("TSShapeConstructor"))
    }

    /// Registered weapon, engineering and bot roots in shop order. Bots carry their preview shape directory.
    #[must_use]
    pub fn registered_items(&self) -> Vec<(String, Option<String>)> {
        let mut out = Vec::new();
        let mut seen = BTreeSet::new();
        for function in self
            .free_functions
            .get("scanitems")
            .into_iter()
            .flatten()
            .filter_map(|&i| self.functions.get(i))
        {
            if !function.file.eq_ignore_ascii_case("base/main.cs") {
                continue;
            }
            for (_, text) in &function.body {
                let Some(call) = text.trim().strip_prefix("registerItem(") else {
                    continue;
                };
                let args = split_call_args(call.trim_end_matches(';').trim_end_matches(')'));
                let [_, kind, class, ..] = args.as_slice() else {
                    continue;
                };
                let directory = match kind.as_str() {
                    "$ItemType::Bot" => args.get(17).cloned(),
                    "$ItemType::Weapon" | "$ItemType::Engineering" => None,
                    _ => continue,
                };
                if !class.is_empty() && seen.insert(class.to_ascii_lowercase()) {
                    out.push((class.clone(), directory));
                }
            }
        }
        // T-486: honor the same port extensions as content-import when their PlayerData exists.
        for line in include_str!("../../content-import/data/extra-bots.cs").lines() {
            let Some(call) = line.trim().strip_prefix("registerItem(") else {
                continue;
            };
            let args = split_call_args(call.trim_end_matches(';').trim_end_matches(')'));
            if let (Some(class), Some(directory)) = (args.get(2), args.get(17))
                && self.datablock(class).is_some()
                && seen.insert(class.to_ascii_lowercase())
            {
                out.push((class.clone(), Some(directory.clone())));
            }
        }
        out
    }

    /// Resolve the lobby's dynamic preview DTS path against the selected item's registered shape directory.
    /// script:base/client/gamelobby.cs:121-124 (`clientCmdSetBotType`).
    pub(crate) fn lobby_file(&self, root: &str, directory: &str, method: &str) -> Option<FileRef> {
        let function = self
            .free_functions
            .get("clientcmdsetbottype")?
            .iter()
            .filter_map(|&i| self.functions.get(i))
            .find(|f| f.file == "base/client/gamelobby.cs")?;
        let (line, raw) = function
            .body
            .iter()
            .find(|(_, text)| text.contains(method))?;
        let leaf = raw.split_once("%botDir @ \"")?.1.split('"').next()?;
        Some(FileRef {
            raw: raw.trim().to_owned(),
            install_path: format!("base/data/shapes/{directory}{leaf}"),
            kind: Kind::of(leaf)?,
            file: function.file.clone(),
            line: *line,
            via: vec![root.to_owned()],
        })
    }

    /// A bot property after inheritance, with the script that defined it.
    pub(crate) fn bot_property(&self, root: &str, key: &str) -> Option<(&Block, &Prop)> {
        self.effective_props(self.datablock(root)?)
            .into_iter()
            .find(|(_, prop)| prop.key.eq_ignore_ascii_case(key))
    }

    /// Resolve the profile names composed by `Player::playGrAnimation` (`script:base/server/player.cs:1401-1413`).
    pub(crate) fn gesture_sounds(&self, root: &str) -> Result<Vec<FileRef>, PackError> {
        let prefix = if self
            .bot_property(root, "generation")
            .is_some_and(|(_, prop)| prop.value == "2")
        {
            "PlayerGRV2"
        } else {
            "PlayerGR"
        };
        let mut sounds = Vec::new();
        for profile in self.blocks.iter().filter(|block| {
            block.class.eq_ignore_ascii_case("AudioProfile")
                && block.name.strip_prefix(prefix).is_some_and(|suffix| {
                    suffix.len() == 2 && suffix.bytes().all(|ch| ch.is_ascii_digit())
                })
        }) {
            sounds.extend(self.walk_datablock(&profile.name)?.files);
        }
        Ok(sounds)
    }

    /// The properties a datablock ends up with: its parents' first, each overridden by the child's own value for
    /// the same key.
    fn effective_props<'a>(&'a self, block: &'a Block) -> Vec<(&'a Block, &'a Prop)> {
        let mut chain = vec![block];
        let mut seen = BTreeSet::from([block.name.to_ascii_lowercase()]);
        let mut current = block;
        while let Some(parent) = current
            .parent
            .as_deref()
            .and_then(|name| self.datablock(name))
        {
            if !seen.insert(parent.name.to_ascii_lowercase()) {
                break;
            }
            chain.push(parent);
            current = parent;
        }
        let mut by_key: BTreeMap<String, (&Block, &Prop)> = BTreeMap::new();
        for ancestor in chain.iter().rev() {
            for prop in &ancestor.props {
                let _ = by_key.insert(prop.key.to_ascii_lowercase(), (*ancestor, prop));
            }
        }
        let mut props: Vec<_> = by_key.into_values().collect();
        props.sort_by_key(|(block, prop)| (block.file.clone(), prop.line));
        props
    }

    /// The function namespaces the engine runs for a datablock: its name, its parents', its `className` and its
    /// class.
    fn namespaces_of(&self, block: &Block) -> BTreeSet<String> {
        let mut names = BTreeSet::new();
        let mut current = Some(block);
        while let Some(found) = current {
            let _ = names.insert(found.name.to_ascii_lowercase());
            let _ = names.insert(found.class.to_ascii_lowercase());
            for prop in &found.props {
                if prop.key.eq_ignore_ascii_case("className") {
                    let _ = names.insert(prop.value.to_ascii_lowercase());
                }
            }
            current = found
                .parent
                .as_deref()
                .and_then(|parent| self.datablock(parent))
                .filter(|parent| !names.contains(&parent.name.to_ascii_lowercase()));
        }
        names
    }

    /// Walks from the datablock `root`, following datablock names and collecting every file named.
    ///
    /// # Errors
    ///
    /// [`PackError::MissingRoot`] if `root` is not defined.
    pub fn walk_datablock(&self, root: &str) -> Result<Walk, PackError> {
        let block = self
            .datablock(root)
            .ok_or_else(|| PackError::MissingRoot(root.to_owned()))?;
        let mut walk = Walk::default();
        let mut queue = VecDeque::from([(block, vec![block.name.clone()])]);
        let mut visited = BTreeSet::from([block.name.to_ascii_lowercase()]);
        self.drain(&mut queue, &mut visited, &mut walk);
        Ok(walk)
    }

    /// Walks a mission file: every property of every object, then the datablocks they name.
    ///
    /// # Errors
    ///
    /// [`PackError::Parse`] if the file holds no object.
    pub fn walk_file(&self, file: &str, root_name: &str) -> Result<Walk, PackError> {
        let mut walk = Walk::default();
        let mut queue = VecDeque::new();
        let mut visited = BTreeSet::new();
        let via = vec![root_name.to_owned()];
        let mut any = false;
        for block in self.blocks_in(file) {
            any = true;
            for prop in &block.props {
                if !is_label(&prop.key) {
                    self.take(
                        &prop.value,
                        file,
                        prop.line,
                        &via,
                        &mut walk,
                        &mut queue,
                        &mut visited,
                    );
                }
            }
        }
        if !any {
            return Err(PackError::Parse {
                path: file.to_owned(),
                line: 0,
                what: "no objects found".to_owned(),
            });
        }
        self.drain(&mut queue, &mut visited, &mut walk);
        Ok(walk)
    }

    /// Visits queued datablocks until none are left: their properties, the functions of their namespaces, and
    /// helper free functions called from each datablock's own namespace (such as `spawnTeleportEffect`).
    fn drain<'s>(
        &'s self,
        queue: &mut VecDeque<(&'s Block, Vec<String>)>,
        visited: &mut BTreeSet<String>,
        walk: &mut Walk,
    ) {
        let mut visited_free: BTreeSet<String> = BTreeSet::new();
        while let Some((block, via)) = queue.pop_front() {
            walk.datablocks.push(block.name.clone());
            let mut named: Vec<(String, String, usize)> = Vec::new();
            for (owner, prop) in self.effective_props(block) {
                if !is_label(&prop.key) {
                    named.push((prop.value.clone(), owner.file.clone(), prop.line));
                }
            }
            let own_namespace = block.name.to_ascii_lowercase();
            let mut free_queue: VecDeque<String> = VecDeque::new();
            for namespace in self.namespaces_of(block) {
                let follow_helpers = namespace == own_namespace;
                for &index in self.namespaces.get(&namespace).into_iter().flatten() {
                    if let Some(function) = self.functions.get(index) {
                        for (line, text) in &function.body {
                            for token in tokens(text) {
                                named.push((token, function.file.clone(), *line));
                            }
                            if follow_helpers {
                                for callee in called_functions(text) {
                                    let key = callee.to_ascii_lowercase();
                                    if self.free_functions.contains_key(&key)
                                        && visited_free.insert(key.clone())
                                    {
                                        free_queue.push_back(key);
                                    }
                                }
                            }
                        }
                    }
                }
            }
            while let Some(helper) = free_queue.pop_front() {
                for &index in self.free_functions.get(&helper).into_iter().flatten() {
                    if let Some(function) = self.functions.get(index) {
                        for (line, text) in &function.body {
                            for token in tokens(text) {
                                named.push((token, function.file.clone(), *line));
                            }
                            for callee in called_functions(text) {
                                let key = callee.to_ascii_lowercase();
                                if self.free_functions.contains_key(&key)
                                    && visited_free.insert(key.clone())
                                {
                                    free_queue.push_back(key);
                                }
                            }
                        }
                    }
                }
            }
            for (value, file, line) in named {
                self.take(&value, &file, line, &via, walk, queue, visited);
            }
        }
    }

    /// Records what one value names: a file, or a datablock to visit.
    #[expect(
        clippy::too_many_arguments,
        reason = "one walk step; the state is the walk itself"
    )]
    fn take<'s>(
        &'s self,
        value: &str,
        file: &str,
        line: usize,
        via: &[String],
        walk: &mut Walk,
        queue: &mut VecDeque<(&'s Block, Vec<String>)>,
        visited: &mut BTreeSet<String>,
    ) {
        if is_file_reference(value) {
            if let Some(kind) = Kind::of(value) {
                walk.files.push(FileRef {
                    raw: value.to_owned(),
                    install_path: expand(value, file),
                    kind,
                    file: file.to_owned(),
                    line,
                    via: via.to_vec(),
                });
            }
        } else if let Some(block) = self.datablock(value)
            && visited.insert(block.name.to_ascii_lowercase())
        {
            let mut chain = via.to_vec();
            chain.push(block.name.clone());
            queue.push_back((block, chain));
        }
    }
}

/// Whether a property key holds a label, not a reference.
fn is_label(key: &str) -> bool {
    LABEL_KEYS.contains(&base_key(key).to_ascii_lowercase().as_str())
}

/// The key without its index: `emitter["0"]` is `emitter`.
fn base_key(key: &str) -> &str {
    key.split('[').next().unwrap_or(key)
}

/// The words of a script line that can name something: string literals (paths), and identifiers outside strings
/// that are not variables, members, namespaces or calls.
fn tokens(line: &str) -> Vec<String> {
    let mut out = Vec::new();
    let chars: Vec<char> = line.chars().collect();
    let mut at = 0;
    while let Some(&c) = chars.get(at) {
        if c == '"' {
            let start = at + 1;
            at = start;
            while chars.get(at).is_some_and(|&d| d != '"') {
                at += if chars.get(at) == Some(&'\\') { 2 } else { 1 };
            }
            out.push(
                chars
                    .iter()
                    .skip(start)
                    .take(at.saturating_sub(start))
                    .collect(),
            );
            at += 1;
        } else if c.is_ascii_alphabetic() || c == '_' {
            let start = at;
            while chars
                .get(at)
                .is_some_and(|d| d.is_ascii_alphanumeric() || *d == '_')
            {
                at += 1;
            }
            let before = start.checked_sub(1).and_then(|i| chars.get(i));
            let after = chars.get(at);
            let member_or_variable = matches!(before, Some('%' | '$' | '.' | ':'));
            let call_or_namespace = matches!(after, Some('(' | ':'));
            if !member_or_variable && !call_or_namespace {
                out.push(chars.iter().skip(start).take(at - start).collect());
            }
        } else {
            at += 1;
        }
    }
    out
}

/// Splits a call's argument text on commas outside quotes and unquotes each argument.
fn split_call_args(text: &str) -> Vec<String> {
    let mut args = Vec::new();
    let mut current = String::new();
    let mut in_quote = false;
    for c in text.chars() {
        match c {
            '"' => in_quote = !in_quote,
            ',' if !in_quote => args.push(std::mem::take(&mut current).trim().to_owned()),
            other => current.push(other),
        }
    }
    args.push(current.trim().to_owned());
    args
}

/// Free function calls on a script line (`foo(...)`, skipping variables, methods, namespaces and keywords).
fn called_functions(line: &str) -> Vec<String> {
    let mut out = Vec::new();
    let chars: Vec<char> = line.chars().collect();
    let mut at = 0;
    while let Some(&c) = chars.get(at) {
        if c == '"' {
            at += 1;
            while chars.get(at).is_some_and(|&d| d != '"') {
                at += if chars.get(at) == Some(&'\\') { 2 } else { 1 };
            }
            at += 1;
        } else if c.is_ascii_alphabetic() || c == '_' {
            let start = at;
            while chars
                .get(at)
                .is_some_and(|d| d.is_ascii_alphanumeric() || *d == '_')
            {
                at += 1;
            }
            let before = start.checked_sub(1).and_then(|i| chars.get(i));
            let after = chars.get(at);
            let free = !matches!(before, Some('%' | '$' | '.' | ':')) && after == Some(&'(');
            if free {
                let name: String = chars.iter().skip(start).take(at - start).collect();
                if !matches!(
                    name.to_ascii_lowercase().as_str(),
                    "if" | "for" | "while" | "switch" | "switch$" | "return" | "new"
                ) {
                    out.push(name);
                }
            }
        } else {
            at += 1;
        }
    }
    out
}

/// Collects `.cs` and `.mis` paths under `dir`, relative to `root`, with `/` separators.
fn collect(root: &Path, dir: &Path, out: &mut Vec<String>) -> Result<(), PackError> {
    for entry in fs::read_dir(dir).map_err(|e| PackError::io(dir, e))? {
        let path = entry.map_err(|e| PackError::io(dir, e))?.path();
        if path.is_dir() {
            collect(root, &path, out)?;
        } else if path
            .extension()
            .is_some_and(|e| e.eq_ignore_ascii_case("cs") || e.eq_ignore_ascii_case("mis"))
            && let Ok(relative) = path.strip_prefix(root)
        {
            out.push(
                relative
                    .components()
                    .map(|c| c.as_os_str().to_string_lossy().into_owned())
                    .collect::<Vec<_>>()
                    .join("/"),
            );
        }
    }
    Ok(())
}
