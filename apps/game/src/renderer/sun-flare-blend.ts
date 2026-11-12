// The sun flare's blend rule, in the original's framebuffer domain (T-217). `fxSunLight::renderObject` (`bin:0x5004e0`,
// stock `fxSunLight.cc:1785`) draws the flare quad with `glBlendFunc(GL_SRC_ALPHA, GL_ONE)` (blend mode 0) into an
// 8-bit back buffer of sRGB-encoded bytes, so the result is `min(255, dst + src * alpha)` on the encoded bytes. The scene
// target here is linear, so the flare material (`sun-flare.ts`) encodes the frame, adds, clamps, and decodes; this is the
// same rule on bytes, for the parity test.
//
// The other two modes (T-231): the blend switch at `bin:0x500660` reads the flare's `BlendMode` (`fxSunLight + 0x2b0`) and calls
// `glBlendFunc` (`0x901d90`) with mode 0 `(0x302, 1)` = `GL_SRC_ALPHA, GL_ONE` (`bin:0x50068a`), mode 1 `(0x302, 0x303)` =
// `GL_SRC_ALPHA, GL_ONE_MINUS_SRC_ALPHA` (`bin:0x5007b0`) and mode 2 `(1, 1)` = `GL_ONE, GL_ONE` (`bin:0x5007a7`); any other
// value prints "Invalid Blend Mode Selected" (`bin:0x72eb54`) and takes mode 0 (stock `fxSunLight.cc:1792`). The source is
// the texture times the flare colour with alpha the texture's (the colour is `glColor3f`), so mode 2 ignores alpha.

/** The blend mode the engine draws a `BlendMode` field value with: 0, 1 or 2, else 0. */
export const flareBlendMode = (value: number) =>
  value === 1 || value === 2 ? value : 0;

/** The factors `(src, dst)` of a mode's `glBlendFunc` for source alpha `alpha`. */
export const flareFactors = (mode: number, alpha: number) => ({
  dst: flareBlendMode(mode) === 1 ? 1 - alpha : 1,
  src: flareBlendMode(mode) === 2 ? 1 : alpha
});

/** One encoded channel (0..255) after the flare in a mode: `min(255, dst * dstFactor + src * srcFactor)`. */
export const encodedFlareBlend = (
  mode: number,
  dst: number,
  src: number,
  alpha: number
) => {
  const factors = flareFactors(mode, alpha);

  return Math.min(255, dst * factors.dst + src * factors.src);
};

/** One encoded channel (0..255) after the flare: `min(255, dst + src * alpha)`. */
export const encodedFlareAdd = (dst: number, src: number, alpha: number) =>
  Math.min(255, dst + src * alpha);
