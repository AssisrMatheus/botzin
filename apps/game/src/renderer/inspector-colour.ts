// Colour conversions of the dev inspector's pickers, pure so Bun tests run them without a DOM or a GPU.

/** An `[r, g, b]` colour in the 0 to 1 range, as the mission states it. */
export type Rgb = [number, number, number];

/** `#rrggbb` from channels in 0 to 1. */
export const toHex = (rgb: readonly number[]) =>
  `#${rgb
    .map((channel) =>
      Math.round(Math.min(1, Math.max(0, channel)) * 255)
        .toString(16)
        .padStart(2, '0')
    )
    .join('')}`;

/** Channels in 0 to 1 from a hex number or `#rrggbb` text. */
export const fromHex = (value: number | string): Rgb => {
  const number =
    typeof value === 'number' ? value : Number.parseInt(value.slice(1), 16);

  return [
    (number >> 16) / 255,
    ((number >> 8) & 255) / 255,
    (number & 255) / 255
  ];
};
