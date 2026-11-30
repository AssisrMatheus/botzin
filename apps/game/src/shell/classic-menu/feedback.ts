// spec: docs/specs/ui/classic-menu.md#control-layout
import { ActionStatus } from '@botzin/classic-menu/classic-menu-wasm';

import type { MenuData } from './model.ts';

import { m } from '../../../__generated__/paraglide/messages.js';
import { itemName, missionName } from './menu-values.ts';

type NonOkActionStatus = Exclude<ActionStatus, typeof ActionStatus.Ok>;

const ACTION_STATUS_MESSAGES = {
  [ActionStatus.AlreadyOwned]: m.menu_error_already_owned,
  [ActionStatus.CannotSell]: m.menu_error_cannot_sell,
  [ActionStatus.CannotStart]: m.menu_error_cannot_start,
  [ActionStatus.InsufficientCredits]: m.menu_error_insufficient_credits,
  [ActionStatus.InsufficientGold]: m.menu_error_insufficient_gold,
  [ActionStatus.InvalidArg]: m.menu_error_invalid_arg,
  [ActionStatus.InvalidItem]: m.menu_error_invalid_item,
  [ActionStatus.InvalidLoadout]: m.menu_error_invalid_loadout,
  [ActionStatus.InvalidTransition]: m.menu_error_invalid_transition,
  [ActionStatus.LevelRestricted]: m.menu_error_level_restricted,
  [ActionStatus.LockedWhileReady]: m.menu_error_locked_while_ready,
  [ActionStatus.NeedsG2Bot]: m.menu_error_needs_g2_bot,
  [ActionStatus.NotAdmin]: m.menu_error_not_admin,
  [ActionStatus.NotOwned]: m.menu_error_not_owned,
  [ActionStatus.NoXpRemaining]: m.menu_error_no_xp_remaining,
  [ActionStatus.RoomNameTooShort]: m.menu_error_room_name_too_short,
  [ActionStatus.StatAtBound]: m.menu_error_stat_at_bound,
  [ActionStatus.UnplacedPoints]: m.menu_error_unplaced_points,
  [ActionStatus.WrongGeneration]: m.menu_error_wrong_generation
} as const satisfies Record<NonOkActionStatus, () => string>;

const CAPABILITY_GENERATION_ERROR = /^(.+) belongs to another bot generation$/u;
const CAPABILITY_MAP_ERROR = /^Cannot read match content for (.+)$/u;
const CAPABILITY_UNAVAILABLE_ERROR =
  /^(.+) is unavailable in this match build$/u;

const NETWORK_ERROR_MESSAGES = {
  'Admission refused': m.menu_error_admission_refused,
  'All players must be ready': m.menu_error_both_players_ready,
  'Both players must be ready': m.menu_error_both_players_ready,
  'Choose opposing teams': m.menu_error_opposing_teams,
  'Directory requires a secure same-origin endpoint':
    m.menu_error_secure_endpoint,
  'Directory unavailable': m.menu_error_directory_unavailable,
  'Empty request': m.menu_error_invalid_request,
  'Invalid directory request': m.menu_error_invalid_request,
  'Invalid directory response': m.menu_error_directory_unavailable,
  'Invalid request': m.menu_error_invalid_request,
  'Join a room first': m.menu_error_join_room_first,
  'Leave current room first': m.menu_error_leave_room_first,
  'Membership expired': m.menu_error_membership_expired,
  'MessagePack POST required': m.menu_error_invalid_request,
  'Missing match peer': m.menu_error_missing_match_peer,
  'Missing room seat': m.menu_error_room_state_incomplete,
  'Missing room settings': m.menu_error_room_state_incomplete,
  'No CPU on that team': m.menu_error_cpu_none,
  'Only the room host can change the CPUs': m.menu_error_cpu_host_only,
  'Only the room host can remove the other waiting player':
    m.menu_error_kick_unavailable,
  'Origin refused': m.menu_error_invalid_request,
  'Request too large': m.menu_error_request_too_large,
  'Return from the current round first': m.menu_error_return_current_round,
  'Room expired': m.menu_error_room_expired,
  'Room settings changed. Review them before readying':
    m.menu_error_settings_changed,
  'Room unavailable': m.menu_error_room_unavailable,
  'Selected player changed': m.menu_error_kick_unavailable,
  'Team is full': m.menu_error_team_full
} as const satisfies Record<string, () => string>;

/** Resolves a Rust classic-menu ActionStatus code to localized user feedback. */
export const actionStatusMessage = (status: ActionStatus) => {
  if (status === ActionStatus.Ok) return '';
  const lookup: Readonly<Record<number, () => string>> = ACTION_STATUS_MESSAGES;
  const resolve = Object.hasOwn(lookup, status) ? lookup[status] : undefined;
  return resolve ? resolve() : m.menu_error();
};

/** Resolves a classic directory, admission, or readiness error to localized user feedback. */
export const menuErrorMessage = (error: unknown, data?: MenuData) => {
  if (!(error instanceof Error)) return m.menu_error();
  const text = error.message.trim();
  const lookup: Readonly<Record<string, () => string>> = NETWORK_ERROR_MESSAGES;
  const exact = Object.hasOwn(lookup, text) ? lookup[text] : undefined;
  if (exact) return exact();
  const map = CAPABILITY_MAP_ERROR.exec(text)?.[1];
  if (map) {
    return m.menu_error_match_content({
      map: data ? missionName(data, map) : map
    });
  }
  const unavailable = CAPABILITY_UNAVAILABLE_ERROR.exec(text)?.[1];
  if (unavailable) {
    return m.menu_error_item_unavailable_in_build({
      item: data ? itemName(data, unavailable) : unavailable
    });
  }
  const wrongGeneration = CAPABILITY_GENERATION_ERROR.exec(text)?.[1];
  if (wrongGeneration) {
    return m.menu_error_item_wrong_generation({
      item: data ? itemName(data, wrongGeneration) : wrongGeneration
    });
  }
  return m.menu_error();
};
