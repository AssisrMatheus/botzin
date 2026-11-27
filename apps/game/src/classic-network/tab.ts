/** Looks up the legacy admission key only for an existing player tab. */
export const existingMembershipKey = (tab: Pick<Window, 'name'>) =>
  /^botzin-room-[0-9a-f-]{36}$/u.test(tab.name)
    ? 'botzin.classic.membership.v1.' + tab.name
    : null;

/** Browsers copy sessionStorage for tabs with an opener. Each player tab receives its own name. */
export const membershipKey = (tab: Pick<Window, 'name'>) => {
  const current = existingMembershipKey(tab);
  if (current) return current;
  tab.name = 'botzin-room-' + crypto.randomUUID();
  return 'botzin.classic.membership.v1.' + tab.name;
};

/** Room credentials stay in this document when session storage is unavailable. */
export function createRoomSessionStore() {
  const fallback = new Map<string, null | string>();
  return {
    /** Prefer a write made during a temporary storage failure. */
    getItem(key: string) {
      if (fallback.has(key)) return fallback.get(key) ?? null;
      try {
        return window.sessionStorage.getItem(key);
      } catch {
        return null;
      }
    },
    /** Removing membership also masks a stale inaccessible admission. */
    removeItem(key: string) {
      try {
        window.sessionStorage.removeItem(key);
        fallback.delete(key);
      } catch {
        fallback.set(key, null);
      }
    },
    /** Store a membership in memory when the browser denies persistence. */
    setItem(key: string, value: string) {
      try {
        window.sessionStorage.setItem(key, value);
        fallback.delete(key);
      } catch {
        fallback.set(key, value);
      }
    }
  };
}
