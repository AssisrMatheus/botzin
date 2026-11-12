//! Tests on a synthetic one-quad interior.

use botzin_dif::{Bounds, BspNode, Interior, InteriorResource, Sphere, Surface, TexGen};

use crate::{
    convert::{Texture, convert},
    verify::{read_scalar_attribute, read_surfaces},
};

/// A detail level with one quad surface (and one two-vertex degenerate surface) on the z = 0 plane.
fn quad_resource() -> InteriorResource {
    let surface = |start, count| Surface {
        winding_start: start,
        winding_count: count,
        plane_index: 0,
        texture_index: 0,
        tex_gen_index: 0,
        surface_flags: 0,
        fan_mask: 0xF,
        lm_tex_gen: TexGen {
            plane_x: [0.0; 4],
            plane_y: [0.0; 4],
        },
        light_count: 0,
        light_state_info_start: 0,
        map_offset_x: 0,
        map_offset_y: 0,
        map_size_x: 0,
        map_size_y: 0,
    };
    let level = Interior {
        detail_level: 0,
        min_pixels: 250,
        bounding_box: Bounds {
            min: [0.0; 3],
            max: [1.0; 3],
        },
        bounding_sphere: Sphere {
            center: [0.0; 3],
            radius: 1.0,
        },
        has_alarm_state: false,
        num_light_state_entries: 0,
        planes: vec![[0.0, 0.0, 1.0, 0.0]],
        points: vec![
            [0.0, 0.0, 0.0],
            [1.0, 0.0, 0.0],
            [0.0, 1.0, 0.0],
            [1.0, 1.0, 0.0],
        ],
        point_visibility: vec![],
        tex_gen_eqs: vec![TexGen {
            plane_x: [1.0, 0.0, 0.0, 0.0],
            plane_y: [0.0, 1.0, 0.0, 0.0],
        }],
        bsp_nodes: vec![BspNode {
            plane_index: 0,
            front_index: 0,
            back_index: 0,
        }],
        bsp_solid_leaves: vec![],
        materials: vec!["wall".to_owned()],
        windings: vec![0, 1, 2, 3, 0, 1],
        winding_indices: vec![],
        zones: vec![],
        zone_surfaces: vec![],
        zone_portal_list: vec![],
        portals: vec![],
        surfaces: vec![surface(0, 4), surface(4, 2)],
        normal_lmap_indices: vec![],
        alarm_lmap_indices: vec![],
        null_surfaces: vec![],
        lightmaps: vec![],
        lightmap_keep: vec![],
        solid_leaf_surfaces: vec![],
        animated_lights: vec![],
        light_states: vec![],
        state_data: vec![],
        state_data_buffer: vec![],
        state_data_flags: 0,
        name_buffer: vec![],
        sub_objects: vec![],
        convex_hulls: vec![],
        convex_hull_emit_strings: vec![],
        hull_indices: vec![],
        hull_plane_indices: vec![],
        hull_emit_string_indices: vec![],
        hull_surface_indices: vec![],
        poly_list_planes: vec![],
        poly_list_points: vec![],
        poly_list_strings: vec![],
        coord_bins: vec![],
        coord_bin_indices: vec![],
        coord_bin_mode: 0,
        base_ambient: [0; 4],
        alarm_ambient: [0; 4],
        lightmap_border_size: None,
    };
    InteriorResource {
        preview_png: None,
        detail_levels: vec![level],
        sub_objects: vec![],
        triggers: vec![],
        path_followers: vec![],
        force_fields: vec![],
        ai_special_nodes: vec![],
        vehicle_collision: None,
        game_entities: vec![],
    }
}

/// A quad becomes two triangles, the degenerate surface is counted but not written, and the surface count reads
/// back from the file.
#[test]
fn quad_converts_and_counts_read_back() {
    let converted = convert(&quad_resource(), "quad", &|_| None).expect("converts");
    assert_eq!(converted.surfaces, 2);
    assert_eq!(converted.degenerate, 1);
    assert_eq!(converted.triangles, 2);
    let read = read_surfaces(&converted.glb).expect("reads back");
    assert_eq!(read.distinct + read.degenerate, read.recorded);
    assert_eq!(read.distinct, 1);
}

/// Every vertex carries the winding-list index it was read from (T-288). The quad's strip slots 0, 1, 2, 3 give the polygon
/// order 0, 1, 3, 2; this polygon runs counter-clockwise about its normal, so it is one of the exceptions the converter
/// does not reverse, and the slots follow the vertices in that order.
#[test]
fn vertices_carry_their_winding_list_index() {
    let converted = convert(&quad_resource(), "quad", &|_| None).expect("converts");
    assert_eq!(converted.exceptions, 1);
    let winding = read_scalar_attribute(&converted.glb, "_WINDING").expect("reads back");
    let surface = read_scalar_attribute(&converted.glb, "_SURFACE").expect("reads back");
    assert_eq!(surface, vec![0.0; 4]);
    assert_eq!(winding, vec![0.0, 1.0, 3.0, 2.0]);
}

/// A polygon clockwise about its normal is reversed, and its winding indices are reversed with it.
#[test]
fn reversed_polygons_reverse_their_winding_indices() {
    let mut resource = quad_resource();
    resource.detail_levels[0].planes = vec![[0.0, 0.0, -1.0, 0.0]];
    let converted = convert(&resource, "quad", &|_| None).expect("converts");
    assert_eq!(converted.exceptions, 0);
    let winding = read_scalar_attribute(&converted.glb, "_WINDING").expect("reads back");
    assert_eq!(winding, vec![2.0, 3.0, 1.0, 0.0]);
}

/// A found texture is embedded and the material reports it.
#[test]
fn texture_is_embedded_when_found() {
    let texture = |name: &str| {
        (name == "wall").then(|| Texture {
            mime: "image/png",
            bytes: vec![1, 2, 3, 4, 5],
        })
    };
    let converted = convert(&quad_resource(), "quad", &texture).expect("converts");
    assert_eq!(converted.materials, vec![("wall".to_owned(), true)]);
    assert!(converted.glb.windows(5).any(|w| w == [1, 2, 3, 4, 5]));
}

/// A corrupt container is refused rather than counted.
#[test]
fn bad_magic_is_refused() {
    assert!(read_surfaces(b"nope").is_err());
}
