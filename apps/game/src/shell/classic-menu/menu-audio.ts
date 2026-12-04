// spec: docs/specs/ui/classic-menu.md#menu-audio
import { gameFileUrl } from '../../engine/assets/game-files.ts';
import {
  devicePreferences,
  watchPreferences
} from '../../engine/device-preferences.ts';

/** Returns the enabled menu button under a pointer, including its caption and icon. */
const buttonAt = (target: EventTarget | null) =>
  target instanceof Element
    ? target.closest(
        'button, [role="button"], [role="checkbox"], input[type="checkbox"]'
      )
    : null;

/** Requests menu audio through the same CORS path as the match and offline asset cache. */
const menuMedia = (route: string) => {
  const media = new Audio();
  media.crossOrigin = 'anonymous';
  media.src = gameFileUrl(route);
  return media;
};

/** Streams the original menu theme and plays the authored GUI samples for one menu stage. */
export function mountMenuAudio(stage: HTMLElement, menuVisible: boolean) {
  const events = new AbortController();
  const capture = { capture: true, signal: events.signal };
  const music = menuMedia('sound/bgm/theme.ogg');
  const button = menuMedia('sound/buttonOver.wav');
  const preview = menuMedia('sound/testing.ogg');
  let preferences = devicePreferences();
  let previewChannel: 'master' | 'music' | 'sim' = 'master';
  let inMenu = menuVisible;
  music.loop = true;
  button.preload = 'auto';

  /** A page can request playback before activation. The next gesture retries the theme. */
  const play = (media: HTMLAudioElement) => {
    void Promise.resolve(media.play()).catch(() => undefined);
  };
  /** Keeps the current menu track across navigation and leaves the match its own music. */
  const startMusic = () => {
    if (inMenu && music.paused && music.volume > 0) play(music);
  };
  /** Applies the original master gain and the selected channel's gain to each stream. */
  const mix = () => {
    const { master, music: soundtrack, muted, sim } = preferences;
    const gain = muted ? 0 : master / 100;
    music.volume = gain * (soundtrack / 100);
    button.volume = gain * (sim / 100);
    preview.volume =
      gain *
      (previewChannel === 'master' ? 1 : preferences[previewChannel] / 100);
  };
  /** Plays one cue per boundary crossing or activation, ignoring disabled controls and touch hover. */
  const cue = (event: MouseEvent) => {
    const control = buttonAt(event.target);
    if (
      !control ||
      control.matches(':disabled, [aria-disabled="true"]') ||
      button.volume === 0
    )
      return;
    if (
      event.type === 'pointerover' &&
      (('pointerType' in event && event.pointerType === 'touch') ||
        buttonAt(event.relatedTarget) === control)
    )
      return;
    button.currentTime = 0;
    play(button);
  };
  // spec: docs/specs/ui/gamepad.md#focus-ring-and-press-feedback
  /** A pad's focus move plays the hover cue the mouse gets on the original; keyboard Tab focus stays silent. */
  const focusCue = (event: FocusEvent) => {
    if (document.documentElement.getAttribute('data-input-mode') !== 'gamepad')
      return;
    const control = buttonAt(event.target);
    if (
      !control ||
      control.matches(':disabled, [aria-disabled="true"]') ||
      button.volume === 0
    )
      return;
    button.currentTime = 0;
    play(button);
  };
  mix();
  startMusic();
  for (const name of ['keydown', 'pointerdown', 'pointerup', 'click'])
    window.addEventListener(name, startMusic, capture);
  stage.addEventListener('pointerover', cue, capture);
  stage.addEventListener('click', cue, capture);
  stage.addEventListener('focusin', focusCue, capture);
  const unsubscribe = watchPreferences(() => {
    const previous = preferences;
    preferences = devicePreferences();
    const changed = (['master', 'music', 'sim'] as const).find(
      (channel) => previous[channel] !== preferences[channel]
    );
    if (changed && preview.paused) previewChannel = changed;
    mix();
    startMusic();
    if (changed && preview.paused && preview.volume > 0) play(preview);
  });
  return {
    /** Releases the media and listeners when the classic menu owner unmounts. */
    dispose() {
      events.abort();
      unsubscribe();
      for (const media of [music, button, preview]) {
        media.pause();
        media.removeAttribute('src');
        media.load();
      }
    },
    /** Starts a fresh theme on return from a match. */
    setMenu(active: boolean) {
      inMenu = active;
      if (active) startMusic();
      else {
        music.pause();
        music.currentTime = 0;
      }
    }
  };
}
