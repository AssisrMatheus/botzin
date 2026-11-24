//! A line parser for decompiled `TorqueScript` and mission files.
//!
//! Botzin's decompiler writes one statement per line: `datablock Class(Name : Parent) {`, `new Class(Name) {`,
//! `key = value;`, `};`, and `function Name(args) {` closed by `}` in column 0. That regularity is all this parser
//! relies on; it reads blocks and functions, not the full language.

/// Whether a block came from `datablock` or `new`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Keyword {
    /// `datablock Class(Name) { ... };`
    Datablock,
    /// `new Class(Name) { ... };` (mission objects, nested)
    New,
}

/// One `key = value;` line of a block.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Prop {
    /// The key as written, including an index (`emitter["0"]`).
    pub key: String,
    /// The value with one pair of surrounding quotes removed.
    pub value: String,
    /// 1-based line.
    pub line: usize,
}

/// A `datablock` or `new` block with its own properties (nested blocks are separate blocks).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Block {
    /// `datablock` or `new`.
    pub keyword: Keyword,
    /// Index of the enclosing object in the same file, for nested GUI coordinates.
    pub container: Option<usize>,
    /// The class (`PlayerData`, `TSStatic`).
    pub class: String,
    /// The name, empty for `new Sun() {`.
    pub name: String,
    /// The parent datablock after `:`, if any.
    pub parent: Option<String>,
    /// Source path, relative to the scripts root.
    pub file: String,
    /// 1-based line of the header.
    pub line: usize,
    /// Properties in file order.
    pub props: Vec<Prop>,
}

/// A `function Namespace::name(args)` with its body lines.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Function {
    /// The full name as written (`Armor::onDisabled`).
    pub name: String,
    /// Source path, relative to the scripts root.
    pub file: String,
    /// Body lines with their 1-based numbers.
    pub body: Vec<(usize, String)>,
}

/// Everything one file holds.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Parsed {
    /// Blocks in file order.
    pub blocks: Vec<Block>,
    /// Functions in file order.
    pub functions: Vec<Function>,
}

/// Parses the header of `datablock Class(Name : Parent) {` or `new Class(Name) {` after its keyword.
fn parse_header(rest: &str) -> Option<(String, String, Option<String>)> {
    let open = rest.find('(')?;
    let close = rest.rfind(')')?;
    let class = rest.get(..open)?.trim().to_owned();
    let inner = rest.get(open + 1..close)?;
    let (name, parent) = match inner.split_once(':') {
        Some((name, parent)) => (name.trim(), Some(parent.trim().to_owned())),
        None => (inner.trim(), None),
    };
    (!class.is_empty()).then(|| (class, name.to_owned(), parent))
}

/// Parses `key = value;`, returning the key and the unquoted value.
fn parse_prop(trimmed: &str) -> Option<(String, String)> {
    let (key, value) = trimmed.split_once('=')?;
    let key = key.trim();
    let first = key.chars().next()?;
    if !(first.is_ascii_alphabetic() || first == '_') || key.contains(' ') && !key.contains('[') {
        return None;
    }
    let value = value.trim().strip_suffix(';')?.trim();
    let value = value
        .strip_prefix('"')
        .and_then(|v| v.strip_suffix('"'))
        .unwrap_or(value);
    Some((key.to_owned(), value.to_owned()))
}

/// Parses one file's text; `file` is its path relative to the scripts root.
#[must_use]
pub fn parse(file: &str, text: &str) -> Parsed {
    let mut parsed = Parsed::default();
    let mut stack: Vec<usize> = Vec::new();
    let mut function: Option<Function> = None;
    for (index, line) in text.lines().enumerate() {
        let number = index + 1;
        if let Some(open) = function.as_mut() {
            if line.starts_with('}') {
                parsed.functions.extend(function.take());
            } else {
                open.body.push((number, line.to_owned()));
            }
            continue;
        }
        let trimmed = line.trim();
        if let Some(rest) = line.strip_prefix("function ") {
            if let Some(name) = rest.split('(').next() {
                function = Some(Function {
                    name: name.trim().to_owned(),
                    file: file.to_owned(),
                    body: Vec::new(),
                });
            }
            if trimmed.ends_with('}') {
                parsed.functions.extend(function.take());
            }
            continue;
        }
        let keyword = if trimmed.starts_with("datablock ") {
            Some((Keyword::Datablock, "datablock "))
        } else if trimmed.starts_with("new ") && trimmed.ends_with('{') {
            Some((Keyword::New, "new "))
        } else {
            None
        };
        if let Some((keyword, prefix)) = keyword
            && let Some((class, name, parent)) = trimmed
                .strip_prefix(prefix)
                .and_then(|rest| parse_header(rest.trim_end_matches('{').trim()))
        {
            let container = stack.last().copied();
            stack.push(parsed.blocks.len());
            parsed.blocks.push(Block {
                keyword,
                container,
                class,
                name,
                parent,
                file: file.to_owned(),
                line: number,
                props: Vec::new(),
            });
        } else if trimmed.starts_with('}') {
            let _ = stack.pop();
        } else if let Some(&top) = stack.last()
            && let Some((key, value)) = parse_prop(trimmed)
            && let Some(block) = parsed.blocks.get_mut(top)
        {
            block.props.push(Prop {
                key,
                value,
                line: number,
            });
        }
    }
    parsed
}
