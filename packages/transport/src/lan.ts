// spec: docs/specs/networking/lobby.md#offline-lan-play
/** The browser user's machine-local companion; it accepts only top-level selections on loopback. */
export const LAN_BROWSER_PORT = 8790;

/** Accepts canonical private or link-local IPv4 addresses shared by discovery and the LAN menu. */
export const lanAddress = (value: string) => {
  const octets = value.split('.');
  return (
    octets.length === 4 &&
    octets.every(
      (part) => /^(?:0|[1-9]\d{0,2})$/u.test(part) && Number(part) < 256
    ) &&
    /^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|169\.254\.)/u.test(value)
  );
};
