// spec: docs/specs/ui/classic-menu.md#onboarding
// The menu's DOM tests start as a player who already chose a starting experience, so the onboarding screen does not
// cover the screens they drive. A test of the onboarding screen itself removes the key first (`forgetOnboarding`).
import { beforeEach } from 'bun:test';

beforeEach(() => {
  localStorage.setItem('botzin.onboarding.v1', 'test');
});
