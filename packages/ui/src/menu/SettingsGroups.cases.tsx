// spec: docs/specs/ui/testing.md#server-rendering
import { SettingsGroups, type SettingsGroupsProps } from './SettingsGroups.tsx';

/** Localized content for a representative classic screen. */
export const sample = {
  /** Renders the sample setting identifier. */
  Field: (props: { readonly row: { id: string } }) => (
    <span>{props.row.id}</span>
  ),
  groups: [{ controls: [{ id: 'targetFps' }], name: 'Display' }],
  label: 'More settings'
} as const satisfies SettingsGroupsProps<{ id: string }>;
export default {
  /** Initial layout on both client and server. */
  initial: () => <SettingsGroups {...sample} />
};
