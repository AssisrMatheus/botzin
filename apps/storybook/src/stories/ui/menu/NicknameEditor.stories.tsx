import { NicknameEditor, type NicknameEditorProps } from '@botzin/ui/menu';
import { createSignal } from 'solid-js';
import { fn } from 'storybook/test';

// spec: docs/specs/ui/storybook.md#story-files
import preview from '#storybook/preview';

/** The Portuguese strings the game ships for the same editor. */
const portuguese = {
  cancel: 'Cancelar',
  label: 'Apelido',
  save: 'Salvar',
  title: 'Editar apelido'
} as const;

const meta = preview.meta({
  args: {
    cancel: 'Cancel',
    label: 'Nickname',
    onCancel: fn(),
    onChange: fn(),
    onSave: fn(),
    open: true,
    save: 'Save',
    title: 'Edit nickname',
    valid: true,
    value: 'Guest'
  },
  component: NicknameEditor,
  /** Edit directly in the same bounded screen as the game. */
  render: (args: NicknameEditorProps) => {
    const [value, change] = createSignal(args.value);
    return (
      <div class="relative h-250 w-360">
        <NicknameEditor
          {...args}
          value={value()}
          valid={Boolean(value().trim())}
          onChange={(next) => {
            change(next);
            args.onChange(next);
          }}
          onCancel={() => {
            change(args.value);
            args.onCancel();
          }}
          onSave={() => {
            change(value().trim());
            args.onSave();
          }}
        />
      </div>
    );
  },
  title: 'Blocks/NicknameEditor'
});

/** The single-field guest editor, opened on the current name. */
export const Default = meta.story({});

/** The same editor in Portuguese, the game's other locale. */
export const Portuguese = meta.story({
  args: { ...portuguese, value: 'Visitante-ce359a' }
});

/** A cleared field: Save stays inactive until the name has a character. */
export const Empty = meta.story({ args: { value: '' } });

/** A name at the 32-character limit scrolls inside the field. */
export const LongName = meta.story({
  args: { value: 'Visitante-ce359a-do-Rio-Bravo-01' }
});

/** The directory refused the name: the field is marked and the reason takes the display's second row, where the NIP row was. */
export const Rejected = meta.story({
  args: {
    error: 'Action unavailable',
    value: 'Joana'
  }
});

/** The directory refused the name, in Portuguese. */
export const RejectedPortuguese = meta.story({
  args: {
    ...portuguese,
    error: 'Ação indisponível',
    value: 'Joana'
  }
});

/** The rename is in flight: the field and both actions hold until the directory answers. */
export const Saving = meta.story({ args: { busy: true, value: 'Joana' } });

/** A guest who can log in: the strip's free segment holds the account button. */
export const WithAccount = meta.story({
  args: { account: { label: 'Log in', onClick: fn() } }
});
