// spec: docs/specs/release/offline.md#readiness
import { Button } from '@botzin/ui/button';
import { createSignal, For, onSettled } from 'solid-js';

import { m } from '../../../__generated__/paraglide/messages.js';
import { offlineClient } from '../../pwa/browser.ts';
import { soloMatchUrl } from '../../pwa/solo.ts';
import { offlineActions, soloMap } from './offline-view.ts';

/** Props of the container. */
export type OfflineContainerProps = {
  /** The player's attributes from the menu, sent to the solo match. */
  readonly attributes: () => { dx: number; ht: number; iq: number; st: number };
  /** The player's bot datablock, read when solo is pressed. */
  readonly botDef: () => string;
  /** The landing page's URL, which the solo match's URL is made from. */
  readonly href: string;
  /** Opens a match URL. */
  readonly launch: (url: string) => void;
};

/** Shows only the actions the player can take once background preparation has finished or needs attention. */
export function OfflineContainer(props: OfflineContainerProps) {
  const client = offlineClient();
  const [state, setState] = createSignal(client.state());
  onSettled(() => {
    const stop = client.subscribe(setState);
    setState(client.state());
    return stop;
  });
  /** Runs the chosen action on the current release. */
  const run = (id: ReturnType<typeof offlineActions>[number]) => {
    switch (id) {
      case 'retry': {
        void client.download();
        return;
      }
      case 'solo': {
        const release = state().release;
        const map = release === undefined ? undefined : soloMap(release.maps);
        if (release === undefined || map === undefined) return;
        props.launch(
          soloMatchUrl(props.href, {
            attributes: props.attributes(),
            botDef: props.botDef(),
            map,
            sim: release.sim
          })
        );
        return;
      }
      case 'update': {
        client.applyUpdate();
        return;
      }
    }
  };

  const labels = {
    retry: m.offline_retry,
    solo: m.offline_solo,
    update: m.offline_update
  };

  return (
    <div class="pointer-events-auto absolute top-172 right-24 flex gap-8 empty:hidden">
      <For each={offlineActions(state())}>
        {(action) => (
          <Button
            data-offline-action={action}
            size="sm"
            onClick={() => {
              run(action);
            }}
          >
            {labels[action]()}
          </Button>
        )}
      </For>
    </div>
  );
}
