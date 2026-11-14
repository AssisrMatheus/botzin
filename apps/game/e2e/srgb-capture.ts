// T-311: screenshots of the port as raw sRGB. On the real GPU (Wayland, wide-gamut display) Chrome learns the display's
// colour space from the compositor (`WaylandWpColorManagerV1`) and encodes an extended-range canvas (the renderer's
// `rgba16float` output) and the whole screenshot in "Display P3 Gamut with sRGB Transfer", embedding that ICC profile;
// `--force-color-profile=srgb` alone does not change it. With the feature off the output space is sRGB, the screenshot
// carries no profile and holds the numbers the renderer wrote, like the original's profile-free Xvfb captures. Evidence
// (the switches are `SRGB_OUTPUT_ARGS` in `browser.ts`) and the converted-by-profile alternative (not exact: 8-bit P3 cannot be inverted): `docs/research/screenshot-colour-srgb.md`.
const PNG_SIGNATURE_LENGTH = 8;

/** True when a PNG holds an embedded ICC profile (an `iCCP` chunk before the image data). */
export const hasIccProfile = (bytes: Uint8Array) => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  for (let at = PNG_SIGNATURE_LENGTH; at + 8 <= bytes.length;) {
    const type = String.fromCharCode(...bytes.subarray(at + 4, at + 8));

    if (type === 'iCCP') return true;
    if (type === 'IDAT') return false;

    at += 12 + view.getUint32(at);
  }

  return false;
};

/** Throws when a screenshot carries an ICC profile: its numbers would not be the sRGB the renderer wrote. */
export const assertNoProfile = (bytes: Uint8Array, label: string) => {
  if (hasIccProfile(bytes)) {
    throw new Error(
      `${label}: the screenshot carries an ICC profile (display colour management), so its numbers are not raw sRGB (T-311)`
    );
  }
};
