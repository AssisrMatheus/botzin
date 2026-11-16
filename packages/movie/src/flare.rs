//! The animation of the mission's `fxSunLight`, the sun's lens flare.
//!
//! `fxSunLight` is stock Torque 1.4 (`vendor/tge14/$HWNDPARENT/engine/game/fx/fxSunLight.cc`) and Botzin's binary
//! contains the same class: the source path string `..\engine\game\fx\fxSunLight.cc` (`bin:0x72eb00`), the message
//! `fxSunLight: Invalid Blend Mode Selected!` (`bin:0x72eb54`) used by `renderObject` (`bin:0x5004e0`, whose control
//! flow, blend switch, `GL_MODULATE`, quad and fade match the stock function), `prepRenderImage` (`bin:0x4ff320`,
//! which calls the stock `MathUtils::getAnglesFromVector` at `bin:0x5a45c0` for `LockToRealSun`) and `TestLOS`
//! (`bin:0x5001a0`, the `PlayerObjectType | VehicleObjectType | CameraObjectType` mask `0x15000`, the first-person or
//! `FlareTP` rule). This module ports what decides the flare's look each frame, with the stock line for each:
//!
//! * the sun's elevation and azimuth from the real sun (`prepRenderImage`, `fxSunLight.cc:1693`), including the engine's
//!   own conversion, which takes the pitch as `atan(|z| / max(|x|, |y|))` rather than the true elevation;
//! * the direction of the sun from those angles (`AnimateSun`, `:1368-:1404`, `MathUtils::getVectorFromAngles`);
//! * the colour, brightness, rotation, size, azimuth and elevation animations (`AnimateSun`, `:937`), each a cycle of
//!   letter keys `A`..`Z` between a minimum and a maximum (`GetLerpKey`, `:1515`);
//! * the fade of the local flare (`renderObject`, `:1850`).
//!
//! The renderer places and draws the quad: the sun at `visibleDistance * 0.999` from the eye, a billboard of half-size
//! `(distance / pixelScale) / 2 * size` (`:1828`). All angles here are Torque's: yaw from +Y toward +X, pitch up.

use crate::{narrow, wide};

/// Letter keys per animation channel are read as bytes; the longest key the shell passes.
pub const MAX_KEYS: usize = 16;

/// What the datablock fields set. Every `Anim*` or `Lerp*` flag is a bool; the keys are upper-case ASCII.
#[derive(Debug, Clone, PartialEq)]
pub struct FlareConfig {
    /// `AnimAzimuth` channel.
    pub azimuth: Channel,
    /// `BlueKeys`.
    pub blue_keys: Vec<u8>,
    /// `AnimBrightness` channel.
    pub brightness: Channel,
    /// `Brightness`: the static brightness.
    pub brightness_static: f32,
    /// `AnimColour` channel; `blue` and `green` keys follow in `green_keys`, `blue_keys`.
    pub colour: Channel,
    /// `Colour`: the static colour.
    pub colour_static: [f32; 3],
    /// `AnimElevation` channel.
    pub elevation: Channel,
    /// `FadeTime`, seconds.
    pub fade_time: f32,
    /// `FlareSize`: the static size.
    pub flare_size: f32,
    /// `GreenKeys`.
    pub green_keys: Vec<u8>,
    /// `LinkFlareSize`: scale the size by the colour's luminance.
    pub link_flare_size: bool,
    /// `LockToRealSun`.
    pub lock_to_real_sun: bool,
    /// `MaxColour`.
    pub max_colour: [f32; 3],
    /// `MinColour`.
    pub min_colour: [f32; 3],
    /// `AnimRotation` channel.
    pub rotation: Channel,
    /// `SingleColourKeys`: all three colour channels follow `RedKeys`.
    pub single_colour_keys: bool,
    /// `AnimSize` channel.
    pub size: Channel,
    /// `SunAzimuth`: the azimuth when not locked or animated.
    pub sun_azimuth: f32,
    /// `SunElevation`.
    pub sun_elevation: f32,
}

/// One animated value: its flags, range, keys and cycle time (`mUse*`, `mLerp*`, `m{Min,Max}*`, `m*Keys`, `m*Time`).
#[derive(Debug, Clone, PartialEq)]
pub struct Channel {
    /// `Anim*`: the channel animates.
    pub animate: bool,
    /// The cycle time in seconds (`*Time`).
    pub cycle_seconds: f32,
    /// `Lerp*`: blend between neighbouring keys.
    pub interpolate: bool,
    /// The key string (`*Keys`; for colour it is `RedKeys`).
    pub keys: Vec<u8>,
    /// `Max*`.
    pub max: f32,
    /// `Min*`.
    pub min: f32,
}

/// The values for one frame.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct FlareFrame {
    /// The remote flare's colour times brightness (what `glColor3f` receives).
    pub colour: [f32; 3],
    /// The unit vector from the eye toward the sun, in Torque axes (`SunlightOffset`).
    pub direction: [f32; 3],
    /// The local flare's fade scale, 0 to 1 (`mLocalFlareScale`).
    pub local_scale: f32,
    /// The billboard rotation in degrees (`mAnimationRotation`).
    pub rotation_degrees: f32,
    /// The size factor the half-size is multiplied by: `mAnimationSize`, times the colour's luminance when
    /// `LinkFlareSize` is set.
    pub size: f32,
}

/// A running flare: the config and the animation clocks.
#[derive(Debug, Clone, PartialEq)]
pub struct Flare {
    /// Seconds elapsed in each channel's cycle: colour, brightness, rotation, size, azimuth, elevation.
    clocks: [f32; 6],
    /// The datablock.
    config: FlareConfig,
    /// `mLocalFlareScale`.
    local_scale: f32,
    /// `mSunAzimuth` and `mSunElevation`, overwritten by the real sun each frame when locked.
    sun: [f32; 2],
}

/// The engine's `MathUtils::getAnglesFromVector` (`mathUtils.cc:80`, `bin:0x5a45c0`): yaw in `0..2 pi`, and the pitch as
/// `atan(|z| / max(|x|, |y|))` with the sign of `z` (not the true elevation, which would use the horizontal length).
fn angles_from_vector([x, y, z]: [f32; 3]) -> (f32, f32) {
    let mut yaw = wide(x).atan2(wide(y));
    if yaw < 0.0 {
        yaw += core::f64::consts::TAU;
    }
    let horizontal = if x.abs() > y.abs() { x.abs() } else { y.abs() };
    let pitch = wide(z.abs()).atan2(wide(horizontal));

    (narrow(yaw), narrow(if z < 0.0 { -pitch } else { pitch }))
}

/// The engine's `MathUtils::getVectorFromAngles` (`mathUtils.cc:112`): `(0, 1, 0)` turned by `-pitch` about X, then by
/// `yaw` about Z, with Torque's matrices (`mMath_C.cc:184`, rows `(1,0,0) (0,cx,sx) (0,-sx,cx)` and `(cz,sz,0) (-sz,cz,0) (0,0,1)`).
#[must_use]
pub fn vector_from_angles(yaw: f32, pitch: f32) -> [f32; 3] {
    let (sin_x, cos_x) = wide(-pitch).sin_cos();
    let (sin_z, cos_z) = wide(yaw).sin_cos();
    // After X: (0, cx, -sx). After Z: (sz * cx, cz * cx, -sx).
    [narrow(sin_z * cos_x), narrow(cos_z * cos_x), narrow(-sin_x)]
}

/// `GetLerpKey` (`fxSunLight.cc:1515`): the value at keys `from` and `to`, `lerp` of the way between them.
fn lerp_key(keys: &[u8], from: usize, to: usize, low: f32, high: f32, lerp: f32) -> f32 {
    let at = |position: usize| {
        let letter = keys
            .get(position)
            .or_else(|| keys.last())
            .copied()
            .unwrap_or(b'A');
        f32::from(letter.to_ascii_uppercase()) - 65.0
    };
    let (key_from, key_to) = (at(from), at(to));
    let range = (high - low) / 25.0;
    let key_lerp = (key_to - key_from) * lerp;

    low + (key_from + key_lerp) * range
}

impl Channel {
    /// Advances this channel's clock by `dt` and returns the key positions and blend of the clock, as one of
    /// `AnimateSun`'s blocks does (`:937`-`:1330`): wrap the clock into `(0, cycle]`, scale it by
    /// `(keys - 1) / cycle`, take the floor and, when interpolating, the ceiling. `None` when the channel does not
    /// animate or has no keys (the clock still runs).
    fn position(&self, clock: &mut f32, dt: f32) -> Option<(usize, usize, f32)> {
        if !self.animate {
            return None;
        }
        *clock += dt;
        if self.cycle_seconds > 0.0 {
            while *clock > self.cycle_seconds {
                *clock -= self.cycle_seconds;
            }
        }
        let count = self.keys.len();
        if count == 0 || self.cycle_seconds <= 0.0 {
            return None;
        }
        let scale =
            narrow(f64::from(u32::try_from(count - 1).unwrap_or(0)) / wide(self.cycle_seconds));
        let scaled = *clock * scale;
        let from = scaled.floor();
        let (to, lerp) = if self.interpolate {
            (scaled.ceil(), scaled - from)
        } else {
            (from, 0.0)
        };
        // Positions are non-negative whole numbers below the key count.
        #[expect(
            clippy::cast_possible_truncation,
            clippy::cast_sign_loss,
            reason = "floor and ceiling of a non-negative scaled time, which the stock code casts to U32"
        )]
        let positions = (from as usize, to as usize, lerp);

        Some(positions)
    }

    /// The animated value after advancing the clock, or `None` as [`Channel::position`] does.
    fn animate(&self, clock: &mut f32, dt: f32) -> Option<f32> {
        let (from, to, lerp) = self.position(clock, dt)?;

        Some(lerp_key(&self.keys, from, to, self.min, self.max, lerp))
    }
}

/// A colour as the client's ghost holds it: `fxSunLight::packUpdate` writes `Colour`, `MinColour` and `MaxColour` with
/// `Stream::write(const ColorF&)`, which sends `ColorI` bytes `U8(c * 255.0f + 0.5)` (`nStream.cc:139`, `color.h:467`),
/// and `unpackUpdate` reads them back as `byte * (1.0f / 255.0f)` (`nStream.cc:155`, `color.h:475`;
/// `fxSunLight.cc:2016`, `:2039-:2040`, `:2104`, `:2127-:2128`). The original's client object shows it (T-289 Proton read,
/// `work/t-289/proton/run/sun.json`, `this = 0x566d040`): deadcolony's `MinColour` red 0.25 is `+0x2c4 = 0x3e808081`
/// (64 / 255) and `Colour` green 0.9 is `+0x298 = 0x3f65e5e7` (229 / 255), so the rounding is `+ 0.5` (63.75 rounds to 64).
fn ghost_colour(colour: [f32; 3]) -> [f32; 3] {
    colour.map(|channel| {
        // The product is kept wide (`HYPOTHESIS`: the x87 code's extended precision; the read confirms the result): 0.9 * 255 is 229.4999939 there (229, as read) but rounds to
        // 229.5 in single precision (230). A channel outside 0..1 saturates, where the C cast would be undefined.
        #[expect(
            clippy::cast_possible_truncation,
            clippy::cast_sign_loss,
            reason = "the stock `U8(red * 255.0f + 0.5)` truncates to a byte"
        )]
        let byte = (wide(channel) * 255.0 + 0.5) as u8;

        f32::from(byte) * (1.0 / 255.0)
    })
}

impl Flare {
    /// A flare at the start of its animation (`InitialiseAnimation`: clocks zero, local scale zero), with the colours
    /// the client receives (`ghost_colour`).
    #[must_use]
    pub fn new(mut config: FlareConfig) -> Self {
        config.colour_static = ghost_colour(config.colour_static);
        config.min_colour = ghost_colour(config.min_colour);
        config.max_colour = ghost_colour(config.max_colour);

        Self {
            clocks: [0.0; 6],
            local_scale: 0.0,
            sun: [config.sun_azimuth, config.sun_elevation],
            config,
        }
    }

    /// Starts the animation over, as a new flare would (clocks and local fade zero).
    pub fn reset(&mut self) {
        self.clocks = [0.0; 6];
        self.local_scale = 0.0;
        self.sun = [self.config.sun_azimuth, self.config.sun_elevation];
    }

    /// Runs one rendered frame: `dt` seconds since the last, `light_direction` the sun light's `mDirection` (the way the
    /// light travels), and whether the local flare has a line of sight now (`TestLOS`). Returns the frame's values.
    pub fn frame(&mut self, dt: f32, light_direction: [f32; 3], line_of_sight: bool) -> FlareFrame {
        let config = &self.config;

        if config.lock_to_real_sun {
            // `prepRenderImage`: `sunVector = -mDirection`, elevation from the pitch and azimuth from the yaw.
            let toward = [
                -light_direction[0],
                -light_direction[1],
                -light_direction[2],
            ];
            let (yaw, pitch) = angles_from_vector(toward);

            self.sun = [
                narrow(wide(yaw).to_degrees()),
                narrow(wide(pitch).to_degrees()),
            ];
        }

        let [
            colour_clock,
            brightness_clock,
            rotation_clock,
            size_clock,
            azimuth_clock,
            elevation_clock,
        ] = &mut self.clocks;
        let colour = config
            .colour
            .position(colour_clock, dt)
            .map_or(config.colour_static, |position| {
                Self::animated_colour(config, position)
            });
        let brightness = config
            .brightness
            .animate(brightness_clock, dt)
            .unwrap_or(config.brightness_static);
        let colour = colour.map(|channel| channel * brightness);
        let rotation = if config.rotation.animate {
            config
                .rotation
                .animate(rotation_clock, dt)
                .unwrap_or(config.rotation.min)
        } else {
            0.0
        };
        let mut size = if config.size.animate {
            config
                .size
                .animate(size_clock, dt)
                .unwrap_or(config.size.min)
        } else {
            config.flare_size
        };
        // An animated azimuth or elevation replaces the sun's (`mTempAzimuth = mUseAzimuth ? ... : mSunAzimuth`).
        let mut azimuth = if config.azimuth.animate {
            config
                .azimuth
                .animate(azimuth_clock, dt)
                .unwrap_or(config.azimuth.min)
        } else {
            self.sun[0]
        };
        let mut elevation = if config.elevation.animate {
            config
                .elevation
                .animate(elevation_clock, dt)
                .unwrap_or(config.elevation.min)
        } else {
            self.sun[1]
        };

        // Elevations past +-90 continue over the pole on the other side (`:1377`).
        if elevation < -90.0 {
            elevation = -90.0 + (elevation + 90.0);
            azimuth += if azimuth >= 180.0 { -180.0 } else { 180.0 };
        } else if elevation > 90.0 {
            elevation = 90.0 - (elevation - 90.0);
            azimuth += if azimuth >= 180.0 { -180.0 } else { 180.0 };
        }
        let yaw = narrow(wide(azimuth.clamp(0.0, 359.0)).to_radians());
        let pitch = narrow(wide(elevation.clamp(-360.0, 360.0)).to_radians());
        let direction = vector_from_angles(yaw, pitch);

        // The local flare fades toward its goal at `1 / FadeTime` per second (`:1850`).
        let step = if config.fade_time > 0.0 {
            dt / config.fade_time
        } else {
            1.0
        };
        self.local_scale = if line_of_sight {
            (self.local_scale + step).min(1.0)
        } else {
            (self.local_scale - step).max(0.0)
        };
        if config.link_flare_size {
            size *= colour[0] * 0.212_671 + colour[1] * 0.715_160 + colour[2] * 0.072_169;
        }

        FlareFrame {
            colour,
            direction,
            local_scale: self.local_scale,
            rotation_degrees: rotation,
            size,
        }
    }

    /// The animated colour at key positions from the red keys' clock: all three channels from `RedKeys` when
    /// `SingleColourKeys`, else red from `RedKeys`, green from `GreenKeys` and blue from `GreenKeys` too (the stock
    /// code reads `mGreenKeys` for blue, `:1029`); a channel without keys falls back to the static colour (`:1036`).
    fn animated_colour(config: &FlareConfig, (from, to, lerp): (usize, usize, f32)) -> [f32; 3] {
        let [min_r, min_g, min_b] = config.min_colour;
        let [max_r, max_g, max_b] = config.max_colour;
        let red_keys = &config.colour.keys;
        let key = |keys: &[u8], low: f32, high: f32| {
            (!keys.is_empty()).then(|| lerp_key(keys, from, to, low, high, lerp))
        };

        if config.single_colour_keys {
            return match (
                key(red_keys, min_r, max_r),
                key(red_keys, min_g, max_g),
                key(red_keys, min_b, max_b),
            ) {
                (Some(r), Some(g), Some(b)) => [r, g, b],
                _ => config.colour_static,
            };
        }

        match (
            key(red_keys, min_r, max_r),
            key(&config.green_keys, min_g, max_g),
            key(&config.green_keys, min_b, max_b),
        ) {
            (Some(r), Some(g), Some(b)) if !config.blue_keys.is_empty() => [r, g, b],
            _ => config.colour_static,
        }
    }
}

#[cfg(test)]
mod tests {
    //! The mission's flare, worked by hand from the stock formulas.
    use super::{Channel, Flare, FlareConfig, angles_from_vector, vector_from_angles};

    /// `world_1.mis:808` `fxSunLight`: only brightness animates (`AnimBrightness 1`, keys `AZA`, 0.1 to 0.8 over 10 s).
    fn mission() -> FlareConfig {
        let off = |keys: &[u8], cycle: f32| Channel {
            animate: false,
            cycle_seconds: cycle,
            interpolate: true,
            keys: keys.to_vec(),
            max: 1.0,
            min: 0.0,
        };

        FlareConfig {
            azimuth: off(b"AZ", 5.0),
            blue_keys: b"AZA".to_vec(),
            brightness: Channel {
                animate: true,
                cycle_seconds: 10.0,
                interpolate: true,
                keys: b"AZA".to_vec(),
                max: 0.8,
                min: 0.1,
            },
            brightness_static: 0.7,
            colour: off(b"AZA", 5.0),
            colour_static: [1.0, 1.0, 1.0],
            elevation: off(b"AZ", 5.0),
            fade_time: 0.1,
            flare_size: 0.7,
            green_keys: b"AZA".to_vec(),
            link_flare_size: false,
            lock_to_real_sun: true,
            max_colour: [1.0; 3],
            min_colour: [0.0, 0.0, 0.0],
            rotation: off(b"AZA", 5.0),
            single_colour_keys: true,
            size: off(b"AZA", 5.0),
            sun_azimuth: 0.0,
            sun_elevation: 35.0,
        }
    }

    /// Two floats are equal to a tolerance.
    fn close(a: f32, b: f32) -> bool {
        (a - b).abs() < 1e-4
    }

    /// The pitch is the stock quirk, and the vector round-trips through the stock formulas.
    #[cfg_attr(not(target_arch = "wasm32"), test)]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    fn angles_use_the_stock_pitch() {
        // 45 degrees of azimuth and a vector of length 1 with z = 0.5: the stock pitch is atan(0.5 / 0.7071...).
        let horizontal = (0.75_f32).sqrt();
        let vector = [
            horizontal * 0.5_f32.sqrt(),
            horizontal * 0.5_f32.sqrt(),
            0.5,
        ];
        let (yaw, pitch) = angles_from_vector(vector);
        assert!(close(yaw, core::f32::consts::FRAC_PI_4));
        assert!(close(
            pitch,
            (0.5_f32 / (horizontal * 0.5_f32.sqrt())).atan()
        ));
        // Yaw wraps into 0..2 pi and a negative z gives a negative pitch.
        let (yaw, pitch) = angles_from_vector([-1.0, 0.0, -0.5]);
        assert!(close(yaw, 3.0 * core::f32::consts::FRAC_PI_2));
        assert!(pitch < 0.0);
        // yaw 0 faces +Y, yaw 90 degrees +X; positive pitch is up.
        let up = vector_from_angles(0.0, core::f32::consts::FRAC_PI_6);
        assert!(close(up[0], 0.0) && close(up[1], 0.866_025_4) && close(up[2], 0.5));
        let east = vector_from_angles(core::f32::consts::FRAC_PI_2, 0.0);
        assert!(close(east[0], 1.0) && close(east[1], 0.0) && close(east[2], 0.0));
    }

    /// The mission's brightness runs 0.1 up to 0.8 at 5 s and back to 0.1 at 10 s, and the flare keeps size 0.7.
    #[cfg_attr(not(target_arch = "wasm32"), test)]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    fn brightness_cycles_between_the_mission_limits() {
        let mut flare = Flare::new(mission());
        let light = [0.7, 0.4, -0.6];
        let frame = flare.frame(0.0, light, false);
        assert!(close(frame.colour[0], 0.1), "{:?}", frame.colour);
        assert!(close(frame.size, 0.7));
        // 2.5 s: halfway up (0.1 + 0.7 * 0.5).
        let frame = flare.frame(2.5, light, false);
        assert!(close(frame.colour[0], 0.45), "{:?}", frame.colour);
        // 5 s: the top key.
        let frame = flare.frame(2.5, light, false);
        assert!(close(frame.colour[1], 0.8), "{:?}", frame.colour);
        // 10 s: the cycle's end, the bottom key again (the clock wraps only past the cycle time).
        let frame = flare.frame(5.0, light, false);
        assert!(close(frame.colour[2], 0.1), "{:?}", frame.colour);
        // 11 s: wrapped to 1 s.
        let frame = flare.frame(1.0, light, false);
        assert!(
            close(frame.colour[0], 0.1 + 0.7 * 0.2),
            "{:?}",
            frame.colour
        );
    }

    /// `deadcolony.mis:304-361` `fxSunLight` (`SkyGlobe3`): colour per channel (`SingleColourKeys 0`, all `AZA`, 10 s),
    /// brightness `AZAGAGAZA` over 60 s between 0.8 and 0.9, rotation `AZA` over 46 s, size off, azimuth and elevation
    /// `AZ` over 5 s.
    fn deadcolony() -> FlareConfig {
        let channel = |keys: &[u8], cycle: f32, min: f32, max: f32| Channel {
            animate: true,
            cycle_seconds: cycle,
            interpolate: true,
            keys: keys.to_vec(),
            max,
            min,
        };

        FlareConfig {
            azimuth: channel(b"AZ", 5.0, 40.0, 40.0),
            blue_keys: b"AZA".to_vec(),
            brightness: channel(b"AZAGAGAZA", 60.0, 0.8, 0.9),
            brightness_static: 5.0,
            colour: channel(b"AZA", 10.0, 0.0, 1.0),
            colour_static: [1.0, 0.9, 0.8],
            elevation: channel(b"AZ", 5.0, 30.0, 30.0),
            fade_time: 1.0,
            flare_size: 2.0,
            green_keys: b"AZA".to_vec(),
            link_flare_size: false,
            lock_to_real_sun: true,
            max_colour: [0.56, 0.54, 0.4],
            min_colour: [0.25, 0.2, 0.2],
            rotation: channel(b"AZA", 46.0, 90.0, 359.0),
            single_colour_keys: false,
            size: Channel {
                animate: false,
                ..channel(b"AZA", 10.0, 0.7, 0.8)
            },
            sun_azimuth: 0.0,
            sun_elevation: 30.0,
        }
    }

    /// Parity with the original's `AnimateSun` (`bin:0x4fe2b0`) on deadcolony, read from the live client object at two
    /// stops of one Proton launch (T-289, `work/t-289/proton/run/sun.json`, `this = 0x566d040`): `mAnimationColour`
    /// `+0x344..+0x34c` (already times the brightness, stock `fxSunLight.cc:1107`) and `mAnimationBrightness` `+0x354`,
    /// at the brightness clock `+0x36c`. All six clocks started together (`+0x368` colour is `+0x36c` mod 10, `+0x378`
    /// azimuth is it mod 5), so one flare clock poses them. The colours match only with the ghost's byte rounding
    /// (`ghost_colour`); the raw mission floats miss red by 7e-4.
    #[cfg_attr(not(target_arch = "wasm32"), test)]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    fn deadcolony_colour_matches_the_original_read() {
        // `bdd-flare` stop: `+0x36c = 0x41493727`; `bda-spawn` stop: `+0x36c = 0x4192f5a8`.
        let reads: [(f32, [f32; 3], f32); 2] = [
            (
                f32::from_bits(0x4149_3727),
                [
                    f32::from_bits(0x3eae_f8ca),
                    f32::from_bits(0x3ea0_226a),
                    f32::from_bits(0x3e81_23ac),
                ],
                f32::from_bits(0x3f55_12f4),
            ),
            (
                f32::from_bits(0x4192_f5a8),
                [
                    f32::from_bits(0x3e92_1d25),
                    f32::from_bits(0x3e81_324f),
                    f32::from_bits(0x3e5c_2e79),
                ],
                f32::from_bits(0x3f4f_8f88),
            ),
        ];
        let light = [0.0, -0.866, -0.5];

        for (clock, colour, brightness) in reads {
            let mut flare = Flare::new(deadcolony());
            let frame = flare.frame(clock, light, true);

            for (got, want) in frame.colour.iter().zip(colour) {
                assert!(
                    (got - want).abs() < 1e-5,
                    "clock {clock}: {:?} vs {colour:?}",
                    frame.colour
                );
            }
            // The brightness alone: the blue channel over its colour (min 0.2 + key fraction * 0.2).
            let config = deadcolony();
            let mut colour_clock = 0.0;
            let only = Flare::animated_colour(
                &Flare::new(config.clone()).config,
                config
                    .colour
                    .position(&mut colour_clock, clock)
                    .unwrap_or((0, 0, 0.0)),
            );
            assert!(
                (frame.colour[2] / only[2] - brightness).abs() < 1e-5,
                "clock {clock}: brightness {} vs {brightness}",
                frame.colour[2] / only[2]
            );
            assert!(close(frame.size, 2.0), "{}", frame.size);
        }
        // The rounding: `MinColour` red 0.25 is received as 64 / 255.
        assert!(close(
            super::ghost_colour([0.25, 0.9, 0.56])[0],
            64.0 / 255.0
        ));
        assert!(close(
            super::ghost_colour([0.25, 0.9, 0.56])[1],
            229.0 / 255.0
        ));
    }

    /// The flare points at the real sun through the engine's angle conversion; the local flare fades at `1 / FadeTime`.
    #[cfg_attr(not(target_arch = "wasm32"), test)]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    fn locks_to_the_sun_and_fades_the_local_flare() {
        let mut flare = Flare::new(mission());
        // The world_1 sun: azimuth 240, elevation 25 gives the light direction below (`world-environment.ts`).
        let (az, el) = (240.0_f32.to_radians(), 25.0_f32.to_radians());
        let light = [-el.cos() * az.sin(), -el.cos() * az.cos(), -el.sin()];
        let frame = flare.frame(0.016, light, true);
        let toward = [-light[0], -light[1], -light[2]];
        let (yaw, pitch) = angles_from_vector(toward);
        let expected = vector_from_angles(yaw, pitch);
        for (got, want) in frame.direction.iter().zip(expected) {
            assert!(close(*got, want), "{:?} vs {expected:?}", frame.direction);
        }
        // The azimuth is right; the elevation is the stock quirk, higher than the sun's 25 degrees.
        assert!(close(frame.direction[2], pitch.sin()));
        assert!(frame.direction[2] > el.sin());
        // 0.016 s of a 0.1 s fade: 0.16.
        assert!(close(frame.local_scale, 0.16), "{}", frame.local_scale);
        let frame = flare.frame(1.0, light, true);
        assert!(close(frame.local_scale, 1.0));
        let frame = flare.frame(0.05, light, false);
        assert!(close(frame.local_scale, 0.5), "{}", frame.local_scale);
        let frame = flare.frame(1.0, light, false);
        assert!(close(frame.local_scale, 0.0));
    }
}
