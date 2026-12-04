// spec: docs/specs/networking/lobby.md#offline-lan-play
import { decode } from '@botzin/codec/msgpack';
import { lanAddress } from '@botzin/transport/lan';
import { createSignal, For, onSettled } from 'solid-js';

import { getLocale } from '../../../__generated__/paraglide/runtime.js';
import { observeRefresh } from '../revalidation.ts';

/** Builds Classic invites only from the public fields of valid nearby advertisements. */
export const lanInvites = (
  rows: unknown,
  channel: number,
  locale: string,
  origin: string
) => {
  if (!Array.isArray(rows)) return [];
  return rows.flatMap((row: unknown) => {
    if (
      !row ||
      typeof row !== 'object' ||
      !('channel' in row) ||
      row.channel !== channel ||
      !('address' in row) ||
      typeof row.address !== 'string' ||
      !lanAddress(row.address) ||
      !('port' in row) ||
      typeof row.port !== 'number' ||
      !Number.isInteger(row.port) ||
      row.port < 1 ||
      row.port > 65535 ||
      !('id' in row) ||
      typeof row.id !== 'string' ||
      !/^[\da-f]{32}$/u.test(row.id) ||
      !('name' in row) ||
      typeof row.name !== 'string' ||
      !row.name ||
      row.name.length > 80
    )
      return [];
    const url = new URL(
      `https://${row.address}:${String(row.port)}/${locale === 'pt-BR' ? 'br' : 'en'}/game`
    );
    if (url.origin === origin) return [];
    url.searchParams.set('lobby', row.id);
    url.searchParams.set('channel', String(channel));
    return [{ href: url.href, name: row.name }];
  });
};

/** Lists the companion's live invitations even on a LAN without internet access. */
export function LanRooms(props: { readonly channel: number }) {
  const [rows, setRows] = createSignal<unknown>([]);
  onSettled(() => {
    const lifetime = new AbortController();
    const refresh = observeRefresh({
      /** Pause discovery while the channel list is hidden. */
      enabled: () => document.visibilityState !== 'hidden',
      intervalMs: 5000,
      /** Replace expired invitations even when the companion has stopped. */
      read: async () => {
        try {
          const response = await fetch(
            new URL('rooms', import.meta.env.PUBLIC_BOTZIN_LAN_BROWSER_URL),
            {
              credentials: 'omit',
              redirect: 'error',
              signal: AbortSignal.any([
                lifetime.signal,
                AbortSignal.timeout(3000)
              ])
            }
          );
          const list = response.ok
            ? decode(await response.arrayBuffer())
            : null;
          if (!lifetime.signal.aborted)
            setRows(list && 'ok' in list ? list.value : []);
        } catch {
          if (!lifetime.signal.aborted) setRows([]);
        }
      },
      signal: lifetime.signal
    });
    void refresh();
    return () => {
      lifetime.abort();
    };
  });
  return (
    <For
      each={lanInvites(
        rows(),
        props.channel,
        getLocale(),
        typeof window === 'undefined' ? '' : window.location.origin
      )}
      keyed={(room) => room.href}
    >
      {(room) => (
        <a class="block p-8 text-white" href={room().href}>
          {room().name}
        </a>
      )}
    </For>
  );
}
