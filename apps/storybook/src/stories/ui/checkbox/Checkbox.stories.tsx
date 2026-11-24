// spec: docs/specs/ui/storybook.md#story-files
import { Checkbox } from '@botzin/ui/checkbox';

import preview from '#storybook/preview';

import { Gallery, Row } from '../../support.tsx';

const meta = preview.meta({
  args: { 'aria-label': 'Wind', disabled: false, tone: 'options' },
  argTypes: {
    disabled: { control: 'boolean' },
    tone: { control: 'inline-radio', options: ['options', 'lobby', 'login'] }
  },
  component: Checkbox,
  /** Draws the check box. */
  render: (args) => <Checkbox {...args} />,
  title: 'Blocks/Checkbox'
});

/** The Options screen's 20-pixel box (`botzinCheck.png`), unchecked. */
export const Default = meta.story({});

/** Checked: the tick traced from the original's checked frame. */
export const Checked = meta.story({ args: { defaultChecked: true } });

/** The room's 15-pixel wind box (`botzinCheckLobby.png`), with its darker lower and right ring. */
export const Lobby = meta.story({
  args: { defaultChecked: true, tone: 'lobby' }
});

/** The login screen's dark box (`botzinCheckLogin.png`) with its light label. */
export const Login = meta.story({
  args: { 'aria-label': undefined, children: 'Remember', tone: 'login' }
});

/** Inactive and checked: the original draws the unchecked frame; assistive technology still hears "checked". */
export const Disabled = meta.story({
  args: { defaultChecked: true, disabled: true }
});

/** A visible label two pixels right of the box, as the room's Sandbox mode toggle uses it. */
export const Labelled = meta.story({
  args: { 'aria-label': undefined, children: 'Sandbox mode' }
});

/** Every tone, unchecked and checked. */
export const Tones = meta.story({
  /** Draws each tone in both states. */
  render: () => (
    <Gallery>
      <Row label="options">
        <Checkbox aria-label="Options off" />
        <Checkbox aria-label="Options on" defaultChecked />
      </Row>
      <Row label="lobby">
        <Checkbox aria-label="Lobby off" tone="lobby" />
        <Checkbox aria-label="Lobby on" defaultChecked tone="lobby" />
      </Row>
      <Row label="login">
        <Checkbox aria-label="Login off" tone="login" />
        <Checkbox aria-label="Login on" defaultChecked tone="login" />
      </Row>
    </Gallery>
  )
});
