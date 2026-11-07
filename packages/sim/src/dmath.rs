//! Deterministic transcendental math (T-139, INV-NET-002, INV-NET-006).
//!
//! `f32::sin` and its relatives call the platform's libm: glibc, the macOS system library or the Windows CRT natively,
//! and the `compiler_builtins` port of musl's libm on `wasm32`. They may differ in the last bit (T-135 found a native
//! against `.wasm` divergence at tick 3 980 of the real world). Every sim function that is not exactly rounded by IEEE
//! 754 goes through this module instead, which calls the pure-Rust [`libm`] crate (a port of musl's libm; the same
//! algorithms `wasm32` std already links, so browser results do not change). `sqrt`, `floor`, `ceil`, `round`,
//! `abs`, `mul_add` and the four basic operations are correctly rounded by IEEE 754 and stay as they are. The
//! `clippy.toml` of this crate (and of `botzin-dts-collision`) rejects the platform methods listed here.

/// Sine of `x` radians, `f32`.
#[must_use]
pub fn sinf(x: f32) -> f32 {
    libm::sinf(x)
}

/// Cosine of `x` radians, `f32`.
#[must_use]
pub fn cosf(x: f32) -> f32 {
    libm::cosf(x)
}

/// `(sin, cos)` of `x` radians, `f32` (each computed on its own, as `f32::sin_cos` does).
#[must_use]
pub fn sin_cosf(x: f32) -> (f32, f32) {
    (libm::sinf(x), libm::cosf(x))
}

/// Sine of `x` radians, `f64`.
#[must_use]
pub fn sin(x: f64) -> f64 {
    libm::sin(x)
}

/// Cosine of `x` radians, `f64`.
#[must_use]
pub fn cos(x: f64) -> f64 {
    libm::cos(x)
}

/// `(sin, cos)` of `x` radians, `f64`.
#[must_use]
pub fn sin_cos(x: f64) -> (f64, f64) {
    (libm::sin(x), libm::cos(x))
}

/// Arc cosine of `x`, `f64`.
#[must_use]
pub fn acos(x: f64) -> f64 {
    libm::acos(x)
}

/// Arc sine of `x`, `f32`.
#[must_use]
pub fn asinf(x: f32) -> f32 {
    libm::asinf(x)
}

/// Four-quadrant arc tangent of `y / x`, `f32`.
#[must_use]
pub fn atan2f(y: f32, x: f32) -> f32 {
    libm::atan2f(y, x)
}

/// `sqrt(x * x + y * y)` without undue overflow, `f32`.
#[must_use]
pub fn hypotf(x: f32, y: f32) -> f32 {
    libm::hypotf(x, y)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Known values: the functions agree with the exact results where those are representable.
    #[test]
    fn exact_points() {
        assert_eq!(sinf(0.0), 0.0);
        assert_eq!(cosf(0.0), 1.0);
        assert_eq!(sin_cos(0.0), (0.0, 1.0));
        assert_eq!(acos(1.0), 0.0);
        assert_eq!(hypotf(3.0, 4.0), 5.0);
        assert_eq!(atan2f(0.0, 1.0), 0.0);
        assert_eq!(asinf(0.0), 0.0);
        assert_eq!(sinf(0.5).to_bits(), libm::sinf(0.5).to_bits());
    }

    /// No source file of the sim-side crates calls a platform-libm method (a text check, so it holds on every
    /// target and survives a clippy configuration change; the clippy `disallowed-methods` list is the second net).
    #[test]
    fn sim_side_sources_avoid_platform_libm() {
        const METHODS: [&str; 16] = [
            ".sin(",
            ".cos(",
            ".tan(",
            ".asin(",
            ".acos(",
            ".atan(",
            ".atan2(",
            ".sin_cos(",
            ".hypot(",
            ".powf(",
            ".powi(",
            ".exp(",
            ".ln(",
            ".to_radians(",
            ".to_degrees(",
            ".cbrt(",
        ];
        let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("..");
        let mut found = Vec::new();
        for dir in ["sim/src", "sim/tests", "dts-collision/src"] {
            let mut stack = vec![root.join(dir)];
            while let Some(path) = stack.pop() {
                let Ok(entries) = std::fs::read_dir(&path) else {
                    continue;
                };
                for entry in entries.flatten() {
                    let p = entry.path();
                    if p.is_dir() {
                        stack.push(p);
                    } else if p.extension().is_some_and(|e| e == "rs") && !p.ends_with("dmath.rs") {
                        let text = std::fs::read_to_string(&p).unwrap_or_default();
                        for (n, line) in text.lines().enumerate() {
                            let code = line.split("//").next().unwrap_or("");
                            if METHODS.iter().any(|m| code.contains(m)) {
                                found.push(format!("{}:{}", p.display(), n + 1));
                            }
                        }
                    }
                }
            }
        }
        assert!(found.is_empty(), "platform libm used: {found:?}");
    }
}
