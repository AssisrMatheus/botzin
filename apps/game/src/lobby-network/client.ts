/** Typed lobby I/O entry point for the game shell. */
// spec: docs/specs/networking/lobby.md#control-protocol
export {
  connectLobby,
  type LobbyAppearance,
  type LobbyLaunch,
  type LobbyOptions,
  type LobbyState,
  type TeamSize
} from '@botzin/relay-transport/lobby-client';
