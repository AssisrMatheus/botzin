//! Small `f32` vector and affine-matrix helpers with the operation order of Torque's `Point3F` and `MatrixF`
//! (`math/mPoint.h`, `math/mMatrix.h`): matrices are row-major, `M * p` treats `p` as a column with `w = 1`.

/// A point or vector.
pub type Vec3 = [f32; 3];

/// A 3 x 4 affine matrix, row-major: three rows of `[m0, m1, m2, translation]`.
pub(crate) type Affine = [[f32; 4]; 3];

/// The identity transform.
pub(crate) const IDENTITY: Affine = [
    [1.0, 0.0, 0.0, 0.0],
    [0.0, 1.0, 0.0, 0.0],
    [0.0, 0.0, 1.0, 0.0],
];

/// `a - b`.
#[must_use]
pub(crate) fn sub(a: Vec3, b: Vec3) -> Vec3 {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}

/// `mDot`.
#[must_use]
pub(crate) fn dot(a: Vec3, b: Vec3) -> f32 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

/// `mCross(a, b)`.
#[must_use]
pub(crate) fn cross(a: Vec3, b: Vec3) -> Vec3 {
    [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    ]
}

/// `Point3F::normalize`: scales by `1 / sqrt(x*x + y*y + z*z)`.
#[must_use]
pub(crate) fn normalize(v: Vec3) -> Vec3 {
    let factor = 1.0 / dot(v, v).sqrt();

    [v[0] * factor, v[1] * factor, v[2] * factor]
}

/// `MatrixF::mulP`: `M * (p, 1)`.
#[must_use]
pub(crate) fn mul_point(m: &Affine, p: Vec3) -> Vec3 {
    let row = |r: &[f32; 4]| r[0] * p[0] + r[1] * p[1] + r[2] * p[2] + r[3];

    [row(&m[0]), row(&m[1]), row(&m[2])]
}

/// `MatrixF::mulV`: `M * (v, 0)`.
#[must_use]
pub(crate) fn mul_vector(m: &Affine, v: Vec3) -> Vec3 {
    let row = |r: &[f32; 4]| r[0] * v[0] + r[1] * v[1] + r[2] * v[2];

    [row(&m[0]), row(&m[1]), row(&m[2])]
}

/// `a * b` for affine matrices (`MatrixF::mul(a, b)`).
#[must_use]
pub(crate) fn mul(a: &Affine, b: &Affine) -> Affine {
    let mut out = IDENTITY;

    for (row, out_row) in out.iter_mut().enumerate() {
        let a_row = a.get(row).copied().unwrap_or([0.0; 4]);

        for (col, cell) in out_row.iter_mut().enumerate() {
            let mut sum = 0.0;

            for (k, a_value) in a_row.iter().take(3).enumerate() {
                sum += a_value * b.get(k).and_then(|r| r.get(col)).copied().unwrap_or(0.0);
            }
            if col == 3 {
                sum += a_row[3];
            }
            *cell = sum;
        }
    }
    out
}

/// The inverse of an affine matrix (`MatrixF::inverse` for an affine matrix), or `None` when the 3 x 3 part is
/// singular.
#[must_use]
pub(crate) fn inverse(m: &Affine) -> Option<Affine> {
    let [r0, r1, r2] = *m;
    let det = r0[0] * (r1[1] * r2[2] - r1[2] * r2[1]) - r0[1] * (r1[0] * r2[2] - r1[2] * r2[0])
        + r0[2] * (r1[0] * r2[1] - r1[1] * r2[0]);

    if det == 0.0 || !det.is_finite() {
        return None;
    }
    let scale = 1.0 / det;
    // Rows of the inverse of the 3 x 3 part (the adjugate over the determinant).
    let rows = [
        [
            (r1[1] * r2[2] - r1[2] * r2[1]) * scale,
            (r0[2] * r2[1] - r0[1] * r2[2]) * scale,
            (r0[1] * r1[2] - r0[2] * r1[1]) * scale,
        ],
        [
            (r1[2] * r2[0] - r1[0] * r2[2]) * scale,
            (r0[0] * r2[2] - r0[2] * r2[0]) * scale,
            (r0[2] * r1[0] - r0[0] * r1[2]) * scale,
        ],
        [
            (r1[0] * r2[1] - r1[1] * r2[0]) * scale,
            (r0[1] * r2[0] - r0[0] * r2[1]) * scale,
            (r0[0] * r1[1] - r0[1] * r1[0]) * scale,
        ],
    ];
    let shift = [r0[3], r1[3], r2[3]];
    let moved = |row: &[f32; 3]| -(row[0] * shift[0] + row[1] * shift[1] + row[2] * shift[2]);

    Some(core::array::from_fn(|index| {
        let row = rows.get(index).copied().unwrap_or([0.0; 3]);

        [row[0], row[1], row[2], moved(&row)]
    }))
}

/// `QuatF::setMatrix` (`math/mQuat.cc`, `m_quatF_set_matF_C` in `math/mMath_C.cc`): the rotation matrix of the
/// quaternion `(x, y, z, w)`, identity when the vector part is tiny. Torque's matrix for a quaternion is the
/// transpose of the usual column-vector rotation, so a positive angle about +Z turns clockwise seen from above.
#[must_use]
pub(crate) fn quat_matrix(x: f32, y: f32, z: f32, w: f32) -> Affine {
    if x * x + y * y + z * z < 10E-20 {
        return IDENTITY;
    }
    let (xs, ys, zs) = (x * 2.0, y * 2.0, z * 2.0);
    let (wx, wy, wz) = (w * xs, w * ys, w * zs);
    let (xx, xy, xz) = (x * xs, x * ys, x * zs);
    let (yy, yz, zz) = (y * ys, y * zs, z * zs);

    [
        [1.0 - (yy + zz), xy + wz, xz - wy, 0.0],
        [xy - wz, 1.0 - (xx + zz), yz + wx, 0.0],
        [xz + wy, yz - wx, 1.0 - (xx + yy), 0.0],
    ]
}
