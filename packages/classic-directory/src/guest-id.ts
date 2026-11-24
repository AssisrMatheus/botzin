/** Derives the public guest ID from its private random credential for authenticated guest discovery. */
export async function guestId(token: string) {
  const hash = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(token)
  );
  return Array.from(new Uint8Array(hash, 0, 8), (byte) =>
    byte.toString(16).padStart(2, '0')
  ).join('');
}
