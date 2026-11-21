// The `e2e/modern.ts --pairs` mixes (T-450 fix wave, ranked defect 1 of the final validator): every pair of a few
// graphics settings at a few levels, each mix set on top of all-`classic`, so a defect that needs two settings together
// (Volumetrics `high` with Shadow quality `low` raised a WebGPU error every frame) is found by a sweep, not by chance.
// A mix where a setting sits at `classic` is the same mix without it, so each distinct mix is run once: all-classic, each
// setting alone at every other level, and each pair at every two non-classic levels. Pure: Bun tests run it.
// spec: docs/specs/game/scenes/validation.md#the-harness

/** The settings the final validator's pair sweep names (Shadow, Volumetrics, AA, Reflection, GI, AO). */
export const DEFAULT_PAIR_SETTINGS = [
  'shadowQuality',
  'volumetricsQuality',
  'antiAliasing',
  'reflectionQuality',
  'giQuality',
  'aoQuality'
] as const;

/** The levels the sweep crosses; `classic` is the one every mix starts from. */
export const DEFAULT_PAIR_LEVELS = ['classic', 'low', 'high'] as const;

/** One mix of the sweep: its name (`<setting>-<level>+<setting>-<level>`, `classic` for none) and its settings. */
export type PairMix = Readonly<{
  name: string;
  settings: Readonly<Record<string, string>>;
}>;

/** Short names for the mix names, so a frame file name stays readable. */
const SHORT: Readonly<Record<string, string>> = {
  antiAliasing: 'aa',
  aoQuality: 'ao',
  giQuality: 'gi',
  reflectionQuality: 'refl',
  shadowQuality: 'sh',
  volumetricsQuality: 'vol'
};

/** The mix's name from its non-classic entries, in the settings' order. */
const nameOf = (entries: readonly (readonly [string, string])[]) =>
  entries.length === 0
    ? 'classic'
    : entries
        .map(([setting, level]) => `${SHORT[setting] ?? setting}-${level}`)
        .join('+');

/**
 * Every distinct mix of the pair sweep: all-classic, each setting alone at each non-classic level, each pair of settings
 * at each two non-classic levels. With the six default settings and three levels: 1 + 12 + 60 = 73 mixes.
 */
export const pairMixes = (
  settings: readonly string[] = DEFAULT_PAIR_SETTINGS,
  levels: readonly string[] = DEFAULT_PAIR_LEVELS
): PairMix[] => {
  const raised = levels.filter((level) => level !== 'classic');
  const mixes: PairMix[] = [{ name: 'classic', settings: {} }];

  for (const [index, setting] of settings.entries()) {
    for (const level of raised) {
      mixes.push({
        name: nameOf([[setting, level]]),
        settings: { [setting]: level }
      });
    }

    for (const other of settings.slice(index + 1)) {
      for (const level of raised) {
        for (const otherLevel of raised) {
          mixes.push({
            name: nameOf([
              [setting, level],
              [other, otherLevel]
            ]),
            settings: { [other]: otherLevel, [setting]: level }
          });
        }
      }
    }
  }

  return mixes;
};
