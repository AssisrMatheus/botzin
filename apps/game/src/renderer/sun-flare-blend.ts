// The sun flare's blend rule, in the original's framebuffer domain (T-217). `fxSunLight::renderObject` (`bin:0x5004e0`,
// stock `fxSunLight.cc:1785`) draws the flare quad with `glBlendFunc(GL_SRC_ALPHA, GL_ONE)` (blend mode 0) into an
// 8-bit back buffer of sRGB-encoded bytes, so the result is `min(255, dst + src * alpha)` on the encoded bytes. The scene
// target here is linear, so the flare material (`sun-flare.ts`) encodes the frame, adds, clamps, and decodes; this is the
// same rule on bytes, for the parity test.

/** One encoded channel (0..255) after the flare: `min(255, dst + src * alpha)`. */
export const encodedFlareAdd = (dst: number, src: number, alpha: number) =>
  Math.min(255, dst + src * alpha);
