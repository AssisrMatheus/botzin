// spec: docs/specs/game/scenes/match.md#sandbox-controls
import { Button } from '@botzin/ui/button';
import { menuPart } from '@botzin/ui/menu';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectItemIndicator,
  SelectLabel,
  SelectTrigger,
  SelectValue
} from '@botzin/ui/select';
import { createMemo, createSignal, For, onSettled, Show } from 'solid-js';

import type { GameBus } from '../game-bus.ts';
import type { SandboxCommand, SandboxView } from '../sandbox-events.ts';

import { m } from '../../../__generated__/paraglide/messages.js';
import { HotkeysProvider } from '../shortcuts/HotkeysProvider.tsx';

const actions = {
  addBot: m.sandbox_add_bot,
  forceTurn: m.sandbox_start_turn,
  giveWeapon: m.sandbox_give_weapon,
  killBot: m.sandbox_remove_bot,
  loopTurn: m.sandbox_repeat_turn,
  resume: m.sandbox_resume_turns,
  spawnItem: m.sandbox_drop_item
};
type Action = keyof typeof actions;

/** Shows normal command states in the player's language and preserves specific simulation errors. */
const statusLabel = (status: string | undefined) => {
  switch (status?.toLowerCase()) {
    case 'applied':
      return m.sandbox_applied();
    case 'queued':
      return m.sandbox_waiting();
    case 'ready':
      return m.sandbox_ready();
    default:
      return status ?? '';
  }
};

type SandboxOption = {
  readonly label: string;
  readonly value: string;
};

/** Keeps the operator's selection when still present in the refreshed roster, else falls back to the first option. */
const resolveOption = (
  options: readonly SandboxOption[],
  selected: null | string
): null | string =>
  selected !== null && options.some((option) => option.value === selected)
    ? selected
    : (options[0]?.value ?? null);

/** Escape-menu sandbox controls; only the active scene can answer a roster query. */
export function SandboxPanel(props: { readonly bus: GameBus }) {
  const [view, setView] = createSignal<SandboxView>();
  const [open, setOpen] = createSignal(false);
  const [action, setAction] = createSignal<Action>('addBot');
  const actionOptions = createMemo<readonly SandboxOption[]>(() =>
    (Object.keys(actions) as Action[]).map((key) => ({
      label: actions[key](),
      value: key
    }))
  );
  const teamOptions = createMemo<readonly SandboxOption[]>(() => [
    { label: m.sandbox_red(), value: '1' },
    { label: m.sandbox_white(), value: '2' }
  ]);
  const botDefOptions = createMemo<readonly SandboxOption[]>(() =>
    (view()?.botDefs ?? []).map((name) => ({ label: name, value: name }))
  );
  const botOptions = createMemo<readonly SandboxOption[]>(() =>
    (view()?.bots ?? []).map((row) => ({
      label: row.name,
      value: String(row.id)
    }))
  );
  const weaponOptions = createMemo<readonly SandboxOption[]>(() =>
    (view()?.weapons ?? []).map((name) => ({ label: name, value: name }))
  );
  const itemOptions = createMemo<readonly SandboxOption[]>(() =>
    (view()?.items ?? []).map((name) => ({ label: name, value: name }))
  );
  const clientOptions = createMemo<readonly SandboxOption[]>(() =>
    (view()?.clients ?? []).map((row) => ({
      label: row.name,
      value: String(row.id)
    }))
  );
  onSettled(() => {
    const off = props.bus.onEvent((event) => {
      if (event.type === 'sandbox/view') setView(event.view);
    });
    /** Refresh moving targets while the operator is choosing one. */
    const query = () => {
      if (open()) props.bus.emit({ type: 'sandbox/query' });
    };
    const timer = window.setInterval(query, 1000);
    return () => {
      window.clearInterval(timer);
      off();
    };
  });
  return (
    <div class={menuPart({ part: 'sandboxPanel' })}>
      <Button
        aria-expanded={open() ? 'true' : 'false'}
        onClick={() => {
          setOpen(!open());
          props.bus.emit({ type: 'sandbox/query' });
        }}
      >
        {m.menu_sandbox()}
      </Button>
      <Show when={open()}>
        <HotkeysProvider exclusive scope="sandbox-panel">
          <form
            aria-label={m.menu_sandbox()}
            onSubmit={(event) => {
              event.preventDefault();
              const current = view();
              const command =
                current &&
                selectedSandboxCommand(
                  action(),
                  new FormData(event.currentTarget),
                  current
                );
              if (command) props.bus.emit({ command, type: 'sandbox/command' });
            }}
          >
            <SandboxSelect
              label={m.sandbox_action()}
              name="action"
              options={actionOptions()}
              value={action()}
              onValueChange={(next) => {
                if (Object.hasOwn(actions, next)) setAction(next as Action);
              }}
            />
            <Show when={action() === 'addBot'}>
              <SandboxSelect
                label={m.sandbox_team()}
                name="team"
                options={teamOptions()}
              />
              <SandboxSelect
                label={m.sandbox_bot()}
                name="definition"
                options={botDefOptions()}
                required
              />
            </Show>
            <Show
              when={['giveWeapon', 'killBot', 'spawnItem'].includes(action())}
            >
              <SandboxSelect
                label={m.sandbox_target()}
                name="bot"
                options={botOptions()}
                required
              />
            </Show>
            <Show when={action() === 'giveWeapon'}>
              <SandboxSelect
                label={m.sandbox_weapon()}
                name="weapon"
                options={weaponOptions()}
                required
              />
            </Show>
            <Show when={action() === 'spawnItem'}>
              <SandboxSelect
                label={m.sandbox_item()}
                name="item"
                options={itemOptions()}
                required
              />
            </Show>
            <Show when={action() === 'forceTurn' || action() === 'loopTurn'}>
              <SandboxSelect
                label={m.sandbox_player()}
                name="client"
                options={clientOptions()}
                required
              />
            </Show>
            <Button type="submit" disabled={!view()}>
              {m.sandbox_apply()}
            </Button>
            <output>{statusLabel(view()?.status)}</output>
          </form>
        </HotkeysProvider>
      </Show>
    </div>
  );
}

/** Builds a command from named fields against the current sandbox roster. */
export function selectedSandboxCommand(
  action: Action,
  data: FormData,
  view: SandboxView
): SandboxCommand | undefined {
  const bot = view.bots.find((row) => String(row.id) === data.get('bot'));
  const client = view.clients.find(
    (row) => String(row.id) === data.get('client')
  );
  switch (action) {
    case 'addBot': {
      const botDef = data.get('definition');
      const team = Number(data.get('team'));
      return (team === 1 || team === 2) &&
        typeof botDef === 'string' &&
        view.botDefs.includes(botDef)
        ? { botDef, kind: action, team }
        : undefined;
    }
    case 'forceTurn':
    case 'loopTurn':
      return client ? { clientId: client.id, kind: action } : undefined;
    case 'giveWeapon': {
      const weapon = data.get('weapon');
      return bot && typeof weapon === 'string' && view.weapons.includes(weapon)
        ? { botId: bot.id, kind: action, weapon }
        : undefined;
    }
    case 'killBot':
      return bot ? { botId: bot.id, kind: action, team: bot.team } : undefined;
    case 'resume':
      return { clientId: null, kind: 'loopTurn' };
    case 'spawnItem': {
      const item = data.get('item');
      return bot && typeof item === 'string' && view.items.includes(item)
        ? { item, kind: action, position: bot.position }
        : undefined;
    }
  }
}

/** Shared original-styled dropdown wired to `FormData` submission inside the sandbox form. */
function SandboxSelect(props: {
  readonly label: string;
  readonly name: string;
  readonly onValueChange?: (value: string) => void;
  readonly options: readonly SandboxOption[];
  readonly required?: boolean;
  readonly value?: null | string;
}) {
  const [selected, setSelected] = createSignal<null | string>(null);
  const current = createMemo(() =>
    props.value !== undefined
      ? props.value
      : resolveOption(props.options, selected())
  );
  return (
    <div class="grid gap-2">
      <Select
        items={[...props.options]}
        name={props.name}
        required={props.required}
        value={current()}
        onValueChange={(next) => {
          if (next === null) return;
          setSelected(next);
          props.onValueChange?.(next);
        }}
      >
        <SelectLabel>{props.label}</SelectLabel>
        <SelectTrigger size="sm">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <For each={props.options} keyed={(option) => option.value}>
            {(option) => (
              <SelectItem value={option().value}>
                {option().label}
                <SelectItemIndicator />
              </SelectItem>
            )}
          </For>
        </SelectContent>
      </Select>
    </div>
  );
}
