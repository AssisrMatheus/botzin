// spec: docs/specs/ui/testing.md#server-rendering
import { NicknameEditor, type NicknameEditorProps } from './NicknameEditor.tsx';

/** A returning guest edits their display name. */
export const sample = {
  cancel: 'Cancel',
  label: 'Nickname',
  /** Leaves the sample open. */
  onCancel: () => undefined,
  /** Keeps the sample text fixed. */
  onChange: () => undefined,
  /** Leaves the sample visible. */
  onSave: () => undefined,
  open: false,
  save: 'Save',
  title: 'Edit nickname',
  valid: true,
  value: 'Guest'
} satisfies NicknameEditorProps;

export default {
  /** Initial menu with the editor closed, before the player activates their name. */
  initial: () => <NicknameEditor {...sample} />
};
