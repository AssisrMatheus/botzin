// The `?levers=` URL form (ADR 0019 Decision 3): `encodeURIComponent` of the JSON of `diff()`. Pure, so the round
// trip diff -> URL -> diff runs under Bun with no browser.

/** The query parameter that carries a lever diff. */
export const LEVERS_PARAM = 'levers';

/** The `levers=...` query pair for a diff (without the leading `?`). */
export const formatLeversParam = (diff: Readonly<Record<string, unknown>>) =>
  `${LEVERS_PARAM}=${encodeURIComponent(JSON.stringify(diff))}`;

/** The entries a query string carries, or why it is unusable. An absent parameter is an empty record. */
export const parseLeversParam = (search: string) => {
  const raw = new URLSearchParams(search).get(LEVERS_PARAM);

  if (raw === null) {
    return {
      entries: {} as Readonly<Record<string, unknown>>,
      problem: undefined
    };
  }

  try {
    const parsed: unknown = JSON.parse(raw);

    if (
      typeof parsed === 'object' &&
      parsed !== null &&
      !Array.isArray(parsed)
    ) {
      return {
        entries: Object.fromEntries(Object.entries(parsed)),
        problem: undefined
      };
    }

    return { entries: {}, problem: 'levers= is not a JSON object' };
  } catch {
    return { entries: {}, problem: 'levers= is not valid JSON' };
  }
};
