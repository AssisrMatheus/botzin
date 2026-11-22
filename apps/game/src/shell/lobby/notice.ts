import { m } from '../../../__generated__/paraglide/messages.js';

/** Directory rejections rendered in the active page language. */
const messages: Readonly<Record<string, () => string>> = {
  'Choose bots from the same generation to play together.':
    m.port_lobby_generation,
  'incompatible-preferences': m.port_lobby_preferences,
  'launch-cancelled': m.port_lobby_cancelled,
  'leader-required': m.port_lobby_leader,
  'lobby-disconnected': m.port_lobby_offline,
  'lobby-timeout': m.port_lobby_offline,
  'lobby-unavailable': m.port_lobby_offline,
  'nickname-in-use': m.port_lobby_nickname,
  'party-busy': m.port_lobby_busy,
  'party-too-large': m.port_lobby_size,
  'Private reservation cancelled because a bot changed generation.':
    m.port_lobby_changed_generation,
  'This bot is unavailable in the lobby content.': m.port_lobby_unknown_bot,
  unavailable: m.port_lobby_invite_unavailable,
  'unknown-invite': m.port_lobby_invite_unavailable,
  'unknown-room': m.port_lobby_room
};

/** Preserves unexpected diagnostics while giving players an actionable message for known rejections. */
export const lobbyNotice = (message: string) => {
  if (message.startsWith('Invalid room fragment:')) return m.port_lobby_room();
  const generation =
    /^Choose Generation (\d+) bots to join this private room\.$/u.exec(
      message
    )?.[1];
  if (generation) return m.port_lobby_room_generation({ generation });
  return Object.hasOwn(messages, message)
    ? (messages[message]?.() ?? message)
    : message;
};
