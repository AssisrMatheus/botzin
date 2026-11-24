//! Recover the original scrolling Help, Credits and localized catalog item names in both client languages.

use std::collections::BTreeMap;
use std::fs;
use std::path::Path;

use serde_json::json;

/// PT-BR v1.16 (`originals/game-pt-br/lang/pt-br.lng`) predates v1.17 G2 item strings
/// (`originals/game/lang/en-us.lng:33-45`). These localized equivalents match the
/// v1.16 Portuguese naming convention (`CANHÃO DUPLO LT`, `DRONE DE REPARO`, `DRONE DE DEFESA`).
/// The three v1.17 credit headings the v1.16 table lacks (`DynTextsGeneration01`, `DynTextsGeneration02`,
/// `DynTextsLogo`) are not invented here: list rows fall back to the original English text (`rows`).
const PT_BR_V117_FALLBACKS: &[(&str, &str)] = &[
    ("ItemDesc_RepairDroneG2", "G2 DRONE DE REPARO"),
    ("ItemDesc_ShieldDroneG2", "G2 DRONE DE DEFESA"),
    ("ItemDesc_GuidedTeleport", "G2 TELEPORTE TELEGUIADO"),
    ("ItemDesc_VulcanGun", "G2 CANHÃO VULCAN"),
    ("ItemDesc_LightVulcanGun", "G2 CANHÃO VULCAN LT"),
    ("ItemDesc_DualCannonG2", "G2 CANHÃO DUPLO"),
    ("ItemDesc_LightDualCannonG2", "G2 CANHÃO DUPLO LT"),
    ("ItemDesc_AssaultPistol", "G2 PISTOLA DE ASSALTO"),
    ("ItemDesc_SubFlakCannon", "G2 CANHÃO FRAGM."),
    ("ItemDesc_LightSubFlakCannon", "G2 CANHÃO FRAGM. LT"),
    ("ItemDesc_BoobyTrap", "SURPRESA!!!"),
    ("ItemDesc_DoubleDamage", "DANO DUPLO"),
    ("ItemDesc_HealthPack", "VIDA"),
];

/// Reads a game text file using its single-byte encoding.
fn read(path: &Path) -> Result<String, String> {
    fs::read(path)
        .map(|bytes| bytes.into_iter().map(char::from).collect())
        .map_err(|e| format!("{}: {e}", path.display()))
}

/// The repeat count of a `for (%i = 0; %i < N; %i++)` header (`N` may be written `25.0`), or `None`.
fn loop_count(line: &str) -> Option<usize> {
    let bound = line
        .trim()
        .strip_prefix("for (%i = 0; %i < ")?
        .strip_suffix("; %i++)")?;
    let whole = bound.strip_suffix(".0").unwrap_or(bound);
    whole.parse().ok()
}

/// Resolves literal rows and language-table references from the original list population code, in order. A row
/// under a `for` header is repeated as often as the loop runs (`createCredits` opens with 25 `"."` rows,
/// `base/client/dynamicTexts.cs:203-204`). A reference the language table lacks takes the original English text
/// (`fallback`): the v1.16 PT-BR table predates the v1.17 credit headings, and the original never had Portuguese for them.
fn rows(
    script: &str,
    list: &str,
    dictionary: &BTreeMap<&str, &str>,
    fallback: &BTreeMap<&str, &str>,
) -> Result<Vec<String>, String> {
    let prefix = format!("{list}.addRow(%i, ");
    let mut out = Vec::new();
    let mut repeat = 1;
    for line in script.lines() {
        if let Some(count) = loop_count(line) {
            repeat = count;
            continue;
        }
        let Some(arg) = line
            .trim()
            .strip_prefix(&prefix)
            .and_then(|l| l.strip_suffix(");"))
        else {
            if !line.trim().is_empty() {
                repeat = 1;
            }
            continue;
        };
        let row = if let Some(reference) = arg.strip_prefix("$Str::") {
            dictionary
                .get(reference)
                .or_else(|| fallback.get(reference))
                .map(|s| (*s).to_owned())
                .ok_or_else(|| format!("missing {reference}"))?
        } else {
            arg.strip_prefix('"')
                .and_then(|s| s.strip_suffix('"'))
                .map(str::to_owned)
                .ok_or_else(|| format!("unknown {list} row {arg}"))?
        };
        out.extend(std::iter::repeat_n(row, repeat));
        repeat = 1;
    }
    Ok(out)
}

/// Parses one `registerItem(...)` line from `base/main.cs:633-682` into `(className, rawDesc)`.
fn parse_register_item(line: &str) -> Option<(&str, &str)> {
    let args = line
        .trim()
        .strip_prefix("registerItem(")?
        .strip_suffix(");")?;
    let mut parts = args.split(',').map(str::trim);
    let _id = parts.next()?;
    let _category = parts.next()?;
    let class_name = parts.next()?.strip_prefix('"')?.strip_suffix('"')?;
    let desc = parts.next()?;
    Some((class_name, desc))
}

/// Extracts localized item and bot display names from both `.lng` (`ItemDesc_*`) and `main.cs` (`scanItems()`).
fn extract_items(
    main_script: &str,
    dictionary: &BTreeMap<&str, &str>,
) -> Result<BTreeMap<String, String>, String> {
    let mut items: BTreeMap<String, String> = dictionary
        .iter()
        .filter_map(|(key, value)| {
            key.strip_prefix("ItemDesc_")
                .map(|class| (class.to_ascii_lowercase(), (*value).to_owned()))
        })
        .collect();

    for line in main_script.lines() {
        let Some((class_name, raw_desc)) = parse_register_item(line) else {
            continue;
        };
        let resolved = if let Some(reference) = raw_desc.strip_prefix("$Str::") {
            dictionary
                .get(reference)
                .copied()
                .ok_or_else(|| format!("missing {reference} for {class_name}"))?
        } else {
            raw_desc
                .strip_prefix('"')
                .and_then(|s| s.strip_suffix('"'))
                .ok_or_else(|| format!("unknown item description {raw_desc} for {class_name}"))?
        };
        let _ = items.insert(class_name.to_ascii_lowercase(), resolved.to_owned());
    }

    Ok(items)
}

/// Applies the PT-BR v1.17 fallback strings when absent from the v1.16 language table.
fn apply_pt_br_fallbacks<'a>(dictionary: &mut BTreeMap<&'a str, &'a str>) {
    for &(key, value) in PT_BR_V117_FALLBACKS {
        let _ = dictionary.entry(key).or_insert(value);
    }
}

/// Writes localized lists and catalog item names for the menu GUI.
///
/// # Errors
///
/// Returns the source path or string reference that could not be read.
pub(crate) fn produce(root: &Path, dest: &Path) -> Result<(), String> {
    let script = read(&root.join("originals/scripts/decompiled/base/client/dynamicTexts.cs"))?;
    let main_script = read(&root.join("originals/scripts/decompiled/base/main.cs"))?;
    let english_text = read(&root.join("originals/game/lang/en-us.lng"))?;
    let english: BTreeMap<_, _> = english_text
        .lines()
        .filter_map(|s| s.split_once('='))
        .collect();
    for (lang, source) in [
        ("en", "game/lang/en-us.lng"),
        ("br", "game-pt-br/lang/pt-br.lng"),
    ] {
        let language = read(&root.join("originals").join(source))?;
        let mut dictionary: BTreeMap<_, _> =
            language.lines().filter_map(|s| s.split_once('=')).collect();
        if lang == "br" {
            apply_pt_br_fallbacks(&mut dictionary);
        }
        let items = extract_items(&main_script, &dictionary)?;
        let data = json!({
            "items": items,
            "helplist": rows(&script, "helplist", &dictionary, &english)?,
            "creditslist": rows(&script, "creditslist", &dictionary, &english)?
        });
        fs::write(
            dest.join(format!("menu-text-{lang}.json")),
            data.to_string(),
        )
        .map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Verifies `extract_items` resolves both `$Str::ItemDesc_*` references and literal bot names,
    /// and that `apply_pt_br_fallbacks` supplies localized G2 strings absent from `pt-br.lng`.
    #[test]
    fn extracts_catalog_item_and_bot_names_with_pt_br_g2_fallbacks() {
        let main_snippet = concat!(
            "  registerItem(\"1\", $ItemType::Weapon, \"AssaultRifle\", $Str::ItemDesc_AssaultRifle, \"1\");\n",
            "  registerItem(\"32\", $ItemType::Weapon, \"AssaultPistol\", $Str::ItemDesc_AssaultPistol, \"1\");\n",
            "  registerItem(\"40\", $ItemType::Drone, \"RepairDroneG2\", $Str::ItemDesc_RepairDroneG2, \"0\");\n",
            "  registerItem(\"22\", $ItemType::Bot, \"Bot11Shape\", \"G1 SMARTY-F\", \"12\");\n",
            "  registerItem(\"42\", $ItemType::Bot, \"BotG201Shape\", \"G2 BOT-G201\", \"12\");\n",
        );
        let mut dict = BTreeMap::from([("ItemDesc_AssaultRifle", "RIFLE DE ASSALTO")]);
        apply_pt_br_fallbacks(&mut dict);
        let items = extract_items(main_snippet, &dict).expect("all references resolved");
        assert_eq!(
            items.get("assaultrifle").map(String::as_str),
            Some("RIFLE DE ASSALTO")
        );
        assert_eq!(
            items.get("assaultpistol").map(String::as_str),
            Some("G2 PISTOLA DE ASSALTO")
        );
        assert_eq!(
            items.get("repairdroneg2").map(String::as_str),
            Some("G2 DRONE DE REPARO")
        );
        assert_eq!(
            items.get("bot11shape").map(String::as_str),
            Some("G1 SMARTY-F")
        );
        assert_eq!(
            items.get("botg201shape").map(String::as_str),
            Some("G2 BOT-G201")
        );
    }

    /// `createCredits` opens with 25 `"."` rows from one loop line; a reference missing from the PT-BR table takes
    /// the original English text, and the language's own text wins when it has one.
    #[test]
    fn repeats_loop_rows_and_falls_back_to_english() {
        let script = concat!(
            "function createCredits() {\n",
            "  for (%i = 0; %i < 25.0; %i++)\n",
            "    creditslist.addRow(%i, \".\");\n",
            "\n",
            "  creditslist.addRow(%i, \"*** BOTZIN!!! ***\");\n",
            "  creditslist.addRow(%i, $Str::DynTextsGeneration02);\n",
            "  creditslist.addRow(%i, $Str::DynTextsLeonardo01);\n",
        );
        let portuguese = BTreeMap::from([("DynTextsLeonardo01", "Desenhos Conceituais - Arte 2D")]);
        let english = BTreeMap::from([
            (
                "DynTextsGeneration02",
                "*** BOTZIN GENERATION #2 (G2) CREW ***",
            ),
            ("DynTextsLeonardo01", "Conceptual Design - 2D Arts"),
        ]);
        let rows = rows(script, "creditslist", &portuguese, &english).expect("every row resolves");
        assert_eq!(rows.len(), 28);
        assert!(rows.iter().take(25).all(|row| row == "."));
        assert_eq!(
            rows.get(25..).map(<[String]>::to_vec),
            Some(vec![
                "*** BOTZIN!!! ***".to_owned(),
                "*** BOTZIN GENERATION #2 (G2) CREW ***".to_owned(),
                "Desenhos Conceituais - Arte 2D".to_owned()
            ])
        );
        assert_eq!(loop_count("  for (%i = 0; %i < 7; %i++)"), Some(7));
        assert_eq!(loop_count("  %i++;"), None);
    }
}
