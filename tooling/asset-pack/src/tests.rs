//! Tests of the asset pack: the script parser, path expansion, the reference walk, the checks and, natively, the
//! production of outputs in a scratch directory. The run on the real install is the T-060 oracle
//! (`pnpm --filter @botzin/asset-pack start`), which needs `work/` and so is not a unit test.

use crate::outcome::{Entry, Outcome};
use crate::paths::{Kind, expand, is_file_reference, normalize};
use crate::plan::Asset;
use crate::refs::Scripts;
use crate::report::Summary;
use crate::script::{Keyword, parse};

/// A small script in the decompiler's style: datablocks with a parent, an array key, a function, and a mission.
const SCRIPT: &str = "\
datablock ItemData(Cannon) {
  shapeFile = \"~/data/shapes/cannon.dts\";
  image = CannonImage;
  className = \"Weapon\";
  damageType = \"Shell\";
};
datablock ShapeBaseImageData(CannonImage) {
  Projectile = Shell;
  stateSound[\"4\"] = FireSound;
};
datablock ProjectileData(Shell : BaseShell) {
  particleEmitter = Smoke;
};
datablock ProjectileData(BaseShell) {
  projectileShapeName = \"~/data/shapes/base.dts\";
  Explosion = Boom;
};
datablock ExplosionData(Boom) {
  soundProfile = FireSound;
};
datablock AudioProfile(FireSound) {
  fileName = \"~/data/sound/fire.ogg\";
};
datablock ParticleData(Smoke) {
  textureName = \"~/data/particles/smoke\";
};
datablock ItemData(Shell2) {
  damageType = \"Cannon\";
};
function Weapon::onUse(%data, %obj) {
  %obj.play(Boom, \"~/data/sound/use.ogg\");
  exec(\"~/server/other.cs\");
}
";

/// A mission file with nested objects.
const MISSION: &str = "\
new SimGroup(MissionGroup) {
  new Sky(Sky) {
    materialList = \"~/data/skies/day.dml\";
  };
  new SimGroup(Statics) {
    new TSStatic(One) {
      shapeName = \"~/data/shapes/tree.dts\";
    };
    new TSStatic(Two) {
      shapeName = \"~/data/shapes/tree.dts\";
    };
  };
  new AudioEmitter(Wind) {
    profile = \"FireSound\";
  };
};
";

/// The scripts index of [`SCRIPT`] and [`MISSION`].
fn scripts() -> Scripts {
    Scripts::from_texts([
        ("base/server/a.cs", SCRIPT),
        ("base/data/missions/m.mis", MISSION),
    ])
}

/// The raw paths of a walk, sorted.
fn raw_paths(walk: &crate::refs::Walk) -> Vec<String> {
    let mut raw: Vec<String> = walk.files.iter().map(|f| f.raw.clone()).collect();
    raw.sort();
    raw.dedup();
    raw
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
fn parser_reads_blocks_parents_nesting_and_functions() {
    let parsed = parse("base/server/a.cs", SCRIPT);
    let shell = parsed.blocks.iter().find(|b| b.name == "Shell");
    assert_eq!(shell.and_then(|b| b.parent.as_deref()), Some("BaseShell"));
    assert_eq!(shell.map(|b| b.keyword), Some(Keyword::Datablock));
    let image = parsed.blocks.iter().find(|b| b.name == "CannonImage");
    let key = image.and_then(|b| b.props.get(1)).map(|p| p.key.as_str());
    assert_eq!(key, Some("stateSound[\"4\"]"));
    assert_eq!(parsed.functions.len(), 1);
    assert_eq!(parsed.functions.first().map(|f| f.body.len()), Some(2));

    let mission = parse("base/data/missions/m.mis", MISSION);
    let statics = mission
        .blocks
        .iter()
        .filter(|b| b.class == "TSStatic")
        .count();
    assert_eq!(statics, 2);
    let line = mission
        .blocks
        .iter()
        .find(|b| b.name == "One")
        .map(|b| b.line);
    assert_eq!(line, Some(6));
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
fn paths_expand_like_the_engine() {
    assert_eq!(
        expand("~/data/x.dts", "base/server/a.cs"),
        "base/data/x.dts"
    );
    assert_eq!(
        expand("./player_root.dsq", "base/data/shapes/p/player.cs"),
        "base/data/shapes/p/player_root.dsq"
    );
    assert_eq!(
        expand("base/data/x.png", "base/server/a.cs"),
        "base/data/x.png"
    );
    assert_eq!(
        expand("fps/data/s", "base/data/missions/m.mis"),
        "fps/data/s"
    );
    assert_eq!(normalize("a/./b/../c"), "a/c");
    assert_eq!(Kind::of("a/b.DTS"), Some(Kind::Shape));
    assert_eq!(Kind::of("a/b/water2"), Some(Kind::Image));
    assert_eq!(Kind::of("a/b.cs"), None);
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
fn only_asset_paths_are_file_references() {
    assert!(is_file_reference("~/data/shapes/x.dts"));
    assert!(is_file_reference("~/data/textures/water2"));
    assert!(is_file_reference("./world_1.ter"));
    assert!(!is_file_reference("~/server/other.cs"));
    assert!(!is_file_reference("~/server/other"));
    assert!(!is_file_reference("data/x.dts"));
    assert!(!is_file_reference("two words.png"));
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
fn a_walk_follows_datablocks_parents_and_class_functions() {
    let walk = scripts().walk_datablock("Cannon");
    let walk = walk.unwrap_or_default();
    assert_eq!(
        raw_paths(&walk),
        [
            "~/data/particles/smoke",
            "~/data/shapes/base.dts",
            "~/data/shapes/cannon.dts",
            "~/data/sound/fire.ogg",
            "~/data/sound/use.ogg",
        ]
    );
    // The label key `damageType = "Cannon"` and the script path `~/server/other.cs` are not followed.
    assert!(!walk.datablocks.contains(&"Shell2".to_owned()));
    let sound = walk.files.iter().find(|f| f.raw.ends_with("fire.ogg"));
    assert_eq!(
        sound.map(|f| f.via.join(">")),
        Some("Cannon>CannonImage>FireSound".to_owned())
    );
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
fn a_child_overrides_the_parents_value_for_a_key() {
    let text = "\
datablock PlayerData(Base) {
  shapeFile = \"~/data/a.dts\";
};
datablock PlayerData(Child : Base) {
  shapeFile = \"~/data/b.dts\";
};
";
    let scripts = Scripts::from_texts([("base/x.cs", text)]);
    let walk = scripts.walk_datablock("Child").unwrap_or_default();
    assert_eq!(raw_paths(&walk), ["~/data/b.dts"]);
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
fn a_mission_walk_reads_every_object_and_follows_profiles() {
    let walk = scripts()
        .walk_file("base/data/missions/m.mis", "m")
        .unwrap_or_default();
    assert_eq!(
        raw_paths(&walk),
        [
            "~/data/shapes/tree.dts",
            "~/data/skies/day.dml",
            "~/data/sound/fire.ogg"
        ]
    );
    assert_eq!(
        walk.files
            .iter()
            .filter(|f| f.raw.ends_with("tree.dts"))
            .count(),
        2
    );
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
fn an_undefined_root_is_an_error_not_an_empty_walk() {
    assert!(scripts().walk_datablock("Nothing").is_err());
    assert!(scripts().walk_file("base/none.mis", "none").is_err());
}

/// An asset with a source, for outcome tests.
fn asset(kind: Kind, path: &str) -> Asset {
    Asset {
        kind,
        install_path: format!("base/{path}"),
        source: Some(path.to_owned()),
        cites: Vec::new(),
        roots: vec!["root".to_owned()],
        via: Vec::new(),
        sequence_name: None,
        part_of: None,
    }
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
fn the_verdict_fails_on_a_missing_asset_or_a_statics_mismatch() {
    let done = |kind, path| Entry {
        asset: asset(kind, path),
        outcome: Outcome::Copied {
            output: path.to_owned(),
            detail: String::new(),
        },
    };
    let mut entries = vec![
        done(Kind::Sound, "a.ogg"),
        Entry {
            asset: asset(Kind::Interior, "b.dif"),
            outcome: Outcome::Waiting {
                task: "T-012".to_owned(),
            },
        },
        Entry {
            asset: asset(Kind::Image, "c"),
            outcome: Outcome::Absent,
        },
    ];
    let summary = Summary::of(&entries, 34, Some(34));
    assert!(summary.passed());
    assert!(summary.line().starts_with("PASS asset-pack: 3 assets"));
    assert!(summary.line().contains("1 waiting (1 for T-012)"));
    assert!(summary.line().contains("1 absent"));
    assert!(!Summary::of(&entries, 34, Some(33)).passed());
    entries.push(Entry {
        asset: asset(Kind::Image, "d.png"),
        outcome: Outcome::Failed {
            why: "broken".to_owned(),
        },
    });
    let failed = Summary::of(&entries, 34, Some(34));
    assert!(!failed.passed());
    assert!(failed.line().starts_with("FAIL asset-pack:"));
    assert!(failed.line().contains("1 missing"));
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
fn glb_structure_is_checked() {
    /// Pads a chunk to four bytes with `pad`.
    fn chunk(kind: [u8; 4], body: &[u8], pad: u8) -> Vec<u8> {
        let mut body = body.to_vec();
        while !body.len().is_multiple_of(4) {
            body.push(pad);
        }
        let mut out = u32::try_from(body.len())
            .unwrap_or_default()
            .to_le_bytes()
            .to_vec();
        out.extend_from_slice(&kind);
        out.extend(body);
        out
    }
    /// Wraps a JSON text and a binary payload as a `.glb`.
    fn glb(json: &str, binary: &[u8]) -> Vec<u8> {
        let mut body = chunk(*b"JSON", json.as_bytes(), b' ');
        body.extend(chunk(*b"BIN\0", binary, 0));
        let mut out = b"glTF".to_vec();
        out.extend(2_u32.to_le_bytes());
        out.extend(
            u32::try_from(12 + body.len())
                .unwrap_or_default()
                .to_le_bytes(),
        );
        out.extend(body);
        out
    }
    let good = glb(
        r#"{"asset":{"version":"2.0"},"nodes":[{}],"meshes":[{}],"animations":[{"name":"run","extras":{"dts":{"origin":"forward.dsq"}}}],"bufferViews":[{"byteOffset":0,"byteLength":8}]}"#,
        &[0; 8],
    );
    let info = crate::check::check_glb(&good).unwrap_or_default();
    assert_eq!(
        (info.nodes, info.meshes, info.animations),
        (1, 1, vec![("run".to_owned(), "forward.dsq".to_owned())])
    );
    let outside = glb(
        r#"{"asset":{"version":"2.0"},"bufferViews":[{"byteOffset":4,"byteLength":8}]}"#,
        &[0; 8],
    );
    assert!(crate::check::check_glb(&outside).is_err());
    let mut bad_magic = b"gltf".to_vec();
    bad_magic.extend(good.iter().skip(4));
    assert!(crate::check::check_glb(&bad_magic).is_err());
    assert!(crate::check::check_glb(good.get(..good.len() - 1).unwrap_or_default()).is_err());
    let wrong_version = glb(r#"{"asset":{"version":"1.0"}}"#, &[]);
    assert!(crate::check::check_glb(&wrong_version).is_err());
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
fn ogg_decoding_rejects_what_is_not_vorbis() {
    assert!(crate::check::decode_ogg(b"RIFF....WAVE").is_err());
    assert!(crate::check::decode_ogg(&[]).is_err());
}

/// Builds a minimal uncompressed PCM RIFF WAVE buffer for tests.
fn pcm_wav(channels: u16, sample_rate: u32, bits_per_sample: u16, frames: u32) -> Vec<u8> {
    let block_align = channels * (bits_per_sample / 8);
    let byte_rate = sample_rate * u32::from(block_align);
    let data_len = frames * u32::from(block_align);
    let riff_len = 36 + data_len;
    let mut out = Vec::with_capacity(44 + data_len as usize);
    out.extend_from_slice(b"RIFF");
    out.extend_from_slice(&riff_len.to_le_bytes());
    out.extend_from_slice(b"WAVE");
    out.extend_from_slice(b"fmt ");
    out.extend_from_slice(&16_u32.to_le_bytes());
    out.extend_from_slice(&1_u16.to_le_bytes());
    out.extend_from_slice(&channels.to_le_bytes());
    out.extend_from_slice(&sample_rate.to_le_bytes());
    out.extend_from_slice(&byte_rate.to_le_bytes());
    out.extend_from_slice(&block_align.to_le_bytes());
    out.extend_from_slice(&bits_per_sample.to_le_bytes());
    out.extend_from_slice(b"data");
    out.extend_from_slice(&data_len.to_le_bytes());
    out.resize(out.len() + data_len as usize, 0);
    out
}

/// PCM WAV parsing validates RIFF/WAVE headers, audio format, channels, sample rate and frame count.
#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
fn wav_header_parsing_validates_pcm_and_rejects_corrupt_files() {
    let wav = pcm_wav(1, 22050, 16, 11025);
    let info = crate::check::parse_wav_info(&wav).unwrap_or_else(|e| panic!("{e}"));
    assert_eq!(info.channels, 1);
    assert_eq!(info.sample_rate, 22050);
    assert_eq!(info.bits_per_sample, 16);
    assert!((info.seconds - 0.5).abs() < 1e-6);

    assert!(crate::check::parse_wav_info(b"RIFF").is_err());
    assert!(crate::check::parse_wav_info(b"OggS....").is_err());
    let mut non_pcm = wav;
    if let Some(slot) = non_pcm.get_mut(20) {
        *slot = 3;
    }
    assert!(crate::check::parse_wav_info(&non_pcm).is_err());
}

/// The asset roots include every registered bot, weapon and engineering item.
#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
fn registered_items_read_scan_items() {
    let main_cs = "\
function scanItems() {
  registerItem(\"5\", $ItemType::Weapon, \"SingleCannon\", $Str::Desc, \"1\", \"50\");
  registerItem(\"8\", $ItemType::Engineering, \"WallPistol\", $Str::Desc, \"2\", \"0\");
  registerItem(\"15\", $ItemType::Drone, \"RepairDrone\", $Str::Desc, \"0\", \"0\");
  registerItem(\"17\", $ItemType::Bot, \"Bot01Shape\", \"G1\", \"10\", \"100\", \"100\", \"100\", \"100\", \"0\", \"1\", \"0\", \"0\", \"0\", \"100000\", \"0\", \"0\", \"player/bot01/\", \"1\");
  registerItem(\"33\", $ItemType::Engineering, \"GuidedTeleport\", $Str::Desc, \"3\", \"0\");
  registerItem(\"42\", $ItemType::Bot, \"BotG201Shape\", \"G2 BOT-G201\", \"12\", \"115\", \"115\", \"115\", \"115\", \"0\", \"1\", \"420000\", \"0\", \"0\", \"10000\", \"1\", \"1\", \"player/botg2_01/\", \"2\");
  registerItem(\"43\", $ItemType::Bot, \"BotG202Shape\", \"G2 BOT-G202\", \"13\", \"115\", \"110\", \"110\", \"125\", \"0\", \"1\", \"480000\", \"0\", \"0\", \"10000\", \"1\", \"1\", \"player/botg2_02/\", \"2\");
}
";
    let scripts = Scripts::from_texts([("base/main.cs", main_cs)]);
    assert_eq!(
        scripts.registered_items(),
        vec![
            ("SingleCannon".into(), None),
            ("WallPistol".into(), None),
            ("Bot01Shape".into(), Some("player/bot01/".into())),
            ("GuidedTeleport".into(), None),
            ("BotG201Shape".into(), Some("player/botg2_01/".into())),
            ("BotG202Shape".into(), Some("player/botg2_02/".into())),
        ]
    );
}

/// A free helper function called from a datablock's own namespace (like `spawnTeleportEffect` from
/// `TeleportGunProjectile::onCollision`) is followed so its spawned datablocks and assets are staged, while calls from
/// generic base-class namespaces do not pull unrelated helpers into unrelated roots.
#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
fn helper_function_calls_from_own_namespace_stage_dependent_assets() {
    let text = "\
datablock AudioProfile(TeleportBoom) {
  fileName = \"~/data/sound/weapons/guidedteleport_explosion.ogg\";
};
datablock ExplosionData(RespawnExplosion) {
  soundProfile = TeleportBoom;
};
datablock StaticShapeData(TeleportEffectData) {
  Explosion = RespawnExplosion;
};
function spawnTeleportEffect(%transform) {
  %obj = new StaticShape() { dataBlock = \"TeleportEffectData\"; };
}
datablock ProjectileData(TeleportGunProjectile) {
  projectileShapeName = \"~/data/shapes/weapons/singlecannon/projectile.dts\";
};
function TeleportGunProjectile::onCollision(%this, %obj, %col, %fade, %pos, %normal) {
  spawnTeleportEffect(%pos);
}
datablock ItemData(TeleportGun) {
  className = \"Weapon\";
  image = TeleportGunImage;
};
datablock ShapeBaseImageData(TeleportGunImage) {
  Projectile = TeleportGunProjectile;
};
";
    let scripts = Scripts::from_texts([("base/server/weapons/teleportgun.cs", text)]);
    let walk = scripts.walk_datablock("TeleportGun").unwrap_or_default();
    assert_eq!(
        raw_paths(&walk),
        [
            "~/data/shapes/weapons/singlecannon/projectile.dts",
            "~/data/sound/weapons/guidedteleport_explosion.ogg",
        ]
    );
}

/// A client script's `new AudioProfile(Name)` is a root like a datablock: its file and its description's are found
/// (`AudioClockEnding`, `script:base/client/audioProfiles.cs`).
#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
fn a_new_audio_profile_is_walked_like_a_datablock() {
    let text = "\
new AudioDescription(Audio2DClient) {
  is3D = \"0\";
};
new AudioProfile(Clock) {
  fileName = \"~/data/sound/gui/timeout.ogg\";
  description = Audio2DClient;
};
";
    let scripts = Scripts::from_texts([("base/client/audioProfiles.cs", text)]);
    let walk = scripts.walk_datablock("Clock");
    assert!(walk.is_ok_and(|walk| {
        walk.files
            .iter()
            .any(|file| file.install_path == "base/data/sound/gui/timeout.ogg" && file.line == 5)
    }));
}

#[cfg(not(target_arch = "wasm32"))]
mod native {
    //! Tests that write files or run the encoder, so they run natively only.

    use std::fs;
    use std::path::{Path, PathBuf};
    use std::sync::atomic::{AtomicUsize, Ordering};

    use image::{ImageBuffer, ImageFormat, Rgba};

    use super::asset;
    use crate::check::{compare_images, decode_ogg};
    use crate::encode::{LOSSY_QUALITY, LOSSY_QUALITY_LADDER, encode_webp, encode_webp_at};
    use crate::error::PackError;
    use crate::outcome::Outcome;
    use crate::paths::{Kind, find_case_insensitive, locate};
    use crate::plan::Plan;
    use crate::produce::{
        Context, FfmpegSoundTool, InteriorTool, MovieTool, ShapeTool, SoundTool, movie_detail,
        produce,
    };

    /// A sound encoder that fails if called: tests that do not expect WAV encoding use it.
    struct NoSounds;

    impl SoundTool for NoSounds {
        fn wav_to_ogg(&self, _input: &Path, _output: &Path) -> Result<(), PackError> {
            Err(PackError::Tool {
                tool: "none".to_owned(),
                what: "not expected".to_owned(),
            })
        }
    }

    /// A shape tool that must not be called: no test here converts a shape.
    struct NoShapes;

    impl ShapeTool for NoShapes {
        fn convert(&self, _shape: &Path, _output_root: &Path) -> Result<(), PackError> {
            Err(PackError::Tool {
                tool: "none".to_owned(),
                what: "not expected".to_owned(),
            })
        }

        fn verify(
            &self,
            _input_dir: &Path,
            _output_dir: &Path,
            _only: &[String],
        ) -> Result<String, PackError> {
            Err(PackError::Tool {
                tool: "none".to_owned(),
                what: "not expected".to_owned(),
            })
        }
    }

    /// A movie decoder that accepts `good.mv` and rejects every other file, as the real one rejects a bad file.
    struct FakeMovies;

    impl MovieTool for FakeMovies {
        fn decode(&self, movie: &Path) -> Result<String, PackError> {
            if movie.ends_with("data/clip.mv") {
                Ok("decoded".to_owned())
            } else {
                Err(PackError::Tool {
                    tool: "asset-headers".to_owned(),
                    what: "bad-structure".to_owned(),
                })
            }
        }

        fn write_json(&self, _movie: &Path, target: &Path) -> Result<(), PackError> {
            fs::write(target, b"{}").map_err(|e| PackError::io(target, e))
        }
    }

    /// An interior tool that writes a minimal `.glb` beside the requested folder and passes a verify of one file.
    struct FakeInteriors;

    impl InteriorTool for FakeInteriors {
        fn convert(&self, dif: &Path, output_dir: &Path) -> Result<String, PackError> {
            let stem = dif.file_stem().and_then(|n| n.to_str()).unwrap_or_default();
            fs::create_dir_all(output_dir).map_err(|e| PackError::io(output_dir, e))?;
            let json = br#"{"asset":{"version":"2.0"},"meshes":[{}],"nodes":[{}]}  "#;
            let mut body = u32::try_from(json.len())
                .unwrap_or_default()
                .to_le_bytes()
                .to_vec();
            body.extend_from_slice(b"JSON");
            body.extend_from_slice(json);
            body.extend_from_slice(&0_u32.to_le_bytes());
            body.extend_from_slice(b"BIN\0");
            let mut out = b"glTF".to_vec();
            out.extend(2_u32.to_le_bytes());
            out.extend(
                u32::try_from(12 + body.len())
                    .unwrap_or_default()
                    .to_le_bytes(),
            );
            out.extend(body);
            fs::write(output_dir.join(format!("{stem}.glb")), out)
                .map_err(|e| PackError::io(output_dir, e))?;
            Ok("PASS dif-to-gltf convert: 1 file(s), 0 failed".to_owned())
        }

        fn verify(
            &self,
            _input_dir: &Path,
            _output_dir: &Path,
            only: &str,
        ) -> Result<String, PackError> {
            Ok(format!(
                "PASS dif-to-gltf verify: 1 file(s) ({only}), 0 failed"
            ))
        }
    }

    /// T-224: the lossy quality ladder starts at the old quality (so images that pass keep their bytes) and each step
    /// spends more bytes on a noisy JPEG, which is the case that falls under the PSNR bar.
    #[test]
    fn the_lossy_ladder_climbs_from_the_old_quality() {
        let noisy: ImageBuffer<image::Rgb<u8>, Vec<u8>> = ImageBuffer::from_fn(64, 64, |x, y| {
            let v = u8::try_from((x * 37 + y * 91 + x * y * 13) % 256).unwrap_or(0);
            image::Rgb([v, v.wrapping_mul(3), 255 - v])
        });
        let mut jpeg = Vec::new();
        noisy
            .write_to(&mut std::io::Cursor::new(&mut jpeg), ImageFormat::Jpeg)
            .unwrap();
        assert_eq!(
            encode_webp(&jpeg, false),
            encode_webp_at(&jpeg, false, LOSSY_QUALITY)
        );
        let mut sizes = vec![encode_webp_at(&jpeg, false, LOSSY_QUALITY).unwrap().len()];
        for quality in LOSSY_QUALITY_LADDER {
            sizes.push(encode_webp_at(&jpeg, false, quality).unwrap().len());
        }
        assert!(sizes.windows(2).all(|pair| pair[0] <= pair[1]), "{sizes:?}");
        assert!(sizes.first() < sizes.last(), "{sizes:?}");
    }

    /// A scratch directory under the system temp directory, removed on drop.
    struct Scratch(PathBuf);

    impl Scratch {
        /// Makes a fresh empty directory.
        fn new() -> Self {
            static COUNTER: AtomicUsize = AtomicUsize::new(0);
            let path = std::env::temp_dir().join(format!(
                "botzin-asset-pack-{}-{}",
                std::process::id(),
                COUNTER.fetch_add(1, Ordering::Relaxed)
            ));
            let _ = fs::remove_dir_all(&path);
            fs::create_dir_all(&path).unwrap_or_default();
            Self(path)
        }
    }

    impl Drop for Scratch {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    /// A 16x16 RGBA PNG with a gradient and a transparent corner whose colour is not black.
    fn png() -> Vec<u8> {
        let image = ImageBuffer::from_fn(16, 16, |x, y| {
            let alpha = if x < 2 && y < 2 { 0 } else { 255 };
            Rgba([
                u8::try_from(x * 16).unwrap_or(255),
                u8::try_from(y * 16).unwrap_or(255),
                77,
                alpha,
            ])
        });
        let mut bytes = std::io::Cursor::new(Vec::new());
        image
            .write_to(&mut bytes, ImageFormat::Png)
            .unwrap_or_default();
        bytes.into_inner()
    }

    #[test]
    fn lossless_webp_equals_the_source_and_a_wrong_one_is_caught() {
        let source = png();
        let webp = encode_webp(&source, true).unwrap_or_default();
        assert!(compare_images(&source, &webp, true).is_ok());
        let other = {
            let mut copy = source.clone();
            // Re-encode a different image: change one pixel by building a new PNG.
            let image = ImageBuffer::from_pixel(16, 16, Rgba([1_u8, 2, 3, 255]));
            let mut bytes = std::io::Cursor::new(Vec::new());
            image
                .write_to(&mut bytes, ImageFormat::Png)
                .unwrap_or_default();
            copy.clear();
            copy.extend(bytes.into_inner());
            copy
        };
        assert!(compare_images(&other, &webp, true).is_err());
    }

    #[test]
    fn production_covers_every_outcome_without_panicking() {
        let scratch = Scratch::new();
        let assets = scratch.0.join("assets");
        let out = scratch.0.join("out");
        fs::create_dir_all(assets.join("data")).unwrap_or_default();
        fs::write(assets.join("data/tex.png"), png()).unwrap_or_default();
        fs::write(assets.join("data/broken.png"), b"not a png").unwrap_or_default();
        fs::write(assets.join("data/sound.wav"), b"RIFF").unwrap_or_default();
        fs::write(assets.join("data/bad.ogg"), b"OggS nope").unwrap_or_default();
        fs::create_dir_all(scratch.0.join("tooling/asset-headers/src")).unwrap_or_default();
        fs::write(scratch.0.join("tooling/asset-headers/src/mv.ts"), b"").unwrap_or_default();
        let mut missing = asset(Kind::Image, "data/gone");
        missing.source = None;
        let plan = Plan {
            assets: vec![
                asset(Kind::Image, "data/tex.png"),
                asset(Kind::Image, "data/broken.png"),
                asset(Kind::Sound, "data/sound.wav"),
                asset(Kind::Sound, "data/bad.ogg"),
                asset(Kind::Interior, "data/house.dif"),
                asset(Kind::Movie, "data/clip.mv"),
                asset(Kind::Movie, "data/bad.mv"),
                missing,
            ],
        };
        let context = Context {
            root: &scratch.0,
            assets: &assets,
            out: &out,
            shapes: &NoShapes,
            movies: &FakeMovies,
            interiors: &FakeInteriors,
            sounds: &NoSounds,
        };
        let entries = produce(&context, &plan).unwrap_or_default();
        let outcome = |path: &str| {
            entries
                .iter()
                .find(|e| e.asset.install_path.ends_with(path))
                .map(|e| e.outcome.clone())
        };
        assert!(matches!(
            outcome("tex.png"),
            Some(Outcome::Converted { .. })
        ));
        assert!(out.join("data/tex.webp").is_file());
        assert!(matches!(
            outcome("broken.png"),
            Some(Outcome::Failed { .. })
        ));
        assert!(matches!(outcome("sound.wav"), Some(Outcome::Failed { .. })));
        assert!(matches!(outcome("bad.ogg"), Some(Outcome::Failed { .. })));
        assert_eq!(
            outcome("house.dif"),
            Some(Outcome::Converted {
                output: "data/house.glb".to_owned(),
                detail: "1 meshes, 0/0 materials textured, 0 embedded images, PASS dif-to-gltf verify: 1 file(s) (house.dif), 0 failed".to_owned()
            })
        );
        assert!(out.join("data/house.glb").is_file());
        assert!(matches!(
            outcome("clip.mv"),
            Some(Outcome::Converted { .. })
        ));
        assert!(out.join("data/clip.json").is_file());
        assert!(matches!(outcome("bad.mv"), Some(Outcome::Failed { .. })));
        assert_eq!(outcome("gone"), Some(Outcome::Absent));
    }

    /// A shape tool that writes a minimal `.glb` for each conversion and records each verify call.
    struct RecordingShapes {
        /// The `only` list and the `.glb` files present when each `verify` ran.
        calls: std::cell::RefCell<Vec<(Vec<String>, Vec<bool>)>>,
    }

    impl ShapeTool for RecordingShapes {
        fn convert(&self, shape: &Path, output_root: &Path) -> Result<(), PackError> {
            let name = shape.file_name().and_then(|n| n.to_str()).unwrap_or("");
            let target = output_root
                .join("data/shapes")
                .join(name.replace(".dts", ".glb"));
            let json = br#"{"asset":{"version":"2.0"}}  "#;
            let mut body = u32::try_from(json.len())
                .unwrap_or_default()
                .to_le_bytes()
                .to_vec();
            body.extend_from_slice(b"JSON");
            body.extend_from_slice(json);
            body.extend_from_slice(&0_u32.to_le_bytes());
            body.extend_from_slice(b"BIN\0");
            let mut out = b"glTF".to_vec();
            out.extend(2_u32.to_le_bytes());
            out.extend(
                u32::try_from(12 + body.len())
                    .unwrap_or_default()
                    .to_le_bytes(),
            );
            out.extend(body);
            fs::create_dir_all(output_root.join("data/shapes")).unwrap_or_default();
            fs::write(target, out).map_err(|e| PackError::io(output_root, e))
        }

        fn verify(
            &self,
            _input_dir: &Path,
            output_dir: &Path,
            only: &[String],
        ) -> Result<String, PackError> {
            let present = ["a.glb", "b.glb"]
                .iter()
                .map(|glb| output_dir.join(glb).is_file())
                .collect();
            self.calls.borrow_mut().push((only.to_vec(), present));
            Ok("PASS recorded".to_owned())
        }
    }

    /// T-240: the folder check names exactly the shapes and `.dsq` files the plan lists, and runs once, after every
    /// listed shape of the folder has been converted (a fresh output folder holds nothing else).
    #[test]
    fn the_shape_check_covers_only_the_listed_files_after_converting_them_all() {
        let scratch = Scratch::new();
        let assets = scratch.0.join("assets");
        let out = scratch.0.join("out");
        fs::create_dir_all(assets.join("data/shapes")).unwrap_or_default();
        for name in ["a.dts", "b.dts", "a_run.dsq", "unlisted.dts"] {
            fs::write(assets.join("data/shapes").join(name), b"").unwrap_or_default();
        }
        let mut dsq = asset(Kind::Animation, "data/shapes/a_run.dsq");
        dsq.part_of = Some("base/data/shapes/a.dts".to_owned());
        dsq.sequence_name = Some("run".to_owned());
        let plan = Plan {
            assets: vec![
                asset(Kind::Shape, "data/shapes/a.dts"),
                asset(Kind::Shape, "data/shapes/b.dts"),
                dsq,
            ],
        };
        let tool = RecordingShapes {
            calls: std::cell::RefCell::new(Vec::new()),
        };
        let context = Context {
            root: &scratch.0,
            assets: &assets,
            out: &out,
            shapes: &tool,
            movies: &FakeMovies,
            interiors: &FakeInteriors,
            sounds: &NoSounds,
        };
        let entries = produce(&context, &plan).unwrap_or_default();
        assert!(
            entries
                .iter()
                .filter(|e| e.asset.kind == Kind::Shape)
                .all(|e| matches!(e.outcome, Outcome::Converted { .. })),
            "{entries:?}"
        );
        let calls = tool.calls.borrow();
        assert_eq!(calls.len(), 1, "one check per folder");
        let (only, present) = calls.first().cloned().unwrap_or_default();
        let mut only = only;
        only.sort();
        assert_eq!(only, ["a.dts", "a_run.dsq", "b.dts"]);
        assert_eq!(
            present,
            [true, true],
            "both shapes converted before the check"
        );
    }

    /// A shape tool that writes a minimal `.glb` and counts each `convert` call by file name.
    struct CountingShapes {
        /// File names converted, in call order.
        converted: std::cell::RefCell<Vec<String>>,
    }

    impl ShapeTool for CountingShapes {
        fn convert(&self, shape: &Path, output_root: &Path) -> Result<(), PackError> {
            let name = shape
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("")
                .to_owned();
            self.converted.borrow_mut().push(name.clone());
            let target = output_root
                .join("data")
                .join("shapes")
                .join(name.replace(".dts", ".glb"));
            let json = br#"{"asset":{"version":"2.0"}}  "#;
            let mut body = u32::try_from(json.len())
                .unwrap_or_default()
                .to_le_bytes()
                .to_vec();
            body.extend_from_slice(b"JSON");
            body.extend_from_slice(json);
            body.extend_from_slice(&0_u32.to_le_bytes());
            body.extend_from_slice(b"BIN\0");
            let mut out = b"glTF".to_vec();
            out.extend(2_u32.to_le_bytes());
            out.extend(
                u32::try_from(12 + body.len())
                    .unwrap_or_default()
                    .to_le_bytes(),
            );
            out.extend(body);
            fs::create_dir_all(output_root.join("data").join("shapes")).unwrap_or_default();
            fs::write(target, out).map_err(|e| PackError::io(output_root, e))
        }

        fn verify(
            &self,
            _input_dir: &Path,
            _output_dir: &Path,
            _only: &[String],
        ) -> Result<String, PackError> {
            Ok("PASS counted".to_owned())
        }
    }

    /// Shapes convert when missing, skip when converter and source fingerprints match, and reconvert (with a report
    /// section) when `tooling/dts-to-gltf` or source `.dts`/`.dsq`/`.ifl` bytes change.
    #[test]
    fn shape_conversion_skips_unchanged_and_reconverts_when_converter_or_source_changes() {
        let scratch = Scratch::new();
        let assets = scratch.0.join("assets");
        let out = scratch.0.join("out");
        let conv = scratch.0.join("tooling").join("dts-to-gltf");
        fs::create_dir_all(conv.join("src")).unwrap();
        fs::write(conv.join("package.json"), br#"{"version":"1"}"#).unwrap();
        fs::write(conv.join("src").join("gltf.ts"), b"export const v = 1;").unwrap();

        let shapes_dir = assets.join("data").join("shapes");
        fs::create_dir_all(&shapes_dir).unwrap();
        fs::write(shapes_dir.join("a.dts"), b"dts-a-1").unwrap();
        fs::write(shapes_dir.join("b.dts"), b"dts-b-1").unwrap();
        fs::write(shapes_dir.join("skin.ifl"), b"tex0.png\n").unwrap();

        let plan = Plan {
            assets: vec![
                asset(Kind::Shape, "data/shapes/a.dts"),
                asset(Kind::Shape, "data/shapes/b.dts"),
            ],
        };

        let run_once = || {
            let tool = CountingShapes {
                converted: std::cell::RefCell::new(Vec::new()),
            };
            let context = Context {
                root: &scratch.0,
                assets: &assets,
                out: &out,
                shapes: &tool,
                movies: &FakeMovies,
                interiors: &FakeInteriors,
                sounds: &NoSounds,
            };
            let entries = produce(&context, &plan).unwrap();
            let converted = tool.converted.borrow().clone();
            (entries, converted)
        };

        // 1. Missing -> both shapes convert; neither is reported as reconverted due to fingerprint change.
        let (entries1, converted1) = run_once();
        assert_eq!(converted1, ["a.dts", "b.dts"]);
        let report1 = crate::report::render(
            &entries1,
            &crate::report::Summary::of(&entries1, 0, Some(0)),
        );
        assert!(!report1.contains("## Reconverted shapes (fingerprint changed)"));

        // 2. Unchanged -> both shapes skip conversion.
        let (entries2, converted2) = run_once();
        assert!(converted2.is_empty(), "expected skip, got {converted2:?}");
        let report2 = crate::report::render(
            &entries2,
            &crate::report::Summary::of(&entries2, 0, Some(0)),
        );
        assert!(!report2.contains("## Reconverted shapes (fingerprint changed)"));

        // 3. Converter source changed -> both shapes reconvert once each and are reported.
        fs::write(conv.join("src").join("gltf.ts"), b"export const v = 2;").unwrap();
        let (entries3, converted3) = run_once();
        assert_eq!(converted3, ["a.dts", "b.dts"]);
        let report3 = crate::report::render(
            &entries3,
            &crate::report::Summary::of(&entries3, 0, Some(0)),
        );
        assert!(report3.contains("## Reconverted shapes (fingerprint changed)"));
        assert!(report3.contains("- `data/shapes/a.dts` -> `data/shapes/a.glb`"));
        assert!(report3.contains("- `data/shapes/b.dts` -> `data/shapes/b.glb`"));

        // 4. Only `a.dts` changed -> only `a.dts` reconverts; `b.dts` skips.
        fs::write(shapes_dir.join("a.dts"), b"dts-a-2").unwrap();
        let (entries4, converted4) = run_once();
        assert_eq!(converted4, ["a.dts"]);
        let report4 = crate::report::render(
            &entries4,
            &crate::report::Summary::of(&entries4, 0, Some(0)),
        );
        assert!(report4.contains("- `data/shapes/a.dts` -> `data/shapes/a.glb`"));
        assert!(!report4.contains("- `data/shapes/b.dts` -> `data/shapes/b.glb`"));

        // 5. Sibling `.ifl` changed -> both shapes in that folder reconvert.
        fs::write(shapes_dir.join("skin.ifl"), b"tex1.png\n").unwrap();
        let (_entries5, converted5) = run_once();
        assert_eq!(converted5, ["a.dts", "b.dts"]);
    }

    /// A layout over a scratch directory holding one script, one language PNG and one base PNG.
    fn hud_layout(scratch: &Scratch, with_token: bool) -> crate::Layout {
        let scripts = scratch.0.join("scripts");
        let assets = scratch.0.join("assets");
        let lang = scratch.0.join("lang");
        fs::create_dir_all(scripts.join("base/client/ui")).unwrap_or_default();
        fs::create_dir_all(assets.join("client/ui")).unwrap_or_default();
        fs::create_dir_all(lang.join("base/client/ui/menu/hud")).unwrap_or_default();
        let gui = if with_token {
            "new GuiControl(a) {\n  bitmap = \"./menu/hud/top\";\n};\n"
        } else {
            "new GuiControl(a) {\n};\n"
        };
        fs::write(scripts.join("base/client/ui/playGui.gui"), gui).unwrap_or_default();
        fs::write(lang.join("base/client/ui/menu/hud/top.png"), png()).unwrap_or_default();
        fs::write(assets.join("client/ui/powerbar.png"), png()).unwrap_or_default();
        crate::Layout {
            root: scratch.0.clone(),
            scripts,
            assets,
            out: scratch.0.join("out"),
            lang,
            missions: Vec::new(),
            weapons: Vec::new(),
            mvp_only: false,
        }
    }

    #[test]
    fn a_hud_image_is_copied_unchanged_from_the_language_copy_and_cited_by_line() {
        let scratch = Scratch::new();
        let layout = hud_layout(&scratch, true);
        let image = crate::hud::HudImage {
            output: "top.png",
            install: "base/client/ui/menu/hud/top.png",
            script: "base/client/ui/playGui.gui",
            token: "./menu/hud/top",
        };
        let entries = crate::hud::produce_images(&layout, &[image]).unwrap_or_default();
        assert_eq!(entries.len(), 1);
        assert_eq!(
            entries.first().map(|e| e.cite.as_str()),
            Some("script:base/client/ui/playGui.gui:2 \"./menu/hud/top\"")
        );
        assert_eq!(entries.first().map(|e| (e.width, e.height)), Some((16, 16)));
        assert_eq!(
            fs::read(layout.out.join("client/ui/hud/top.png")).unwrap_or_default(),
            png()
        );
        let base = crate::hud::HudImage {
            output: "powerbar.png",
            install: "base/client/ui/powerbar.png",
            script: "base/client/ui/playGui.gui",
            token: "./menu/hud/top",
        };
        let from_base = crate::hud::produce_images(&layout, &[base]).unwrap_or_default();
        assert_eq!(
            from_base.first().map(|e| e.source.as_str()),
            Some("base/client/ui/powerbar.png")
        );
    }

    #[test]
    fn a_hud_image_fails_when_the_script_does_not_name_it_or_the_file_is_missing() {
        let scratch = Scratch::new();
        let layout = hud_layout(&scratch, false);
        let image = crate::hud::HudImage {
            output: "top.png",
            install: "base/client/ui/menu/hud/top.png",
            script: "base/client/ui/playGui.gui",
            token: "./menu/hud/top",
        };
        assert!(crate::hud::produce_images(&layout, &[image]).is_err());
        let layout = hud_layout(&scratch, true);
        let gone = crate::hud::HudImage {
            install: "base/client/ui/menu/hud/gone.png",
            ..image
        };
        assert!(crate::hud::produce_images(&layout, &[gone]).is_err());
        let mut broken = hud_layout(&scratch, true);
        broken.lang = scratch.0.join("nolang");
        fs::create_dir_all(broken.assets.join("client/ui/menu/hud")).unwrap_or_default();
        fs::write(
            broken.assets.join("client/ui/menu/hud/top.png"),
            b"not a png",
        )
        .unwrap_or_default();
        assert!(crate::hud::produce_images(&broken, &[image]).is_err());
    }

    #[test]
    fn movie_detail_needs_an_mv_with_its_three_fields() {
        let report = "format: mv\n| Field | Value |\n| transformKeys | 9 |\n| scriptKeys | 5 |\n| durationMs | 38400 |\n";
        assert_eq!(
            movie_detail(report).as_deref(),
            Some("decoded to the last byte, 9 transform keys, 5 script keys, 38400 ms")
        );
        assert_eq!(movie_detail(&report.replace("mv", "ter")), None);
        assert_eq!(movie_detail("## Error\n\nwhat: bad"), None);
    }

    #[test]
    fn lookups_ignore_case_and_try_the_texture_extensions_in_engine_order() {
        let scratch = Scratch::new();
        fs::create_dir_all(scratch.0.join("Data")).unwrap_or_default();
        fs::write(scratch.0.join("Data/Detail1.png"), b"").unwrap_or_default();
        fs::write(scratch.0.join("Data/Detail1.jpg"), b"").unwrap_or_default();
        fs::write(scratch.0.join("Data/Player_SideL.dsq"), b"").unwrap_or_default();
        let found = find_case_insensitive(&scratch.0, "data/player_sidel.dsq").unwrap_or_default();
        assert_eq!(found.as_deref(), Some("Data/Player_SideL.dsq"));
        // `gTexManager.cc:74` tries `.jpg` before `.png`.
        assert_eq!(
            locate(&scratch.0, "data/detail1")
                .unwrap_or_default()
                .as_deref(),
            Some("Data/Detail1.jpg")
        );
        assert_eq!(locate(&scratch.0, "data/nothing").unwrap_or_default(), None);
    }

    #[test]
    #[ignore = "reads the original Ogg file from work/assets (git-ignored)"]
    fn real_ogg_files_decode_when_the_install_copy_exists() {
        let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
        let file = root.join("work/assets/data/sound/weapons/singlecannon_firing.ogg");
        let bytes = fs::read(&file).unwrap_or_else(|e| panic!("{}: {e}", file.display()));
        let info = decode_ogg(&bytes).unwrap_or_else(|e| panic!("{e}"));
        assert_eq!((info.channels, info.sample_rate), (1, 22050));
        let mut truncated = bytes.clone();
        truncated.truncate(bytes.len() / 2);
        assert!(
            decode_ogg(&truncated).is_err()
                || decode_ogg(&truncated).is_ok_and(|i| i.seconds < info.seconds)
        );
    }

    /// `guidedmissile_projectile.wav` (16-bit mono 22050 Hz PCM WAV) encodes deterministically to `.ogg` and decodes
    /// to the end with matching channels, sample rate and duration.
    #[test]
    #[ignore = "reads originals/game/base/data/sound/weapons/guidedmissile_projectile.wav and runs ffmpeg"]
    fn guided_missile_wav_converts_deterministically_to_ogg() {
        let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
        let source =
            root.join("originals/game/base/data/sound/weapons/guidedmissile_projectile.wav");
        let bytes = fs::read(&source).unwrap_or_else(|e| panic!("{}: {e}", source.display()));
        let wav = crate::check::parse_wav_info(&bytes).unwrap_or_else(|e| panic!("{e}"));
        assert_eq!(
            (wav.channels, wav.sample_rate, wav.bits_per_sample),
            (1, 22050, 16)
        );

        let scratch = Scratch::new();
        let assets = scratch.0.join("assets");
        let out_a = scratch.0.join("out_a");
        let out_b = scratch.0.join("out_b");
        fs::create_dir_all(assets.join("data/sound/weapons")).unwrap();
        fs::write(
            assets.join("data/sound/weapons/guidedmissile_projectile.wav"),
            &bytes,
        )
        .unwrap();
        let plan = Plan {
            assets: vec![asset(
                Kind::Sound,
                "data/sound/weapons/guidedmissile_projectile.wav",
            )],
        };
        for out in [&out_a, &out_b] {
            let context = Context {
                root: &scratch.0,
                assets: &assets,
                out,
                shapes: &NoShapes,
                movies: &FakeMovies,
                interiors: &FakeInteriors,
                sounds: &FfmpegSoundTool,
            };
            let entries = produce(&context, &plan).unwrap();
            assert!(matches!(
                entries.first().map(|e| &e.outcome),
                Some(Outcome::Converted { output, .. })
                    if output == "data/sound/weapons/guidedmissile_projectile.ogg"
            ));
        }
        let a = fs::read(out_a.join("data/sound/weapons/guidedmissile_projectile.ogg")).unwrap();
        let b = fs::read(out_b.join("data/sound/weapons/guidedmissile_projectile.ogg")).unwrap();
        assert_eq!(a, b, "WAV -> Ogg output must be byte-identical across runs");
        let ogg = decode_ogg(&a).unwrap();
        assert_eq!((ogg.channels, ogg.sample_rate), (1, 22050));
    }

    /// Normal resolution stages all registered weapon and engineering items (and their dependent helper-spawned
    /// datablocks) from `base/main.cs`, while `with_mvp_only(true)` restricts to the MVP roots.
    #[test]
    fn resolve_stages_registered_weapons_by_default_and_keeps_mvp_only_mode() {
        let scratch = Scratch::new();
        let scripts = scratch.0.join("work/scripts/decompiled");
        let assets = scratch.0.join("work/assets");
        fs::create_dir_all(scripts.join("base/data/missions")).unwrap();
        fs::create_dir_all(scripts.join("base/server")).unwrap();
        fs::create_dir_all(assets.join("data/shapes")).unwrap();
        fs::create_dir_all(assets.join("data/sound")).unwrap();
        fs::write(
            scripts.join("base/data/missions/world_1.mis"),
            "new SimGroup(MissionGroup) {\n};\n",
        )
        .unwrap();
        fs::write(
            scripts.join("base/main.cs"),
            "\
function scanItems() {
  registerItem(\"5\", $ItemType::Weapon, \"SingleCannon\", $Str::D, \"1\", \"50\");
  registerItem(\"8\", $ItemType::Engineering, \"WallPistol\", $Str::D, \"2\", \"0\");
}
",
        )
        .unwrap();
        fs::write(
            scripts.join("base/server/all.cs"),
            "\
datablock PlayerData(Bot01Shape) {
};
datablock ItemData(SingleCannon) {
  shapeFile = \"~/data/shapes/single.dts\";
};
datablock ItemData(BoobyTrap) {
};
datablock ItemData(DoubleDamage) {
};
datablock ItemData(HealthPack) {
};
new AudioProfile(AudioClockEnding) {
  fileName = \"~/data/sound/timeout.ogg\";
};
datablock StaticShapeData(EnergyWall) {
  shapeFile = \"~/data/shapes/wall.dts\";
};
datablock ProjectileData(WallPistolProjectile) {
};
function WallPistolProjectile::onCollision(%this, %obj, %col, %fade, %pos, %normal) {
  %w = new StaticShape() { dataBlock = EnergyWall; };
}
datablock ShapeBaseImageData(WallPistolImage) {
  Projectile = WallPistolProjectile;
};
datablock ItemData(WallPistol) {
  shapeFile = \"~/data/shapes/wallpistol.dts\";
  image = WallPistolImage;
};
",
        )
        .unwrap();

        let layout = crate::Layout::new(&scratch.0, None).unwrap();
        let full = crate::resolve(&layout).unwrap();
        let full_paths: Vec<&str> = full
            .plan
            .assets
            .iter()
            .map(|a| a.install_path.as_str())
            .collect();
        assert!(full_paths.contains(&"base/data/shapes/single.dts"));
        assert!(full_paths.contains(&"base/data/shapes/wallpistol.dts"));
        assert!(full_paths.contains(&"base/data/shapes/wall.dts"));

        let mvp = crate::resolve(&layout.with_mvp_only(true)).unwrap();
        let mvp_paths: Vec<&str> = mvp
            .plan
            .assets
            .iter()
            .map(|a| a.install_path.as_str())
            .collect();
        assert!(mvp_paths.contains(&"base/data/shapes/single.dts"));
        assert!(!mvp_paths.contains(&"base/data/shapes/wallpistol.dts"));
        assert!(!mvp_paths.contains(&"base/data/shapes/wall.dts"));
    }

    /// T-192: `--mission iceland` adds the snow map's terrain textures, sky faces and statics to the plan and
    /// leaves the default plan alone; an unknown mission is refused. Reads `work/`, so it is `#[ignore]`d without it (T-255).
    #[test]
    #[ignore = "reads the original assets and decompiled scripts from work/ (git-ignored)"]
    fn a_second_mission_adds_its_assets_and_the_default_plan_is_unchanged() {
        let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
        let layout = crate::Layout::new(&root, None).unwrap();
        let base = crate::resolve(&layout).unwrap();
        let paths = |resolved: &crate::Resolved| -> Vec<String> {
            resolved
                .plan
                .assets
                .iter()
                .map(|a| a.install_path.to_ascii_lowercase())
                .collect()
        };
        let before = paths(&base);
        let again = crate::resolve(&layout.clone().with_missions(Vec::new())).unwrap();
        assert_eq!(paths(&again), before, "no extra mission, no change");
        let both =
            crate::resolve(&layout.clone().with_missions(vec!["iceland".to_owned()])).unwrap();
        let after = paths(&both);
        for needed in [
            "base/data/textures/snow",
            "base/data/textures/snow_rock",
            "base/data/textures/icecrack",
            "base/data/skies/iceland_01",
            "base/data/skies/sky_iceland.dml",
            "base/data/missions/iceland.ter",
            "base/data/environment/rain",
            "base/data/movies/dirigible8.mv",
        ] {
            assert!(after.iter().any(|p| p == needed), "plan lacks {needed}");
        }
        assert!(
            before.iter().all(|p| after.contains(p)),
            "a world_1 asset dropped"
        );
        assert_eq!(both.statics, base.statics + 3);
        assert_eq!(both.fixture_statics, base.fixture_statics.map(|n| n + 3));
        assert!(crate::resolve(&layout.with_missions(vec!["nowhere".to_owned()])).is_err());
    }
}

/// The water textures are sampled raw by the renderer, so the KTX2 pack keeps their values (T-226).
#[cfg(not(target_arch = "wasm32"))]
#[test]
fn water_textures_are_encoded_raw() {
    use crate::encode_ktx2::is_raw_texture;

    for stem in ["water2", "water_green", "water_brown", "lavapool", "WATER2"] {
        assert!(
            is_raw_texture(&format!("work/assets/data/textures/{stem}.png")),
            "{stem}"
        );
    }
    assert!(!is_raw_texture("work/assets/data/textures/snow.png"));
    assert!(!is_raw_texture("work/assets/data/skies/sky_01.png"));
}
