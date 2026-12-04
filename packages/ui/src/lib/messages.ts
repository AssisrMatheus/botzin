// spec: docs/specs/ui/components.md#text-and-localization
// How a pure component shows localized text (owner, T-403: every UI string is a message of `@botzin/i18n`). This
// package cannot import the app's compiled messages (packages never import an app, and the app compiles Paraglide),
// so the app hands its compiled message functions down once, through `MessagesContext`, and each component resolves
// the keys it shows; a text prop overrides one string. TypeScript checks the hand-over: the app's `m` must have every
// key of `UiMessageInputs` with matching inputs, and `messages.test.ts` checks every key exists in each locale of
// `@botzin/i18n` with the same placeholders.
import { createContext } from 'solid-js';

/** Every message key this package shows, with the inputs each takes (`{}` for none). */
export type UiMessageInputs = {
  readonly hud_angle: Record<string, never>;
  readonly hud_chat: Record<string, never>;
  readonly hud_clock_unit: Record<string, never>;
  readonly hud_direction: Record<string, never>;
  readonly hud_power_scale: { readonly value: string };
  readonly hud_red_team: Record<string, never>;
  readonly hud_team_balance: Record<string, never>;
  readonly hud_white_team: Record<string, never>;
  readonly MsgGameMsgAll: Record<string, never>;
  readonly MsgGameMsgTeam: Record<string, never>;
  readonly MsgPlayerListMsg: Record<string, never>;
  readonly pad_osk_delete: Record<string, never>;
  readonly pad_osk_done: Record<string, never>;
  readonly pad_osk_label: Record<string, never>;
  readonly pad_osk_shift: Record<string, never>;
  readonly pad_osk_space: Record<string, never>;
  readonly pad_osk_symbols: Record<string, never>;
  readonly port_aria_aim: Record<string, never>;
  readonly port_aria_broadcast: Record<string, never>;
  readonly port_aria_chat_log: Record<string, never>;
  readonly port_aria_chat_message: Record<string, never>;
  readonly port_aria_inventory: Record<string, never>;
  readonly port_aria_player_list: Record<string, never>;
  readonly port_aria_power: Record<string, never>;
  readonly port_aria_round_timer: Record<string, never>;
  readonly port_aria_score: Record<string, never>;
  readonly port_debug_hud_larger: Record<string, never>;
  readonly port_debug_hud_scale: Record<string, never>;
  readonly port_debug_hud_smaller: Record<string, never>;
  readonly port_lobby_accept: Record<string, never>;
  readonly port_lobby_aria_overlay: Record<string, never>;
  readonly port_lobby_brand: Record<string, never>;
  readonly port_lobby_cancel_match: Record<string, never>;
  readonly port_lobby_close: Record<string, never>;
  readonly port_lobby_customize: Record<string, never>;
  readonly port_lobby_customize_bot: Record<string, never>;
  readonly port_lobby_customize_description: Record<string, never>;
  readonly port_lobby_customize_idle: Record<string, never>;
  readonly port_lobby_customize_nickname: Record<string, never>;
  readonly port_lobby_customize_title: Record<string, never>;
  readonly port_lobby_customize_weapon: Record<string, never>;
  readonly port_lobby_customize_weapon_none: Record<string, never>;
  readonly port_lobby_decline: Record<string, never>;
  readonly port_lobby_done: Record<string, never>;
  readonly port_lobby_find_match: Record<string, never>;
  readonly port_lobby_incoming_invite_from: { readonly nickname: string };
  readonly port_lobby_incoming_invite_title: Record<string, never>;
  readonly port_lobby_invite: Record<string, never>;
  readonly port_lobby_invite_description: Record<string, never>;
  readonly port_lobby_invite_empty: Record<string, never>;
  readonly port_lobby_invite_in_match: Record<string, never>;
  readonly port_lobby_invite_in_party: Record<string, never>;
  readonly port_lobby_invite_nickname_label: Record<string, never>;
  readonly port_lobby_invite_nickname_placeholder: Record<string, never>;
  readonly port_lobby_invite_online: Record<string, never>;
  readonly port_lobby_invite_send: Record<string, never>;
  readonly port_lobby_invite_sent: Record<string, never>;
  readonly port_lobby_invite_title: Record<string, never>;
  readonly port_lobby_mode_1x1: Record<string, never>;
  readonly port_lobby_mode_2x2: Record<string, never>;
  readonly port_lobby_mode_3x3: Record<string, never>;
  readonly port_lobby_mode_description: Record<string, never>;
  readonly port_lobby_mode_select_hint: Record<string, never>;
  readonly port_lobby_mode_tab_map_veto: Record<string, never>;
  readonly port_lobby_mode_tab_matchmaking: Record<string, never>;
  readonly port_lobby_mode_tab_private: Record<string, never>;
  readonly port_lobby_mode_title: Record<string, never>;
  readonly port_lobby_modes: Record<string, never>;
  readonly port_lobby_modes_none: Record<string, never>;
  readonly port_lobby_motd_dismiss: Record<string, never>;
  readonly port_lobby_motd_title: Record<string, never>;
  readonly port_lobby_party: Record<string, never>;
  readonly port_lobby_party_leader: Record<string, never>;
  readonly port_lobby_party_leave: Record<string, never>;
  readonly port_lobby_points: { readonly points: string };
  readonly port_lobby_private_cancel: Record<string, never>;
  readonly port_lobby_private_code_label: Record<string, never>;
  readonly port_lobby_private_code_placeholder: Record<string, never>;
  readonly port_lobby_private_copy: Record<string, never>;
  readonly port_lobby_private_create: Record<string, never>;
  readonly port_lobby_private_join: Record<string, never>;
  readonly port_lobby_private_map: Record<string, never>;
  readonly port_lobby_private_play_local: Record<string, never>;
  readonly port_lobby_private_share_code: Record<string, never>;
  readonly port_lobby_private_size: Record<string, never>;
  readonly port_lobby_queue_connecting: Record<string, never>;
  readonly port_lobby_queue_match_found: Record<string, never>;
  readonly port_lobby_queue_searching: Record<string, never>;
  readonly port_lobby_rank: { readonly rank: string };
  readonly port_lobby_rank_of: {
    readonly rank: string;
    readonly total: string;
  };
  readonly port_lobby_settings: Record<string, never>;
  readonly port_lobby_settings_audio: Record<string, never>;
  readonly port_lobby_settings_description: Record<string, never>;
  readonly port_lobby_settings_foot_ik: Record<string, never>;
  readonly port_lobby_settings_graphics: Record<string, never>;
  readonly port_lobby_settings_master_volume: Record<string, never>;
  readonly port_lobby_settings_music_volume: Record<string, never>;
  readonly port_lobby_settings_positional_audio: Record<string, never>;
  readonly port_lobby_settings_post_processing: Record<string, never>;
  readonly port_lobby_settings_quality: Record<string, never>;
  readonly port_lobby_settings_quality_high: Record<string, never>;
  readonly port_lobby_settings_quality_low: Record<string, never>;
  readonly port_lobby_settings_quality_medium: Record<string, never>;
  readonly port_lobby_settings_quality_ultra: Record<string, never>;
  readonly port_lobby_settings_sfx_volume: Record<string, never>;
  readonly port_lobby_settings_shadows: Record<string, never>;
  readonly port_lobby_unranked: Record<string, never>;
  readonly port_lobby_veto_active: Record<string, never>;
  readonly port_lobby_veto_empty: Record<string, never>;
  readonly port_lobby_veto_remaining: { readonly remaining: string };
  readonly touch_aria_layer: Record<string, never>;
  readonly touch_cancel_label: Record<string, never>;
  readonly touch_fire_label: Record<string, never>;
  readonly touch_menu_label: Record<string, never>;
  readonly touch_rotate_body: Record<string, never>;
  readonly touch_rotate_title: Record<string, never>;
};

/** A message key this package shows. */
export type UiMessageKey = keyof UiMessageInputs;

/** The keys of `UiMessageInputs` with their placeholder names, for the locale check. */
export const UI_MESSAGE_PLACEHOLDERS: {
  readonly [K in UiMessageKey]: readonly (keyof UiMessageInputs[K])[];
} = {
  hud_angle: [],
  hud_chat: [],
  hud_clock_unit: [],
  hud_direction: [],
  hud_power_scale: ['value'],
  hud_red_team: [],
  hud_team_balance: [],
  hud_white_team: [],
  MsgGameMsgAll: [],
  MsgGameMsgTeam: [],
  MsgPlayerListMsg: [],
  pad_osk_delete: [],
  pad_osk_done: [],
  pad_osk_label: [],
  pad_osk_shift: [],
  pad_osk_space: [],
  pad_osk_symbols: [],
  port_aria_aim: [],
  port_aria_broadcast: [],
  port_aria_chat_log: [],
  port_aria_chat_message: [],
  port_aria_inventory: [],
  port_aria_player_list: [],
  port_aria_power: [],
  port_aria_round_timer: [],
  port_aria_score: [],
  port_debug_hud_larger: [],
  port_debug_hud_scale: [],
  port_debug_hud_smaller: [],
  port_lobby_accept: [],
  port_lobby_aria_overlay: [],
  port_lobby_brand: [],
  port_lobby_cancel_match: [],
  port_lobby_close: [],
  port_lobby_customize: [],
  port_lobby_customize_bot: [],
  port_lobby_customize_description: [],
  port_lobby_customize_idle: [],
  port_lobby_customize_nickname: [],
  port_lobby_customize_title: [],
  port_lobby_customize_weapon: [],
  port_lobby_customize_weapon_none: [],
  port_lobby_decline: [],
  port_lobby_done: [],
  port_lobby_find_match: [],
  port_lobby_incoming_invite_from: ['nickname'],
  port_lobby_incoming_invite_title: [],
  port_lobby_invite: [],
  port_lobby_invite_description: [],
  port_lobby_invite_empty: [],
  port_lobby_invite_in_match: [],
  port_lobby_invite_in_party: [],
  port_lobby_invite_nickname_label: [],
  port_lobby_invite_nickname_placeholder: [],
  port_lobby_invite_online: [],
  port_lobby_invite_send: [],
  port_lobby_invite_sent: [],
  port_lobby_invite_title: [],
  port_lobby_mode_1x1: [],
  port_lobby_mode_2x2: [],
  port_lobby_mode_3x3: [],
  port_lobby_mode_description: [],
  port_lobby_mode_select_hint: [],
  port_lobby_mode_tab_map_veto: [],
  port_lobby_mode_tab_matchmaking: [],
  port_lobby_mode_tab_private: [],
  port_lobby_mode_title: [],
  port_lobby_modes: [],
  port_lobby_modes_none: [],
  port_lobby_motd_dismiss: [],
  port_lobby_motd_title: [],
  port_lobby_party: [],
  port_lobby_party_leader: [],
  port_lobby_party_leave: [],
  port_lobby_points: ['points'],
  port_lobby_private_cancel: [],
  port_lobby_private_code_label: [],
  port_lobby_private_code_placeholder: [],
  port_lobby_private_copy: [],
  port_lobby_private_create: [],
  port_lobby_private_join: [],
  port_lobby_private_map: [],
  port_lobby_private_play_local: [],
  port_lobby_private_share_code: [],
  port_lobby_private_size: [],
  port_lobby_queue_connecting: [],
  port_lobby_queue_match_found: [],
  port_lobby_queue_searching: [],
  port_lobby_rank: ['rank'],
  port_lobby_rank_of: ['rank', 'total'],
  port_lobby_settings: [],
  port_lobby_settings_audio: [],
  port_lobby_settings_description: [],
  port_lobby_settings_foot_ik: [],
  port_lobby_settings_graphics: [],
  port_lobby_settings_master_volume: [],
  port_lobby_settings_music_volume: [],
  port_lobby_settings_positional_audio: [],
  port_lobby_settings_post_processing: [],
  port_lobby_settings_quality: [],
  port_lobby_settings_quality_high: [],
  port_lobby_settings_quality_low: [],
  port_lobby_settings_quality_medium: [],
  port_lobby_settings_quality_ultra: [],
  port_lobby_settings_sfx_volume: [],
  port_lobby_settings_shadows: [],
  port_lobby_unranked: [],
  port_lobby_veto_active: [],
  port_lobby_veto_empty: [],
  port_lobby_veto_remaining: ['remaining'],
  touch_aria_layer: [],
  touch_cancel_label: [],
  touch_fire_label: [],
  touch_menu_label: [],
  touch_rotate_body: [],
  touch_rotate_title: []
};

/** One compiled message: Paraglide's `m.<key>`, or a stand-in in a story or test. */
export type UiMessage<Inputs> = (inputs: Inputs) => string;

/** The messages a screen of components needs: the app's compiled `m` satisfies it structurally. */
export type UiMessages = {
  readonly [K in UiMessageKey]: UiMessage<UiMessageInputs[K]>;
};

/**
 * The compiled messages, provided once above the components (`<MessagesContext value={m}>`). Optional: a component whose
 * every string comes in through props renders without it.
 */
export const MessagesContext = createContext<null | UiMessages>(null);

/**
 * The text a component shows for one message: the override when the caller passed one, else the message in the
 * current locale, else the key itself (a visible gap, never an English default baked into the component).
 * @param messages the provided messages, or null without a provider
 * @param key the message key
 * @param inputs the message's inputs
 * @param override the caller's text, which wins when set
 * @returns the text to render
 */
export const resolveText = <K extends UiMessageKey>(
  messages: null | UiMessages,
  key: K,
  inputs: UiMessageInputs[K],
  override?: string
): string => {
  if (override !== undefined) return override;
  if (messages === null) return key;
  const message: UiMessage<UiMessageInputs[K]> = messages[key];
  return message(inputs);
};
