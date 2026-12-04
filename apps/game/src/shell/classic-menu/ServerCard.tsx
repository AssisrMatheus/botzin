// spec: docs/specs/ui/classic-menu.md#control-layout
import { menuPart, RoomCard } from '@botzin/ui/menu';
import { For } from 'solid-js';

import type { RoomListing } from '../../classic-network/client.ts';
import type { MenuData } from './model.ts';

import { m } from '../../../__generated__/paraglide/messages.js';
import { LanRooms } from './LanRooms.tsx';
import { missionName } from './menu-values.ts';
import { missionBannerUrl } from './RoomVisuals.tsx';

/** Seven named fields of ServerListServerBtn, populated in ServerListMenuGui.gui:371–380, plus the room mode flag. */
export function ServerCard(props: {
  readonly data: MenuData;
  readonly listing: RoomListing;
  readonly onJoin?: () => void;
  readonly onSelect?: () => void;
  readonly selected?: boolean;
}) {
  return (
    <RoomCard
      art={{
        down: `${props.data.artRoot}/serverlist/bs01_d.png`,
        hover: `${props.data.artRoot}/serverlist/bs01_h.png`,
        lock: `${props.data.artRoot}/serverlist/lock_n.png`,
        normal: `${props.data.artRoot}/serverlist/bs01_n.png`
      }}
      bots={props.listing.settings.bots}
      capacity={props.listing.capacity}
      count={props.listing.count}
      name={props.listing.name}
      map={missionName(props.data, props.listing.settings.map)}
      preview={missionBannerUrl(
        props.data.artRoot,
        props.listing.settings.map + '_sl'
      )}
      turnSeconds={props.listing.settings.turnSeconds}
      lockedLabel={props.listing.locked ? m.menu_lock() : undefined}
      sandboxLabel={
        props.listing.mode === 'sandbox' ? m.menu_sandbox() : undefined
      }
      modeLabel={m.menu_sandbox_mode()}
      selected={props.selected}
      onSelect={props.onSelect}
      onJoin={
        props.listing.count < (props.listing.capacity ?? 2)
          ? props.onJoin
          : undefined
      }
    />
  );
}

/** Displays the current channel's rooms and keeps selection stable when membership changes. */
export function ServerList(props: {
  readonly channel: number;
  readonly data: MenuData;
  readonly listings: readonly RoomListing[];
  readonly onJoin: (id: string) => void;
  readonly onSelect: (id: string) => void;
  readonly selected: null | string;
}) {
  return (
    <div class={[menuPart({ part: 'list' }), 'h-265']}>
      <LanRooms channel={props.channel} />
      <For each={props.listings} keyed={(room) => room.id}>
        {(room) => (
          <ServerCard
            data={props.data}
            listing={room()}
            selected={room().id === props.selected}
            onSelect={() => {
              props.onSelect(room().id);
            }}
            onJoin={() => {
              props.onJoin(room().id);
            }}
          />
        )}
      </For>
    </div>
  );
}
