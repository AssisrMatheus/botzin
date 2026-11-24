// spec: docs/specs/ui/storybook.md#story-files
import {
  TEXT_FIELD_PROFILES,
  TEXT_FIELD_SIZES,
  TEXT_FIELD_SURFACES,
  TextField
} from '@botzin/ui/text-field';

import preview from '#storybook/preview';

const meta = preview.meta({
  args: {
    'aria-label': 'Room name',
    class: 'w-180',
    defaultValue: 'Botzin Arena',
    disabled: false,
    profile: 'body',
    size: 'md',
    surface: 'inset'
  },
  argTypes: {
    disabled: { control: 'boolean' },
    profile: { control: 'select', options: [...TEXT_FIELD_PROFILES] },
    size: { control: 'inline-radio', options: [...TEXT_FIELD_SIZES] },
    surface: { control: 'inline-radio', options: [...TEXT_FIELD_SURFACES] }
  },
  component: TextField,
  /** Draws the text field. */
  render: (args) => <TextField {...args} />,
  title: 'Blocks/TextField'
});

/** Standalone cyan input well with indigo hairline border, for options and modal dialogs. */
export const Default = meta.story({});

/** Transparent embedded field (`GuiBotzin01EditTextProfile`) over authored chat bar art. */
export const EmbeddedChat = meta.story({
  args: {
    'aria-label': 'Lobby chat',
    defaultValue: 'Good luck!',
    profile: 'chat',
    surface: 'embedded'
  }
});

/** Ozone 12 digital field (`GuiBotzin02EditTextProfile`) used in login and contact search. */
export const Digital = meta.story({
  args: {
    'aria-label': 'Nickname',
    defaultValue: 'Player1',
    profile: 'digital',
    size: 'sm'
  }
});

/** Masked password input (`GuiBotzin02eTextProfile`) used for locked rooms and prompts. */
export const Password = meta.story({
  args: {
    'aria-label': 'Password',
    defaultValue: 'secret',
    profile: 'digital-lg',
    type: 'password'
  }
});

/** Inactive field: muted text, out of tab order. */
export const Disabled = meta.story({
  args: {
    defaultValue: 'Disabled',
    disabled: true
  }
});
