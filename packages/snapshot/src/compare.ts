// Comparison used by the T-050 oracle: the layout stores f32, so numbers compare as f32.

/** Deep equality where numbers compare as f32, the precision the layout stores (the oracle's rule). */
export const equalAsF32 = (actual: unknown, expected: unknown): boolean => {
  if (typeof actual === 'number' && typeof expected === 'number') {
    return Math.fround(actual) === Math.fround(expected);
  }

  if (Array.isArray(actual) && Array.isArray(expected)) {
    return (
      actual.length === expected.length &&
      actual.every((item, index) => equalAsF32(item, expected[index]))
    );
  }

  if (
    typeof actual === 'object' &&
    actual !== null &&
    typeof expected === 'object' &&
    expected !== null &&
    !Array.isArray(actual) &&
    !Array.isArray(expected)
  ) {
    const keys = Object.keys(expected);

    return (
      Object.keys(actual).length === keys.length &&
      keys.every(
        (key) =>
          key in actual &&
          equalAsF32(
            (actual as Record<string, unknown>)[key],
            (expected as Record<string, unknown>)[key]
          )
      )
    );
  }

  return actual === expected;
};
