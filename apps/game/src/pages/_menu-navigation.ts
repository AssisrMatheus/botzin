// spec: docs/specs/ui/classic-menu.md#match-return
import { readPageParams } from './_page-params.ts';

/** Returns the landing page remembered by a menu-launched history entry. */
export const classicLanding = (entry: unknown): string | undefined =>
  typeof entry === 'object' &&
  entry !== null &&
  'classicLanding' in entry &&
  typeof entry.classicLanding === 'string'
    ? entry.classicLanding
    : undefined;

/** Carries a directory assignment into the match shell while keeping the room and inventory mounted. */
export const menuNavigation = (page: Window) => {
  const source = classicLanding(page.history.state);
  const candidate = new URL(source ?? page.location.href, page.location.href);
  const landing =
    candidate.origin === page.location.origin
      ? candidate
      : new URL(page.location.href);
  return {
    /** Restores the channel page, dropping the just-finished match credentials. */
    home() {
      page.history.replaceState(null, '', landing.href);
    },
    href: landing.href,
    /** Makes the fragment available to the usual match boot and returns its validated page inputs. */
    play(href: string) {
      const target = new URL(href);
      if (target.origin !== landing.origin)
        throw new Error('Invalid match origin');
      if (
        (import.meta.env.DEV || import.meta.env.MODE === 'debug') &&
        landing.searchParams.has('debug')
      )
        target.searchParams.set('debug', '');
      target.searchParams.set(
        'preset',
        landing.searchParams.get('preset') ?? 'modern'
      );
      page.history.replaceState(
        { classicLanding: landing.href },
        '',
        target.href
      );
      return readPageParams(target);
    }
  };
};

/** Navigation capability supplied by the locale page. */
export type MenuNavigation = ReturnType<typeof menuNavigation>;
