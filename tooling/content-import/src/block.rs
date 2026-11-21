//! Parser for the `datablock` and `new` object blocks of decompiled scripts and mission files.
//!
//! A block is `datablock Class(Name : Parent) { key = value; ... };` or `new Class(Name) { ... };`, and a
//! `new` block may hold child blocks. Only blocks that start in column 0 are read (statements inside
//! functions are indented), so function bodies are skipped.

use crate::error::ImportError;
use crate::script::{Found, number_list, numbers};

/// One `key = value;` line of a block.
#[derive(Clone, Debug, PartialEq)]
pub struct Field {
    /// The key as written, including any index (`stateName["3"]`).
    pub key: String,
    /// The value with its quotes removed; an expression (`48.0 * 80.0`) stays as text.
    pub value: String,
    /// 1-based line of the field.
    pub line: usize,
}

/// A parsed block.
#[derive(Clone, Debug, PartialEq)]
pub struct Block {
    /// Source path, for messages.
    pub path: String,
    /// `datablock` or `new`.
    pub keyword: String,
    /// The object class (`PlayerData`, `TSStatic`).
    pub class: String,
    /// The object name, when there is one.
    pub name: Option<String>,
    /// The datablock this one copies fields from.
    pub parent: Option<String>,
    /// 1-based line of the block's first line.
    pub line: usize,
    /// Fields in file order.
    pub fields: Vec<Field>,
    /// Child blocks in file order.
    pub children: Vec<Self>,
}

impl Block {
    /// The field named `key`, ignoring case as Torque does.
    #[must_use]
    pub fn field(&self, key: &str) -> Option<&Field> {
        self.fields
            .iter()
            .rev()
            .find(|f| f.key.eq_ignore_ascii_case(key))
    }

    /// The field named `key`, or an error naming the block.
    ///
    /// # Errors
    ///
    /// If the block has no such field.
    pub fn require(&self, key: &str) -> Result<&Field, ImportError> {
        self.field(key).ok_or_else(|| ImportError::BadValue {
            path: self.path.clone(),
            line: self.line,
            expected: format!("field `{key}` in {} {}", self.class, self.label()),
        })
    }

    /// The name for messages.
    #[must_use]
    pub fn label(&self) -> String {
        self.name.clone().unwrap_or_default()
    }

    /// This block and every descendant, depth first, in file order.
    #[must_use]
    pub fn descendants(&self) -> Vec<&Self> {
        let mut all = vec![self];
        for child in &self.children {
            all.extend(child.descendants());
        }
        all
    }

    /// The field's text and place.
    ///
    /// # Errors
    ///
    /// If the field is missing.
    pub fn text(&self, key: &str) -> Result<Found<String>, ImportError> {
        let field = self.require(key)?;
        Ok(self.place(field, field.value.clone()))
    }

    /// The field read as a number (`"15"`, `48.0 * 80.0`).
    ///
    /// # Errors
    ///
    /// If the field is missing or is not a number expression.
    pub fn number(&self, key: &str) -> Result<Found<f64>, ImportError> {
        let field = self.require(key)?;
        let value = number_expression(&field.value).ok_or_else(|| ImportError::BadValue {
            path: self.path.clone(),
            line: field.line,
            expected: format!("`{key}` to be a number, not `{}`", field.value),
        })?;
        Ok(self.place(field, value))
    }

    /// The field read as a list of exactly `count` numbers.
    ///
    /// # Errors
    ///
    /// If the field is missing or does not hold `count` numbers.
    pub fn numbers(&self, key: &str, count: usize) -> Result<Found<Vec<f64>>, ImportError> {
        let field = self.require(key)?;
        let value = numbers(&field.value, count).ok_or_else(|| ImportError::BadValue {
            path: self.path.clone(),
            line: field.line,
            expected: format!("`{key}` to hold {count} numbers, not `{}`", field.value),
        })?;
        Ok(self.place(field, value))
    }

    /// The field read as a list of one or more numbers (`emptySquares`).
    ///
    /// # Errors
    ///
    /// If the field is missing or does not hold only numbers.
    pub fn number_list(&self, key: &str) -> Result<Found<Vec<f64>>, ImportError> {
        let field = self.require(key)?;
        let value = number_list(&field.value).ok_or_else(|| ImportError::BadValue {
            path: self.path.clone(),
            line: field.line,
            expected: format!("`{key}` to hold numbers, not `{}`", field.value),
        })?;
        Ok(self.place(field, value))
    }

    /// `value` placed at `field`'s line.
    fn place<T>(&self, field: &Field, value: T) -> Found<T> {
        Found {
            value,
            path: self.path.clone(),
            line: field.line,
        }
    }
}

/// The value of a number expression: a literal or a product of literals, optionally quoted.
fn number_expression(text: &str) -> Option<f64> {
    let mut product = 1.0;
    for factor in text.split('*') {
        product *= factor.trim().parse::<f64>().ok()?;
    }
    Some(product)
}

/// Parser state: the text, a cursor and the file path.
struct Parser<'a> {
    /// Path for messages.
    path: &'a str,
    /// The whole file.
    text: &'a str,
    /// Byte offset of the cursor.
    pos: usize,
}

impl Parser<'_> {
    /// The unread rest of the text.
    fn rest(&self) -> &str {
        self.text.get(self.pos..).unwrap_or_default()
    }

    /// 1-based line of the cursor.
    fn line(&self) -> usize {
        self.text
            .get(..self.pos)
            .map_or(1, |before| before.matches('\n').count() + 1)
    }

    /// The error for malformed block text.
    fn bad(&self, expected: &str) -> ImportError {
        ImportError::BadValue {
            path: self.path.to_owned(),
            line: self.line(),
            expected: expected.to_owned(),
        }
    }

    /// Skips white space.
    fn skip_space(&mut self) {
        let rest = self.rest();
        self.pos += rest.len() - rest.trim_start().len();
    }

    /// Reads up to (not including) the first character in `stops`, then trims.
    fn until(&mut self, stops: &[char]) -> Result<String, ImportError> {
        let rest = self.rest();
        let at = rest
            .find(stops)
            .ok_or_else(|| self.bad("the end of a block header"))?;
        let word = rest.get(..at).unwrap_or_default().trim().to_owned();
        self.pos += at;
        Ok(word)
    }

    /// Reads a value up to its `;`, honouring quotes, and removes the quotes of a quoted string.
    fn value(&mut self) -> Result<String, ImportError> {
        let rest = self.rest();
        let mut in_quote = false;
        let mut escaped = false;
        let mut end = None;
        for (at, c) in rest.char_indices() {
            if in_quote {
                match (escaped, c) {
                    (true, _) => escaped = false,
                    (false, '\\') => escaped = true,
                    (false, '"') => in_quote = false,
                    _ => {}
                }
            } else if c == '"' {
                in_quote = true;
            } else if c == ';' {
                end = Some(at);
                break;
            }
        }
        let end = end.ok_or_else(|| self.bad("`;` after a value"))?;
        let value = unquote(rest.get(..end).unwrap_or_default().trim());
        self.pos += end + 1;
        Ok(value)
    }

    /// Reads one block starting at the cursor (a `datablock` or `new` keyword).
    fn block(&mut self) -> Result<Block, ImportError> {
        let line = self.line();
        let keyword = self.until(&[' '])?;
        self.skip_space();
        let class = self.until(&['(', ' ', '{'])?;
        let (mut name, mut parent) = (None, None);
        if self.rest().starts_with('(') {
            self.pos += 1;
            let inner = self.until(&[')'])?;
            self.pos += 1;
            let mut parts = inner.splitn(2, ':');
            name = parts
                .next()
                .map(str::trim)
                .filter(|part| !part.is_empty())
                .map(str::to_owned);
            parent = parts.next().map(|part| part.trim().to_owned());
        }
        self.skip_space();
        let bodyless = self.rest().starts_with(';');
        if !bodyless && !self.rest().starts_with('{') {
            return Err(self.bad("`{` or `;` after a block header"));
        }
        self.pos += 1;
        let mut block = Block {
            path: self.path.to_owned(),
            keyword,
            class,
            name,
            parent,
            line,
            fields: Vec::new(),
            children: Vec::new(),
        };
        if bodyless {
            // `new SimGroup(Foliage);` (`iceland.mis:374`): an empty object.
            return Ok(block);
        }
        loop {
            self.skip_space();
            if self.rest().starts_with('}') {
                self.pos += 1;
                if self.rest().starts_with(';') {
                    self.pos += 1;
                }
                return Ok(block);
            }
            if self.rest().starts_with("new ") {
                block.children.push(self.block()?);
                continue;
            }
            let field_line = self.line();
            let key = self.until(&['='])?;
            self.pos += 1;
            self.skip_space();
            let value = self.value()?;
            block.fields.push(Field {
                key,
                value,
                line: field_line,
            });
        }
    }
}

/// Removes the quotes of a quoted string and resolves `\"` and `\\`; other text is returned as is.
fn unquote(raw: &str) -> String {
    let Some(inner) = raw.strip_prefix('"').and_then(|r| r.strip_suffix('"')) else {
        return raw.to_owned();
    };
    let mut text = String::new();
    let mut chars = inner.chars();
    while let Some(c) = chars.next() {
        if c == '\\' {
            match chars.next() {
                Some(escaped @ ('"' | '\\')) => text.push(escaped),
                Some(other) => {
                    text.push('\\');
                    text.push(other);
                }
                None => text.push('\\'),
            }
        } else {
            text.push(c);
        }
    }
    text
}

/// Every block that starts in column 0 of `text`, in file order.
///
/// # Errors
///
/// If a block is malformed.
pub fn parse(path: &str, text: &str) -> Result<Vec<Block>, ImportError> {
    let mut parser = Parser { path, text, pos: 0 };
    let mut blocks = Vec::new();
    loop {
        let rest = parser.rest();
        let next = ["datablock ", "new "]
            .iter()
            .filter_map(|keyword| line_start(rest, keyword))
            .min();
        let Some(at) = next else {
            return Ok(blocks);
        };
        parser.pos += at;
        blocks.push(parser.block()?);
    }
}

/// Offset of the first line of `text` that starts with `keyword`.
fn line_start(text: &str, keyword: &str) -> Option<usize> {
    if text.starts_with(keyword) {
        return Some(0);
    }
    text.find(&format!("\n{keyword}")).map(|at| at + 1)
}

/// The datablocks of a script set, with parent chains resolved.
#[derive(Clone, Debug, Default)]
pub struct Datablocks {
    /// Every parsed top-level block.
    blocks: Vec<Block>,
}

impl Datablocks {
    /// Wraps parsed blocks.
    #[must_use]
    pub const fn new(blocks: Vec<Block>) -> Self {
        Self { blocks }
    }

    /// The datablock of `class` named `name`.
    ///
    /// # Errors
    ///
    /// If there is none.
    pub fn find(&self, class: &str, name: &str) -> Result<&Block, ImportError> {
        self.blocks
            .iter()
            .find(|b| {
                b.keyword == "datablock"
                    && b.class == class
                    && b.name
                        .as_deref()
                        .is_some_and(|n| n.eq_ignore_ascii_case(name))
            })
            .ok_or_else(|| ImportError::Inconsistent(format!("no datablock {class}({name})")))
    }

    /// The first datablock of `class` whose `key` field equals `value`.
    ///
    /// # Errors
    ///
    /// If there is none.
    pub fn find_by_field(
        &self,
        class: &str,
        key: &str,
        value: &str,
    ) -> Result<&Block, ImportError> {
        self.blocks
            .iter()
            .find(|b| {
                b.keyword == "datablock"
                    && b.class == class
                    && b.field(key).is_some_and(|f| f.value == value)
            })
            .ok_or_else(|| {
                ImportError::Inconsistent(format!("no datablock {class} with {key} = {value}"))
            })
    }

    /// The block named `name` and its parents, nearest first.
    ///
    /// # Errors
    ///
    /// If a block or a parent is missing, or the chain loops.
    pub fn chain(&self, class: &str, name: &str) -> Result<Vec<&Block>, ImportError> {
        let mut chain = vec![self.find(class, name)?];
        while let Some(parent) = chain.last().and_then(|b| b.parent.clone()) {
            if chain.len() > 16 {
                return Err(ImportError::Inconsistent(format!(
                    "datablock parent chain of {name} is too deep"
                )));
            }
            chain.push(self.find(class, &parent)?);
        }
        Ok(chain)
    }
}

/// The nearest block of `chain` that sets `key`.
///
/// # Errors
///
/// If no block in the chain sets it.
pub fn inherited<'a>(chain: &[&'a Block], key: &str) -> Result<&'a Block, ImportError> {
    chain
        .iter()
        .find(|block| block.field(key).is_some())
        .copied()
        .ok_or_else(|| {
            let first = chain.first().map_or_default(|b| b.label());
            ImportError::Inconsistent(format!("`{key}` is set by neither {first} nor its parents"))
        })
}

#[cfg(test)]
mod tests {
    //! Block parsing and datablock inheritance.

    use super::{Datablocks, inherited, parse};

    /// A parent and a child datablock, a function that must be skipped, and nested `new` blocks.
    const SAMPLE: &str = "datablock PlayerData(Base) {\n  mass = \"80\";\n  runForce = 48.0 * 80.0;\n  name = \"a;\\\"b\";\n};\nfunction f() {\n  %x = new Thing();\n}\ndatablock PlayerData(Kid : Base) {\n  mass = \"90\";\n};\nnew SimGroup(Root) {\n  new TSStatic() {\n    position = \"1 2 3\";\n  };\n  stateName[\"3\"] = \"Power\";\n};\n";

    /// Fields, quoting, expressions, nesting and line numbers parse; the function body is skipped.
    #[test]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    fn parses_blocks_and_skips_functions() {
        let blocks = parse("s.cs", SAMPLE).unwrap();
        assert_eq!(blocks.len(), 3);
        let base = blocks.first().unwrap();
        assert_eq!(base.name.as_deref(), Some("Base"));
        assert_eq!(base.number("runForce").unwrap().value, 3840.0);
        assert_eq!(base.text("name").unwrap().value, "a;\"b");
        assert_eq!(base.number("mass").unwrap().line, 2);
        let root = &blocks[2];
        assert_eq!(root.children.len(), 1);
        let child = root.children.first().unwrap();
        assert_eq!(child.class, "TSStatic");
        assert_eq!(child.name, None);
        assert_eq!(child.numbers("position", 3).unwrap().value, [1.0, 2.0, 3.0]);
        assert_eq!(root.text("stateName[\"3\"]").unwrap().value, "Power");
        assert_eq!(root.descendants().len(), 2);
    }

    /// A child datablock overrides one field and inherits the rest.
    #[test]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    fn children_inherit_from_their_parent() {
        let db = Datablocks::new(parse("s.cs", SAMPLE).unwrap());
        let chain = db.chain("PlayerData", "Kid").unwrap();
        assert_eq!(chain.len(), 2);
        let mass = inherited(&chain, "mass").unwrap().number("mass").unwrap();
        let force = inherited(&chain, "runForce")
            .unwrap()
            .number("runForce")
            .unwrap();
        assert_eq!((mass.value, force.value), (90.0, 3840.0));
        assert!(inherited(&chain, "absent").is_err());
        assert!(db.find("PlayerData", "Nope").is_err());
    }
}
