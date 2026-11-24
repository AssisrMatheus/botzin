// INV-LEVERS-001, INV-LEVERS-002. A sandbox match's debug page owns this Inspector and console adapter; its commands take
// the match's sandbox route (`scenes/match/sandbox-bus.ts`), local or shared with the peer.

import type { PanelHost } from './lever-panel.ts';
import type { SimDebugSeam } from './sim-commands.ts';

/** Identifies the sandbox panel in a debug bundle and its mounted Inspector tree. */
export const SANDBOX_CONTROLS_MARKER = 'botzin-sandbox-controls';

/** The loaded content tables and the local match's debug and snapshot seams. */
export type SandboxControlsDeps = SimDebugSeam & {
  readonly content: unknown;
  /** The last tick-applied sandbox command and its session-local sequence. */
  readonly debugOutcome?: () => null | {
    applied: boolean;
    message: string;
    sequence: number;
  };
  readonly inspector?: SandboxInspectorHost;
  readonly refreshMs?: number;
};

/** Inspector host shared by the sandbox and the match lever panel. */
export type SandboxInspectorHost = PanelHost;

type Group = ReturnType<PanelHost['createParameters']>;
const REFRESH_MS = 200;

/** A JSON dictionary, narrowed at the loaded content boundary. */
const dictionary = (value: unknown): Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value))
    : {};

/** Display names mapped to content keys, keeping duplicate display names distinct. */
const definitions = (table: unknown) =>
  Object.fromEntries(
    Object.entries(dictionary(table)).map(([key, value]) => {
      const name = dictionary(value).name;
      return [
        typeof name === 'string' && name !== key ? `${name} (${key})` : key,
        key
      ] as const;
    })
  );

/** Removes both references the r187 Parameters tab keeps to a top-level group. */
const removeGroup = (group: Group) => {
  // Parameters.js exposes its row parent and owning tab at runtime.
  const { parameters, paramList } = group as unknown as {
    parameters: { groups: Group[] };
    paramList: { parent: null | { remove: (row: unknown) => void } };
  };
  paramList.parent?.remove(paramList);
  const index = parameters.groups.indexOf(group);
  if (index >= 0) parameters.groups.splice(index, 1);
};

/** Creates a select whose choices change without replacing the focused control. */
const select = (group: Group, name: string) => {
  const model = { value: '' };
  const editor = group.add(model, 'value', {}).name(name);
  // ValueSelect in r187 reads options by the selected option's display text.
  const control = editor as unknown as {
    options: Record<string, string>;
    select: HTMLSelectElement;
  };
  let previous = '';
  /** Keeps the selected key through renames and chooses the first remaining entry after removal. */
  const update = (options: Record<string, string>) => {
    const entries = Object.entries(options);
    const key = JSON.stringify(entries);
    if (key === previous) return;
    previous = key;
    const element = control.select;
    control.options = options;
    element.replaceChildren(
      ...entries.map(([label]) => {
        const option = element.ownerDocument.createElement('option');
        option.textContent = label;
        option.value = label;
        return option;
      })
    );
    const current =
      entries.find(([, value]) => value === model.value) ?? entries[0];
    element.disabled = current === undefined;
    model.value = current?.[1] ?? '';
    element.value = current?.[0] ?? '';
  };
  return { element: control.select, model, update };
};

/** Adds a read-only string control without installing the Inspector's perpetual listen loop. */
const readout = (group: Group, label: string) => {
  const editor = group.add({ value: '' }, 'value').name(label);
  // r187's ValueString owns the underlying text input.
  const { input } = editor as unknown as { input: HTMLInputElement };
  input.readOnly = true;
  return (value: string) => {
    if (input.value !== value) input.value = value;
  };
};

/** Owns the console commands, Inspector groups and their snapshot refresh timer for one local match. */
export const createSandboxControls = ({
  content,
  debugOutcome,
  inspector,
  refreshMs = REFRESH_MS,
  simDebug,
  snapshot
}: SandboxControlsDeps) => {
  const tables = dictionary(content);
  const botDefs = definitions(tables.bots);
  const weapons = definitions(tables.weapons);
  const items = definitions(dictionary(tables.fieldItems).defs);
  let disposed = false;
  let status = 'Ready';
  let lastSequence = debugOutcome?.()?.sequence;
  const feedback: ((message: string) => void)[] = [];
  /** Reports immediate command completion or refusal to both console and panel callers. */
  const report = (message: string) => {
    if (disposed) return 'Sandbox closed';
    status = message;
    for (const show of feedback) show(message);
    return message;
  };
  /** Crosses only the local session seam, including for a console reference retained after leaving. */
  const send = (command: object) => {
    if (disposed) return 'Sandbox closed';
    if (simDebug === undefined) return report('No local sandbox session');
    lastSequence = debugOutcome?.()?.sequence;
    return report(simDebug(JSON.stringify(command)) ?? 'queued');
  };
  /** Reads the same current content, operators and targets available in the Inspector. */
  const state = () => {
    const outcome = disposed ? undefined : debugOutcome?.();
    if (outcome && outcome.sequence !== lastSequence) {
      report(outcome.message);
    }
    lastSequence = outcome?.sequence;
    const frame = disposed ? undefined : snapshot();
    const bots = (frame?.entities ?? [])
      .filter((entity) => entity.kind === 'bot' && entity.life === 'alive')
      .map(({ curr, defId, id, name, team }) => ({
        defId,
        id,
        name,
        position: curr.position,
        team
      }));
    const clients =
      frame?.hud.clients.filter((client) => client.connected) ?? [];
    return {
      botDefs,
      bots,
      clients,
      items,
      phase: frame?.hud.phase,
      status,
      turnClient: frame?.hud.turnClient,
      turnNum: frame?.hud.turnNum,
      weapons
    };
  };
  const commands = {
    /** Adds the selected definition to a team. */
    addBot: (team: number, botDef: string) =>
      send({ botDef, kind: 'addBot', team }),
    /** Starts the selected client's turn. */
    forceTurn: (clientId: number) => send({ clientId, kind: 'forceTurn' }),
    /** Gives the named weapon to the target bot. */
    giveWeapon: (botId: number, weapon: string) =>
      send({ botId, kind: 'giveWeapon', weapon }),
    /** Kills one team's living bot. */
    killBot: (team: number, botId: number) =>
      send({ botId, kind: 'killBot', team }),
    /** Repeats turns for a client, or resumes rotation with null. */
    loopTurn: (clientId: null | number) => send({ clientId, kind: 'loopTurn' }),
    /** Spawns the named field item at a Torque world position. */
    spawnItem: (item: string, position: readonly number[]) =>
      Array.isArray(position) &&
      position.length === 3 &&
      position.every(Number.isFinite)
        ? send({ item, kind: 'spawnItem', position })
        : report('Position needs three finite coordinates'),
    state
  };
  const groups: Group[] = [];
  let timer: ReturnType<typeof setInterval> | undefined;
  if (inspector !== undefined) {
    /** Registers a group for disposal and marks it for the debug bundle check. */
    const group = (name: string) => {
      const row = inspector.createParameters(`Sandbox: ${name}`).close();
      row.paramList.domElement.dataset.sandbox = SANDBOX_CONTROLS_MARKER;
      groups.push(row);
      return row;
    };
    const roster = group('Roster');
    const supplies = group('Supplies');
    const turns = group('Turns');
    const team = select(roster, 'Team');
    const botDef = select(roster, 'Bot type');
    botDef.update(botDefs);
    const victim = select(roster, 'Team bot');
    const target = select(supplies, 'Target bot');
    const weapon = select(supplies, 'Weapon');
    weapon.update(weapons);
    const item = select(supplies, 'Care package');
    item.update(items);
    const location = { position: '' };
    supplies
      .add(location, 'position')
      .name('World x, y, z (blank drops beside target)');
    const client = select(turns, 'Player');
    const showTurn = readout(turns, 'Current turn');
    /** Adds a named action using the Inspector's own button. */
    const button = (row: Group, label: string, action: () => unknown) =>
      row.add({ action }, 'action').name(label);
    button(roster, 'Add bot', () =>
      team.model.value && botDef.model.value
        ? commands.addBot(Number(team.model.value), botDef.model.value)
        : report('Choose a team and bot type')
    );
    button(roster, 'Kill bot', () =>
      victim.model.value && team.model.value
        ? commands.killBot(Number(team.model.value), Number(victim.model.value))
        : report('Choose a living bot')
    );
    button(supplies, 'Give weapon', () =>
      target.model.value && weapon.model.value
        ? commands.giveWeapon(Number(target.model.value), weapon.model.value)
        : report('Choose a living bot and weapon')
    );
    button(supplies, 'Spawn care package', () => {
      const point = location.position.trim();
      const selected = state().bots.find(
        (bot) => String(bot.id) === target.model.value
      );
      // Same three-unit offset as the local sim console's spawnItemNear.
      const at = point
        ? point
            .split(/[\s,]+/u)
            .map((part) => (part ? Number(part) : Number.NaN))
        : selected && [
            selected.position[0] + 3,
            selected.position[1],
            selected.position[2]
          ];
      return at && item.model.value
        ? commands.spawnItem(item.model.value, at)
        : report('Choose an item and a target or position');
    });
    button(turns, 'Force turn', () =>
      client.model.value
        ? commands.forceTurn(Number(client.model.value))
        : report('Choose a player')
    );
    button(turns, 'Loop turn', () =>
      client.model.value
        ? commands.loopTurn(Number(client.model.value))
        : report('Choose a player')
    );
    button(turns, 'Resume rotation', () => commands.loopTurn(null));
    for (const row of groups) feedback.push(readout(row, 'Status'));
    report(status);
    /** Updates the available operators and targets from the latest authoritative snapshot. */
    const refresh = () => {
      const live = state();
      const teams = [...new Set(live.clients.map((operator) => operator.team))];
      team.update(
        Object.fromEntries(
          teams.map((id) => [`Team ${String(id)}`, String(id)])
        )
      );
      /** Labels each selectable bot with its name, ID and team. */
      const botChoices = (bots: typeof live.bots) =>
        Object.fromEntries(
          bots.map((bot) => [
            `${bot.name || bot.defId} (#${String(bot.id)}, team ${String(bot.team)})`,
            String(bot.id)
          ])
        );
      target.update(botChoices(live.bots));
      victim.update(
        botChoices(
          live.bots.filter((bot) => String(bot.team) === team.model.value)
        )
      );
      client.update(
        Object.fromEntries(
          live.clients.map((operator) => [
            `${operator.name} (#${String(operator.id)}, team ${String(operator.team)})`,
            String(operator.id)
          ])
        )
      );
      const active = live.clients.find(
        (operator) => operator.id === live.turnClient
      );
      showTurn(
        `${String(live.turnNum ?? '–')} · ${live.phase ?? 'Waiting'} · ${active?.name ?? '–'}`
      );
    };
    team.element.addEventListener('change', refresh);
    refresh();
    if (refreshMs > 0) timer = setInterval(refresh, refreshMs);
  }
  /** Releases all controls and makes stale console references inert. */
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    clearInterval(timer);
    feedback.length = 0;
    status = 'Sandbox closed';
    for (const row of groups) removeGroup(row);
    groups.length = 0;
  };
  return { commands, dispose };
};

/** Console surface published for the current sandbox. */
export type SandboxCommands = ReturnType<
  typeof createSandboxControls
>['commands'];
