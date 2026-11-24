// spec: docs/specs/networking/classic-directory.md#match-handoff-and-return

/** Normalizes a guest name to the sim's limit of 32 Unicode characters without control codes. */
export const guestName = (value: unknown): null | string => {
  if (typeof value !== 'string' || /\p{Cc}/u.test(value)) return null;
  const name = value.trim();
  return name && Array.from(name).length <= 32 ? name : null;
};
