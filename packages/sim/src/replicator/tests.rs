//! Pins `fxShapeReplicator::CreateShapes` (`bin:0x4f9f90`) against `work/t-230/rule.py`, an independent worked example of
//! the rule written from the disassembly, over a synthetic ground, and checks the structure of the rule (retries, the
//! surface flags, the draw order) on grounds that count what they are asked.

use std::cell::Cell;

use botzin_dts_collision::StaticObject;
use botzin_game_schema::content::ShapeReplicator;

use super::{Ground, GroundHit, Random, Replica, Surface, flatten, place};
use crate::world::WorldHit;

/// `deadcolony.mis`'s `rocks` (`:365-397` of the decompiled mission): 100 `rock1.dts`, `Interactions 1`, no alignment.
fn rocks() -> ShapeReplicator {
    ShapeReplicator {
        name: Some("rocks".to_owned()),
        shape: "Rocks/Rock1/rock1.dts".to_owned(),
        position: [155.93, -105.183, 103.521],
        rotation: [1.0, 0.0, 0.0, 0.0],
        seed: 1_376_312_589,
        shape_count: 100,
        shape_retries: 100,
        inner_radius: [0, 0],
        outer_radius: [200, 200],
        allow_on_terrain: true,
        allow_on_interiors: false,
        allow_on_statics: false,
        allow_on_water: false,
        allow_water_surface: false,
        align_to_terrain: false,
        interactions: true,
        allowed_terrain_slope: 10,
        terrain_alignment: [1.0, 1.0, 1.0],
        fix_shape_aspect: false,
        shape_scale_min: [0.2, 0.2, 0.2],
        shape_scale_max: [1.0, 1.0, 1.0],
        shape_rotate_min: [0.0, 0.0, 0.0],
        shape_rotate_max: [180.0, 180.0, 180.0],
        offset_z: -1,
        hide_replications: false,
        statics_before: 0,
        interiors_before: 0,
    }
}

/// `deadcolony.mis`'s `LittleRocks` (`:398-430`): 70 `little_rocks.dts`, aligned to the terrain, no `Interactions`.
fn little_rocks() -> ShapeReplicator {
    ShapeReplicator {
        name: Some("LittleRocks".to_owned()),
        shape: "Rocks/Little_Rocks/little_rocks.dts".to_owned(),
        shape_count: 70,
        align_to_terrain: true,
        interactions: false,
        shape_scale_min: [1.0; 3],
        shape_scale_max: [1.0; 3],
        offset_z: 0,
        ..rocks()
    }
}

/// The synthetic ground of `rule.py`: a hit at `(x, y)` has `z = 100 + 0.01 x` and the normal `(0.6, 0, 0.8)` when
/// `x < 120`, else `(0, 0, 1)`. Counts the casts and the shapes registered.
struct Synthetic {
    /// The surface every hit reports.
    surface: Surface,
    /// Whether a ray hits at all.
    hits: bool,
    /// Casts made.
    casts: Cell<usize>,
    /// Shapes registered.
    added: usize,
}

impl Synthetic {
    /// A terrain that always answers.
    const fn terrain() -> Self {
        Self {
            surface: Surface::Terrain,
            hits: true,
            casts: Cell::new(0),
            added: 0,
        }
    }
}

impl Ground for Synthetic {
    #[expect(
        clippy::cast_possible_truncation,
        reason = "rule.py rounds the height to f32 the same way"
    )]
    fn cast(
        &self,
        from: [f32; 3],
        _to: [f32; 3],
        _pending: Option<&StaticObject>,
    ) -> Option<GroundHit> {
        self.casts.set(self.casts.get() + 1);
        if !self.hits {
            return None;
        }
        let [x, y, _] = from;
        let normal = if x < 120.0 {
            [0.6, 0.0, 0.8]
        } else {
            [0.0, 0.0, 1.0]
        };

        Some(GroundHit {
            surface: self.surface,
            hit: WorldHit {
                t: 0.5,
                point: [x, y, (100.0_f64 + 0.01 * f64::from(x)) as f32],
                normal,
            },
        })
    }

    fn add(&mut self, _object: StaticObject) {
        self.added += 1;
    }
}

/// Asserts a replica against `rule.py`'s output: position within `5e-4`, matrix within `1e-5`, scale within `1e-6`.
fn assert_replica(replica: &Replica, position: [f32; 3], rows: [[f32; 3]; 3], scale: [f32; 3]) {
    for (got, want) in replica.position().iter().zip(position) {
        assert!(
            (got - want).abs() < 5e-4,
            "position {:?} against {position:?}",
            replica.position()
        );
    }
    for (row, want) in replica.object_to_world.iter().zip(rows) {
        for (got, want) in row.iter().zip(want) {
            assert!(
                (got - want).abs() < 1e-5,
                "matrix {:?} against {rows:?}",
                replica.object_to_world
            );
        }
    }
    for (got, want) in replica.scale.iter().zip(scale) {
        assert!(
            (got - want).abs() < 1e-6,
            "scale {:?} against {scale:?}",
            replica.scale
        );
    }
}

/// Park and Miller's published sequence from seed 1 (the generator of `bin:0x5aacb0`), and the draw's scaling.
#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
fn the_generator_is_park_and_miller() {
    let mut random = Random(1);

    for want in [
        16_807,
        282_475_249,
        1_622_650_073,
        984_943_658,
        1_144_108_930,
    ] {
        assert_eq!(random.integer(), want);
    }
    let mut random = Random(1);

    assert_eq!(random.unit().to_bits(), expected_first_unit().to_bits());
}

/// The first draw from seed 1 as the executable stores it: `16807 * 2^-31` as `f32`.
#[expect(
    clippy::cast_possible_truncation,
    reason = "the executable stores each draw as f32"
)]
fn expected_first_unit() -> f32 {
    (16_807.0_f64 / 2_147_483_648.0) as f32
}

/// `rocks`: the first, second, third and 51st shapes, and the count (every shape finds a position on this ground).
#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
fn rocks_match_the_worked_example() {
    let mut ground = Synthetic::terrain();
    let replicas = place(&rocks(), None, &mut ground);

    assert_eq!(replicas.len(), 100);
    assert_eq!(ground.added, 0, "no collision shape, nothing registered");
    assert_replica(
        &replicas[0],
        [154.313_1, 44.930_49, 100.543_13],
        [
            [-0.366_786_4, 0.369_426_16, -0.853_810_4],
            [-0.916_366_1, 0.014_809_98, 0.400_067_46],
            [0.160_440_34, 0.929_142_1, 0.333_097_4],
        ],
        [0.632_536_6, 0.243_030_43, 0.212_305_93],
    );
    assert_replica(
        &replicas[1],
        [195.011_89, -134.380_19, 100.950_12],
        [
            [0.859_363_1, -0.180_976_76, -0.478_270_37],
            [-0.505_173_4, -0.445_566_1, -0.739_101_3],
            [-0.079_340_9, 0.876_765_8, -0.474_327_68],
        ],
        [0.586_334_5, 0.524_083_73, 0.675_894_74],
    );
    assert_replica(
        &replicas[2],
        [311.295_93, -114.920_94, 102.112_96],
        [
            [-0.831_194_16, 0.551_812_9, -0.067_963_74],
            [0.475_856_66, 0.769_289_6, 0.426_326_1],
            [0.287_536_02, 0.322_018_7, -0.902_012_9],
        ],
        [0.998_184_1, 0.879_927_3, 0.538_003_56],
    );
    assert_replica(
        &replicas[50],
        [262.225_68, -227.518_81, 101.622_25],
        [
            [-0.990_029_6, -0.140_472_43, -0.010_429_269],
            [-0.032_526_166, 0.155_943_65, 0.987_230_24],
            [-0.137_052_27, 0.977_726_44, -0.158_957_78],
        ],
        [0.399_584_47, 0.216_526_02, 0.352_717_2],
    );
}

/// `LittleRocks` (`AlignToTerrain`): no rotation is drawn, the euler angles are the normal times the alignment, and a
/// level hit gives the same matrix for every shape.
#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
fn aligned_shapes_take_their_rotation_from_the_normal() {
    let mut ground = Synthetic::terrain();
    let replicas = place(&little_rocks(), None, &mut ground);
    let level = [
        [0.540_302_3, -0.841_471, 0.0],
        [0.841_471, 0.540_302_3, 0.0],
        [0.0, 0.0, 1.0],
    ];

    assert_eq!(replicas.len(), 70);
    assert_replica(
        &replicas[0],
        [154.313_1, 44.930_49, 101.543_13],
        level,
        [1.0; 3],
    );
    assert_replica(
        &replicas[1],
        [263.559_48, -104.144_89, 102.635_6],
        level,
        [1.0; 3],
    );
    assert_replica(
        &replicas[69],
        [329.430_45, -134.895_77, 103.294_304],
        level,
        [1.0; 3],
    );
}

/// A ground that never answers makes every shape spend its `ShapeRetries` casts and place nothing.
#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
fn a_shape_that_finds_nothing_costs_its_retries() {
    let mut ground = Synthetic {
        hits: false,
        ..Synthetic::terrain()
    };

    assert_eq!(place(&rocks(), None, &mut ground).len(), 0);
    assert_eq!(ground.casts.get(), 100 * 100);
}

/// `AllowOn*` refuses the surface kind it names: a `TSStatic` hit places nothing unless `AllowOnStatics`, an interior
/// hit nothing unless `AllowOnInteriors`; a replicator with no `AllowOn*` flag does nothing at all, nor does a hidden one.
#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
fn the_surface_flags_decide_what_is_accepted() {
    for (surface, flag) in [(Surface::Static, 0), (Surface::Interior, 1)] {
        let mut ground = Synthetic {
            surface,
            ..Synthetic::terrain()
        };
        let mut fields = rocks();

        assert_eq!(place(&fields, None, &mut ground).len(), 0);
        if flag == 0 {
            fields.allow_on_statics = true;
        } else {
            fields.allow_on_interiors = true;
        }
        assert_eq!(place(&fields, None, &mut ground).len(), 100);
    }
    let mut ground = Synthetic::terrain();
    let mut fields = rocks();

    fields.hide_replications = true;
    assert_eq!(place(&fields, None, &mut ground).len(), 0);
    fields.hide_replications = false;
    fields.allow_on_terrain = false;
    assert_eq!(place(&fields, None, &mut ground).len(), 0);
    assert_eq!(
        ground.casts.get(),
        0,
        "nothing is cast when nothing is allowed"
    );
}

/// The slope test uses `sin(deg2rad(90 - slope))`: a steeper allowed slope lets the tilted half of the ground in, so
/// more first tries pass and the shapes land elsewhere.
#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
fn the_slope_limit_is_the_sine_of_the_complement() {
    let mut strict = rocks();
    let mut loose = rocks();

    strict.allowed_terrain_slope = 10;
    // The tilted normal's z is 0.8 = sin(53.13 degrees): a slope of 37 degrees would let it in, 36 does not.
    loose.allowed_terrain_slope = 37;
    let from_strict = place(&strict, None, &mut Synthetic::terrain());
    let from_loose = place(&loose, None, &mut Synthetic::terrain());

    assert!(
        from_strict
            .iter()
            .all(|replica| replica.position()[0] >= 120.0)
    );
    assert!(
        from_loose
            .iter()
            .any(|replica| replica.position()[0] < 120.0)
    );
    loose.allowed_terrain_slope = 36;
    assert!(
        place(&loose, None, &mut Synthetic::terrain())
            .iter()
            .all(|replica| replica.position()[0] >= 120.0)
    );
}

/// `FixShapeAspect` draws one scale for all three axes.
#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
fn a_fixed_aspect_repeats_the_first_scale() {
    let mut fields = rocks();

    fields.fix_shape_aspect = true;
    let replicas = place(&fields, None, &mut Synthetic::terrain());

    assert_eq!(replicas.len(), 100);
    for replica in &replicas {
        assert_eq!(replica.scale[0].to_bits(), replica.scale[1].to_bits());
        assert_eq!(replica.scale[0].to_bits(), replica.scale[2].to_bits());
    }
}

/// The shell's flat record: the replicator's index, the matrix rows, the scale and a zero.
#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
fn the_flat_record_lists_index_matrix_scale() {
    let replica = Replica {
        object_to_world: [
            [1.0, 2.0, 3.0, 4.0],
            [5.0, 6.0, 7.0, 8.0],
            [9.0, 10.0, 11.0, 12.0],
        ],
        scale: [0.5, 0.25, 2.0],
    };
    let floats = flatten(&[Vec::new(), vec![replica]]);

    assert_eq!(
        floats,
        [
            1.0, 1.0, 2.0, 3.0, 4.0, 5.0, 6.0, 7.0, 8.0, 9.0, 10.0, 11.0, 12.0, 0.5, 0.25, 2.0, 0.0
        ]
    );
    assert_eq!(floats.len(), super::REPLICA_FLOATS);
}
