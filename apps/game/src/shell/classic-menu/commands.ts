// spec: docs/specs/ui/classic-menu.md#control-layout
// Identifiers in the shipped .gui files. Never evaluate a TorqueScript command in the browser.
import {
  MenuAction,
  MenuOverlay,
  MenuScreen,
  type MenuSnapshot
} from '@botzin/classic-menu/classic-menu-wasm';

type Action = readonly [MenuAction, number?, number?];

/** Source control commands mapped to the classic-menu WASM action IDs. */
const actions: Readonly<Record<string, Action>> = {
  'AvatarMenuGui.saveLayout();': [MenuAction.Back],
  'buyItem();': [MenuAction.ShopBuyItem],
  'Canvas.popDialog(CreateGameDlg);': [MenuAction.Back],
  'Canvas.popDialog(InGameDlg);': [MenuAction.MatchCloseOverlay],
  'Canvas.pushDialog(CreateGameDlg);': [MenuAction.OpenCreateGame],
  'Canvas.setContent(avatarMenuGui);': [MenuAction.OpenAvatar],
  'Canvas.setContent(creditsMenuGui);': [MenuAction.OpenCredits],
  'Canvas.setContent(helpMenuGui);': [MenuAction.OpenHelp],
  'Canvas.setContent(mainMenuGui);': [MenuAction.Back],
  'closeOptionsMenu();': [MenuAction.Back],
  'gameLobbyChangeTeam();': [MenuAction.LobbyChangeTeam],
  'GameLobbyGui.leaveGame();': [MenuAction.LeaveLobby],
  'gameLobbyReady();': [MenuAction.LobbyToggleReady],
  'gameLobbyStartMission();': [MenuAction.LobbyStartMission],
  'gameLobbyToggleWind();': [MenuAction.LobbyToggleWind],
  'openOptionsMenu(false);': [MenuAction.OpenOptions],
  'openOptionsMenu(true);': [MenuAction.OpenOptions],
  'sellItem();': [MenuAction.ShopSellItem],
  'ServerListMenuGui.goBack();': [MenuAction.Back]
};

/** Commands with a single numeric argument and their matching ABI action. */
const numeric: Readonly<Record<string, MenuAction>> = {
  drawItemClass: MenuAction.ShopSelectTab,
  drawOptions: MenuAction.OptionsSelectTab,
  GameLobbyChangeBot: MenuAction.LobbyChangeBot,
  gameLobbyChangeMission: MenuAction.LobbySelectMission,
  gameLobbyChangeNumBotz: MenuAction.LobbySelectNumBotz,
  gameLobbyChangeTurnTime: MenuAction.LobbySelectTurnTime,
  'ObjView.ChangeModel': MenuAction.AvatarCycleBot,
  openServerList: MenuAction.OpenServerList
};

/** Looks up one declared action and its arguments. Commands handled by network I/O stay in the container. */
export function menuAction(command: string): Action | undefined {
  if (
    command.includes('$G2_MissionType') &&
    command.startsWith('openServerList(')
  )
    return [MenuAction.OpenServerList, 888];
  const match = /^([\w.]+)\((-?\d+)\);$/u.exec(command);
  const action = numeric[match?.[1] ?? ''];
  if (action !== undefined) return [action, Number(match?.[2])];
  const stat = /^ChangeAttribute\((ST|SP|IQ|HT)Val, ([01])\);$/u.exec(command);
  if (stat)
    return [
      MenuAction.AvatarChangeAttr,
      ['ST', 'SP', 'IQ', 'HT'].indexOf(stat[1] ?? ''),
      Number(stat[2])
    ];
  return actions[command];
}

/** The command of each screen's own Back control, which the top-bar Exit runs instead of quitting. */
const backCommands: Readonly<Partial<Record<MenuScreen, string>>> = {
  [MenuScreen.Avatar]: 'AvatarMenuGui.saveLayout();',
  [MenuScreen.Credits]: 'Canvas.setContent(mainMenuGui);',
  [MenuScreen.GameLobby]: 'GameLobbyGui.leaveGame();',
  [MenuScreen.Help]: 'Canvas.setContent(mainMenuGui);',
  [MenuScreen.Options]: 'closeOptionsMenu();',
  [MenuScreen.ServerList]: 'ServerListMenuGui.goBack();'
};

/**
 * The command the top-bar Exit runs from this menu state: the Back control of the open overlay or screen, so its
 * side effects are the same as clicking that control (`go_back`, `packages/classic-menu/src/state.rs`).
 * @param state the menu snapshot
 * @returns the command, or undefined on the main menu (Exit then closes the tab) and during a match
 */
// spec: docs/specs/ui/classic-menu.md#leaving-the-page
export function exitBack(
  state: Pick<MenuSnapshot, 'overlay' | 'screen'>
): string | undefined {
  if (state.overlay === MenuOverlay.CreateGame)
    return 'Canvas.popDialog(CreateGameDlg);';
  if (state.overlay !== MenuOverlay.None) return undefined;
  return backCommands[state.screen];
}
