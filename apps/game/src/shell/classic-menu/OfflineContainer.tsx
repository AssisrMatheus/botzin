// spec: docs/specs/release/offline.md#readiness
import { Button } from '@botzin/ui/button';
import { createSignal, onSettled, Show } from 'solid-js';

import { m } from '../../../__generated__/paraglide/messages.js';
import { offlineClient } from '../../pwa/browser.ts';

/** Keeps release updates under the player's control while installation runs in the background. */
export function OfflineContainer() {
  const client = offlineClient();
  const [state, setState] = createSignal(client.state());
  onSettled(() => {
    const stop = client.subscribe(setState);
    setState(client.state());
    return stop;
  });
  return (
    <div
      data-release-cache={state().phase}
      class="pointer-events-auto absolute top-172 right-24 flex gap-8 empty:hidden"
    >
      <Show when={state().updateReady}>
        <Button size="sm" onClick={client.applyUpdate}>
          {m.offline_update()}
        </Button>
      </Show>
    </div>
  );
}
