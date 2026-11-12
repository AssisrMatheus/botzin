//! Lightmap pages of a detail level and the atlas the renderer samples them from (T-270).
//!
//! The original binds one lightmap page per surface (`bin:0x598aa0`, stock `Interior::renderARB`: the page is
//! `mNormalLMapIndices[surface]`) and computes the page coordinate of a point as `(planeX . p + dX, planeY . p + dY)`
//! over the surface's `mLMTexGenEQs` entry, a fraction of the page (stock `rebuildVertexColors` multiplies it by the
//! page's width and height and asserts the texel stays inside the page). The renderer draws a whole interior with one
//! texture per instance, so the pages of a detail level are stacked into one atlas and the page coordinate is mapped
//! into it. The layout is a pure function of the page sizes, so every instance of one `.dif` shares it and the
//! converted model can carry the coordinates while each instance supplies only its atlas image.

use crate::{error::DifError, interior::Interior};

/// Where one page sits in the atlas, in texels.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PageRect {
    /// Left edge.
    pub x: u32,
    /// Top edge (row 0 is the page's first row).
    pub y: u32,
    /// Page width.
    pub width: u32,
    /// Page height.
    pub height: u32,
}

/// The pages of one detail level stacked top to bottom, left aligned.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Atlas {
    /// One rectangle per page, in page-index order.
    pub pages: Vec<PageRect>,
    /// Atlas width: the widest page.
    pub width: u32,
    /// Atlas height: the sum of the page heights.
    pub height: u32,
}

/// The width and height in the header of an embedded PNG, or `None` if it is too short or not a PNG.
#[must_use]
pub fn png_size(png: &[u8]) -> Option<(u32, u32)> {
    const SIGNATURE: &[u8] = b"\x89PNG\r\n\x1a\n";
    if png.get(..SIGNATURE.len())? != SIGNATURE || png.get(12..16)? != b"IHDR" {
        return None;
    }
    let word = |at: usize| -> Option<u32> {
        Some(u32::from_be_bytes(
            png.get(at..at.checked_add(4)?)?.try_into().ok()?,
        ))
    };
    Some((word(16)?, word(20)?))
}

/// Stacks pages of the given `(width, height)` sizes into an [`Atlas`]; `None` for no page or a zero-sized one.
#[must_use]
pub fn atlas_layout(sizes: &[(u32, u32)]) -> Option<Atlas> {
    if sizes.is_empty() {
        return None;
    }
    let mut pages = Vec::with_capacity(sizes.len());
    let mut width = 0_u32;
    let mut height = 0_u32;
    for &(w, h) in sizes {
        if w == 0 || h == 0 {
            return None;
        }
        pages.push(PageRect {
            x: 0,
            y: height,
            width: w,
            height: h,
        });
        width = width.max(w);
        height = height.checked_add(h)?;
    }
    Some(Atlas {
        pages,
        width,
        height,
    })
}

impl Interior {
    /// The sizes of this detail level's embedded lightmap pages, read from the PNG headers.
    ///
    /// # Errors
    /// [`DifError::Png`] when a page is not a PNG.
    pub fn lightmap_sizes(&self) -> Result<Vec<(u32, u32)>, DifError> {
        self.lightmaps
            .iter()
            .map(|png| {
                png_size(png).ok_or(DifError::Png {
                    offset: 0,
                    reason: "lightmap page header",
                })
            })
            .collect()
    }

    /// The atlas of this detail level's lightmap pages; `None` when it has none.
    ///
    /// # Errors
    /// [`DifError::Png`] when a page is not a PNG.
    pub fn lightmap_atlas(&self) -> Result<Option<Atlas>, DifError> {
        Ok(atlas_layout(&self.lightmap_sizes()?))
    }

    /// The atlas coordinate (fractions of the atlas, row 0 at 0) of `point` on `surface`: the page coordinate
    /// `(planeX . p + dX, planeY . p + dY)` of the surface's lightmap texgen, mapped into the surface's page.
    ///
    /// # Errors
    /// [`DifError::Index`] when the surface, its page index, the page or the point is out of range.
    pub fn lightmap_coordinate(
        &self,
        atlas: &Atlas,
        surface: usize,
        point: u32,
    ) -> Result<[f32; 2], DifError> {
        let index_error =
            |what: &'static str, index: usize, len: usize| DifError::Index { what, index, len };
        let s = self
            .surfaces
            .get(surface)
            .ok_or_else(|| index_error("surface", surface, self.surfaces.len()))?;
        let page_index = self
            .normal_lmap_indices
            .get(surface)
            .map(|page| usize::from(*page))
            .ok_or_else(|| {
                index_error("lightmap index", surface, self.normal_lmap_indices.len())
            })?;
        let page = atlas
            .pages
            .get(page_index)
            .ok_or_else(|| index_error("lightmap page", page_index, atlas.pages.len()))?;
        let p = self
            .points
            .get(usize::try_from(point).unwrap_or(usize::MAX))
            .ok_or_else(|| {
                index_error(
                    "point",
                    usize::try_from(point).unwrap_or(usize::MAX),
                    self.points.len(),
                )
            })?;
        let dot = |plane: &[f32; 4]| plane[0] * p[0] + plane[1] * p[1] + plane[2] * p[2] + plane[3];
        let (u, v) = (dot(&s.lm_tex_gen.plane_x), dot(&s.lm_tex_gen.plane_y));
        #[expect(
            clippy::cast_precision_loss,
            reason = "atlas sides and offsets are at most a few thousand texels"
        )]
        let to_atlas = |fraction: f32, origin: u32, size: u32, total: u32| {
            fraction.mul_add(size as f32, origin as f32) / total as f32
        };
        Ok([
            to_atlas(u, page.x, page.width, atlas.width),
            to_atlas(v, page.y, page.height, atlas.height),
        ])
    }
}

#[cfg(test)]
mod tests {
    //! Tests of the atlas layout.

    use super::{Atlas, PageRect, atlas_layout, png_size};

    /// Pages stack top to bottom, the atlas is as wide as the widest page and as tall as all of them.
    #[test]
    fn pages_stack_vertically() {
        let atlas = atlas_layout(&[(256, 256), (128, 256), (256, 128)]);
        assert!(atlas.is_some());
        let atlas = atlas.unwrap_or(Atlas {
            pages: vec![],
            width: 0,
            height: 0,
        });
        assert_eq!((atlas.width, atlas.height), (256, 640));
        assert_eq!(
            atlas.pages,
            vec![
                PageRect {
                    x: 0,
                    y: 0,
                    width: 256,
                    height: 256
                },
                PageRect {
                    x: 0,
                    y: 256,
                    width: 128,
                    height: 256
                },
                PageRect {
                    x: 0,
                    y: 512,
                    width: 256,
                    height: 128
                },
            ]
        );
        assert!(atlas_layout(&[]).is_none());
        assert!(atlas_layout(&[(0, 4)]).is_none());
    }

    /// The size comes from the IHDR; other bytes give `None`.
    #[test]
    fn reads_the_png_header_size() {
        let mut png = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR".to_vec();
        png.extend(256_u32.to_be_bytes());
        png.extend(128_u32.to_be_bytes());
        assert_eq!(png_size(&png), Some((256, 128)));
        assert_eq!(png_size(b"nope"), None);
    }
}
