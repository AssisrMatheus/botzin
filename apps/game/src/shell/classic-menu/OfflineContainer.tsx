// spec: docs/specs/release/offline.md#readiness
import { Button } from '@botzin/ui/button';
import { createSignal, For, onSettled, Show } from 'solid-js';

import { m } from '../../../__generated__/paraglide/messages.js';
import { getLocale } from '../../../__generated__/paraglide/runtime.js';
import { offlineClient } from '../../pwa/browser.ts';
import { soloMatchUrl } from '../../pwa/solo.ts';
import { offlineActions, soloMap } from './offline-view.ts';

/** Props of the container. */
export type OfflineContainerProps = {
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
  const [lanOpen, setLanOpen] = createSignal(false);
  const [state, setState] = createSignal(client.state());
  onSettled(() => {
    const stop = client.subscribe(setState);
    setState(client.state());
    return stop;
  });
  /** Runs the chosen action on the current release. */
  const run = (id: ReturnType<typeof offlineActions>[number]) => {
    switch (id) {
      case 'download':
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
    /** Shows the size of the optional full release download. */
    download: () =>
      m.offline_download({
        size: Math.ceil((state().release?.totalBytes ?? 0) / 1e6)
      }),
    retry: m.offline_retry,
    solo: m.offline_solo,
    update: m.offline_update
  };

  return (
    <div class="pointer-events-auto absolute top-172 right-24 flex gap-8 empty:hidden">
      <Button
        aria-expanded={lanOpen() ? 'true' : 'false'}
        size="sm"
        onClick={() => setLanOpen((value) => !value)}
      >
        {m.offline_lan()}
      </Button>
      <Show when={lanOpen()}>
        <div class="absolute top-full right-0 z-10 mt-4 w-200 bg-slate-900 p-8 text-white">
          <p>{m.offline_lan_companion()}</p>
          <a
            href={
              new URL(
                '?lang=' + (getLocale() === 'pt-BR' ? 'br' : 'en'),
                import.meta.env.PUBLIC_BOTZIN_LAN_BROWSER_URL
              ).href
            }
            rel="noreferrer"
            target="_blank"
          >
            {m.offline_lan_browse()}
          </a>
        </div>
      </Show>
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
