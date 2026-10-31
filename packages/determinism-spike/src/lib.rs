//! Synthetic fixed-tick state for the cross-browser determinism experiment.

#![cfg_attr(target_os = "emscripten", no_std)]

pub mod ffi;

/// Mutable data needed to replay the synthetic simulation.
#[derive(Clone, Debug)]
pub struct State {
    /// Horizontal coordinate.
    pub x: f64,
    /// Vertical coordinate.
    pub y: f64,
    /// Horizontal velocity.
    pub vx: f64,
    /// Vertical velocity.
    pub vy: f64,
    /// Random generator state.
    pub random: u32,
    /// Count of applied inputs.
    pub tick: u32,
}

impl Default for State {
    fn default() -> Self {
        Self {
            x: 0.75,
            y: -0.25,
            vx: 0.1,
            vy: 0.2,
            random: 0x1234_5678,
            tick: 0,
        }
    }
}

impl State {
    /// Apply one logged control and a C++-calculated force.
    pub fn step(&mut self, input: i32, force: f64) {
        self.random = self
            .random
            .wrapping_mul(1_664_525)
            .wrapping_add(1_013_904_223);
        let noise = f64::from(self.random >> 16) / 65_536.0 - 0.5;
        let angle = ffi::angle(self.y, self.x);
        let length = ffi::square_root(self.x * self.x + self.y * self.y + 1.0);
        self.vx = self.vx * 0.992
            + ffi::sine(angle) * 0.0003
            + force * 0.0001
            + f64::from(input) * 0.00001;
        self.vy =
            self.vy * 0.991 + ffi::cosine(angle) * 0.0003 + noise * 0.00002 - length * 0.00001;
        self.x += self.vx;
        self.y += self.vy;
        self.tick = self.tick.wrapping_add(1);
    }

    /// Hash every state field's exact bits using FNV-1a.
    #[must_use]
    pub fn hash(&self) -> u32 {
        let mut hash = 2_166_136_261_u32;
        for byte in self
            .x
            .to_bits()
            .to_le_bytes()
            .into_iter()
            .chain(self.y.to_bits().to_le_bytes())
            .chain(self.vx.to_bits().to_le_bytes())
            .chain(self.vy.to_bits().to_le_bytes())
            .chain(self.random.to_le_bytes())
            .chain(self.tick.to_le_bytes())
        {
            hash = (hash ^ u32::from(byte)).wrapping_mul(16_777_619);
        }
        hash
    }
}
