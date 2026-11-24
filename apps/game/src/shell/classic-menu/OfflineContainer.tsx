// spec: docs/specs/release/offline.md#readiness
// The main menu's offline strip: reads the page's offline client, shows its state through `OfflinePanel`, and runs
// the action pressed (install the app, download the release, play solo offline, apply an update).
import { type OfflineAction, OfflinePanel } from '@botzin/ui/menu';
import { createSignal, onSettled, Show } from 'solid-js';

import { m } from '../../../__generated__/paraglide/messages.js';
import { offlineClient } from '../../pwa/browser.ts';
import { soloMatchUrl } from '../../pwa/solo.ts';
import {
  type OfflineActionId,
  type OfflineView,
  offlineView,
  soloMap
} from './offline-view.ts';

/** Props of the container. */
export type OfflineContainerProps = {
  /** The player's bot datablock, read when solo is pressed. */
  readonly botDef: () => string;
  /** The landing page's URL, which the solo match's URL is made from. */
  readonly href: string;
  /** Opens a match URL. */
  readonly launch: (url: string) => void;
};

/** The localized status line of a view. */
const statusText = (view: OfflineView) => {
  const { status } = view;
  switch (status.key) {
    case 'downloading': {
      return m.offline_downloading();
    }
    case 'failed': {
      return m.offline_failed({ reason: status.reason });
    }
    case 'no_connection': {
      return m.offline_no_connection();
    }
    case 'preparing': {
      return m.offline_preparing();
    }
    case 'ready': {
      return m.offline_ready({ size: String(status.size) });
    }
    case 'shell': {
      return m.offline_shell();
    }
    case 'update_ready': {
      return m.offline_update_ready();
    }
  }
};

/**
 * The strip, shown while offline play can run in this build and browser.
 * @param props the container's props
 * @returns the strip, or nothing
 */
export function OfflineContainer(props: OfflineContainerProps) {
  const client = offlineClient();
  const [state, setState] = createSignal(client.state());
  onSettled(() => {
    const stop = client.subscribe(setState);
    setState(client.state());
    void client.start();
    return stop;
  });
  /** The strip for the current state. */
  const view = () => offlineView(state());

  /** Runs an action. */
  const run = (id: OfflineActionId) => {
    switch (id) {
      case 'download':
      case 'retry': {
        void client.download();
        return;
      }
      case 'install': {
        void client.install();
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

  /** The label of an action. */
  const label = (id: OfflineActionId, size: number) =>
    ({
      /** The download action's label. */
      download: () => m.offline_download({ size: String(size) }),
      /** The install action's label. */
      install: () => m.offline_install(),
      /** The retry action's label. */
      retry: () => m.offline_retry(),
      /** The solo action's label. */
      solo: () => m.offline_solo(),
      /** The update action's label. */
      update: () => m.offline_update()
    })[id]();

  return (
    <Show when={view()}>
      {(current) => (
        <OfflinePanel
          actions={current().actions.map((id): OfflineAction => ({
            disabled: id === 'solo' && state().phase !== 'ready',
            id,
            label: label(id, current().size),
            /** Runs the action. */
            onPress: () => {
              run(id);
            }
          }))}
          label={m.offline_label()}
          progress={current().progress?.fraction}
          progressText={
            current().progress === undefined
              ? undefined
              : m.offline_progress({
                  done: String(current().progress?.done ?? 0),
                  total: String(current().progress?.total ?? 0)
                })
          }
          status={statusText(current())}
          tone={current().tone}
        />
      )}
    </Show>
  );
}
