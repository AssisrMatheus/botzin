// spec: docs/specs/ui/classic-menu.md#control-layout
import type { BuddyView } from '@botzin/classic-directory/contacts';

import { decode, encode } from '@botzin/codec/msgpack';

import { playerIdentityValue } from '../../classic-network/player-profile.ts';
import { membershipKey } from '../../classic-network/tab.ts';
import { BUILD_RELEASE } from '../../engine/versions/build-versions.ts';

/** Registers the current tab as a guest and authenticates each access to its own mailbox. */
export function buddyClient(nickname: () => string) {
  const field = 'buddy.' + BUILD_RELEASE.client + '.' + BUILD_RELEASE.assets;
  const credential = playerIdentityValue(
    window,
    field,
    membershipKey(window) + '.' + field,
    () =>
      Array.from(crypto.getRandomValues(new Uint8Array(32)), (n) =>
        n.toString(16).padStart(2, '0')
      ).join(''),
    (value) => /^[0-9a-f]{64}$/u.test(value)
  );
  const requestedSim = new URL(window.location.href).searchParams.get('sim');
  const configuredSim = import.meta.env.PUBLIC_BOTZIN_SIM_VERSION;
  const sim =
    (requestedSim === '' ? null : requestedSim) ??
    (configuredSim === '' ? undefined : configuredSim) ??
    'dev';
  return async (
    op: string,
    fields: Record<string, string> = {}
  ): Promise<BuddyView> => {
    const response = await fetch('/classic-directory', {
      body: encode({
        ...fields,
        nickname: nickname(),
        op,
        playing: new URL(window.location.href).searchParams.has('match'),
        token: credential,
        versions: {
          assets: BUILD_RELEASE.assets,
          client: BUILD_RELEASE.client,
          sim
        }
      }),
      cache: 'no-store',
      headers: { 'content-type': 'application/msgpack' },
      method: 'POST',
      redirect: 'error'
    });
    if (!response.ok) throw new Error(String(response.status));
    const result = decode(await response.arrayBuffer());
    if (result instanceof Error) throw result;
    return result.value as BuddyView;
  };
}
