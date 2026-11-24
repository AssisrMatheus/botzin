//! Recover the original scrolling Help, Credits and localized catalog item names in both client languages.

use std::collections::BTreeMap;
use std::fs;
use std::path::Path;

use serde_json::json;

/// PT-BR v1.16 (`originals/game-pt-br/lang/pt-br.lng`) predates v1.17 G2 item and credit strings
/// (`originals/game/lang/en-us.lng:33-45`). These faithful localized equivalents match the
/// v1.16 Portuguese naming convention (`CANHÃO DUPLO LT`, `DRONE DE REPARO`, `DRONE DE DEFESA`).
const PT_BR_V117_FALLBACKS: &[(&str, &str)] = &[
    (
        "DynTextsGeneration01",
        "*** EQUIPE BOTZIN GERAÇÃO #1 (G1) ***",
    ),
    (
        "DynTextsGeneration02",
        "*** EQUIPE BOTZIN GERAÇÃO #2 (G2) ***",
    ),
    ("DynTextsLogo", "*** LOGOTIPO BOTZIN G2 ***"),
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

/// Resolves literal rows and language-table references from the original list population code.
fn rows(
    script: &str,
    list: &str,
    dictionary: &BTreeMap<&str, &str>,
) -> Result<Vec<String>, String> {
    let prefix = format!("{list}.addRow(%i, ");
    script
        .lines()
        .filter_map(|line| line.trim().strip_prefix(&prefix)?.strip_suffix(");"))
        .map(|arg| {
            if let Some(reference) = arg.strip_prefix("$Str::") {
                return dictionary
                    .get(reference)
                    .map(|s| (*s).to_owned())
                    .ok_or_else(|| format!("missing {reference}"));
            }
            arg.strip_prefix('"')
                .and_then(|s| s.strip_suffix('"'))
                .map(str::to_owned)
                .ok_or_else(|| format!("unknown {list} row {arg}"))
        })
        .collect()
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
            "helplist": rows(&script, "helplist", &dictionary)?,
            "creditslist": rows(&script, "creditslist", &dictionary)?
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
}
