// spec: docs/specs/ui/testing.md#server-rendering
// The server-rendering cases of `TextField` (`TextField.test.tsx`).
import { TextField } from './TextField.tsx';

export default {
  /** Standalone inset field with default value. */
  default: () => (
    <TextField aria-label="Room name" defaultValue="Botzin Arena" />
  ),
  /** Digital profile (`GuiBotzin02EditTextProfile`) in small size. */
  digital: () => (
    <TextField
      aria-label="Nickname"
      defaultValue="Guest"
      profile="digital"
      size="sm"
    />
  ),
  /** Disabled field. */
  disabled: () => (
    <TextField aria-label="Locked" defaultValue="Disabled" disabled />
  ),
  /** Embedded transparent field over authored menu art (`GuiBotzin01EditTextProfile`). */
  embeddedChat: () => (
    <TextField
      aria-label="Chat"
      profile="chat"
      size="fill"
      surface="embedded"
    />
  ),
  /** Large digital password field (`GuiBotzin02eTextProfile`). */
  password: () => (
    <TextField
      aria-label="Password"
      maxlength={15}
      profile="digital-lg"
      type="password"
    />
  )
};
