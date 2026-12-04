// spec: docs/specs/networking/lobby.md#offline-lan-play
import { expect, test } from 'bun:test';

import { lanInvites } from './LanRooms.tsx';

test('only matching remote LAN rooms appear, with a localized invitation to their observed host', () => {
  const room = {
    address: '192.168.1.20',
    channel: 1,
    id: 'a'.repeat(32),
    name: 'Garage',
    port: 8443
  };
  const local = 'https://192.168.1.10:8443';
  expect(
    lanInvites(
      [
        { ...room, address: 'outside.example' },
        { ...room, address: '192.168.1.10' },
        { ...room, channel: 2 },
        room
      ],
      1,
      'pt-BR',
      local
    )
  ).toEqual([
    {
      href: `https://192.168.1.20:8443/br/game?lobby=${room.id}&channel=1`,
      name: 'Garage'
    }
  ]);
  expect(lanInvites([], 1, 'en', local)).toEqual([]);
});
