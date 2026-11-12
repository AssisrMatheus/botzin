// The sky bans' blend rule, in the original's framebuffer domain (T-245). `Sky::render` (`bin:0x611d90`) draws the box,
// then the bans with `glBlendFunc(GL_SRC_ALPHA, GL_ONE_MINUS_SRC_ALPHA)` (`0x302, 0x303`) into an 8-bit back buffer of
// sRGB-encoded bytes, so the result is `dst * (1 - a) + fog * a` on the encoded bytes. The scene target here is linear,
// so the sky material (`sky.ts`) encodes the box texel, mixes, and decodes; this is the same rule on bytes, for the
// parity test.

/** One encoded channel (0..255) after the ban: `sky * (1 - alpha) + fog * alpha`. */
export const encodedBanBlend = (sky: number, fog: number, alpha: number) =>
  sky * (1 - alpha) + fog * alpha;

/** The sRGB decode of one 0..255 byte to linear light. */
export const decodeByte = (byte: number) => {
  const value = byte / 255;

  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
};

/** The sRGB encode of linear light to a 0..255 byte value. */
export const encodeLinear = (linear: number) =>
  255 *
  (linear <= 0.0031308 ? linear * 12.92 : 1.055 * linear ** (1 / 2.4) - 0.055);

/** What a blend in the linear scene target gives for the same inputs (the port before T-245), as a 0..255 byte value. */
export const linearBanBlend = (sky: number, fog: number, alpha: number) =>
  encodeLinear(decodeByte(sky) * (1 - alpha) + decodeByte(fog) * alpha);
