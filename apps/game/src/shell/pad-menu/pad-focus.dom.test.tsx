// spec: docs/specs/ui/gamepad.md#spatial-navigation
// Design section 7, check 7 (the focus manager half): the scope trap, first focus, A, B, LB/RB and slider keys, on a
// plain DOM whose rects come from `data-rect` (the test DOM has no layout).
import { afterEach, describe, expect, test } from 'bun:test';

import { createPadFocus, type PadRect } from './pad-focus.ts';
import { NAV_DOWN, NAV_RIGHT, NAV_UP } from './pad-nav.ts';

/** Reads `data-rect="x y w h"`, or the union of the children's rects for a container, else an empty rect. */
const rectOf = (element: Element): PadRect => {
  const own = element.getAttribute('data-rect');
  if (own) {
    const [x = 0, y = 0, w = 0, h = 0] = own.split(' ').map(Number);
    return { bottom: y + h, left: x, right: x + w, top: y };
  }
  return element.children.length > 0
    ? { bottom: 600, left: 0, right: 800, top: 0 }
    : { bottom: 0, left: 0, right: 0, top: 0 };
};

/** Mounts markup into a fresh stage and returns it with a focus manager over it. */
const setup = (
  markup: string,
  openKeyboard: (field: Element) => void = () => undefined
) => {
  const stage = document.createElement('div');
  stage.setAttribute('data-rect', '0 0 800 600');
  stage.innerHTML = markup;
  document.body.append(stage);
  const focus = createPadFocus({
    openKeyboard,
    rect: rectOf,
    /** The stage. */
    root: () => stage
  });
  return { focus, stage };
};

/** Finds an element by its id. */
const byId = (id: string): HTMLElement => {
  const element = document.getElementById(id);
  if (!element) throw new Error(`no #${id}`);
  return element;
};

afterEach(() => {
  document.body.innerHTML = '';
});

describe('createPadFocus', () => {
  test('disabled, aria-disabled and inert controls are skipped; [data-pad-initial] wins the first focus', () => {
    const { focus } = setup(`
      <button id="top" data-rect="0 0 100 20">Top</button>
      <button id="off" disabled data-rect="0 40 100 20">Off</button>
      <button id="aria" aria-disabled="true" data-rect="0 80 100 20">Aria</button>
      <div inert><button id="inert" data-rect="0 120 100 20">Inert</button></div>
      <div class="contents" data-pad-initial><button id="card" data-rect="0 160 100 20">Card</button></div>
    `);
    expect(focus.sync()).toBe(byId('card'));
    expect(document.activeElement).toBe(byId('card'));
    expect(focus.move(NAV_UP)).toBe(true);
    expect(document.activeElement).toBe(byId('top'));
    expect(focus.move(NAV_DOWN)).toBe(true);
    expect(document.activeElement).toBe(byId('card'));
  });

  test('without a stamp the first focus is the top-left control; an edge keeps focus (no wrap)', () => {
    const { focus } = setup(`
      <button id="b" data-rect="200 0 100 20">B</button>
      <button id="a" data-rect="0 0 100 20">A</button>
    `);
    expect(focus.sync()).toBe(byId('a'));
    expect(focus.move(NAV_RIGHT)).toBe(true);
    expect(focus.move(NAV_RIGHT)).toBe(false);
    expect(document.activeElement).toBe(byId('b'));
  });

  test('an open dialog traps focus, and closing it restores the opener', () => {
    const { focus, stage } = setup(`
      <button id="opener" data-rect="0 0 100 20">Open</button>
      <button id="behind" data-rect="0 300 100 20">Behind</button>
    `);
    focus.sync();
    const dialog = document.createElement('div');
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    dialog.setAttribute('data-rect', '100 100 400 200');
    dialog.innerHTML = `
      <button id="yes" data-rect="120 250 80 20">Yes</button>
      <button id="no" data-rect="220 250 80 20">No</button>`;
    stage.append(dialog);
    expect(focus.scope()).toBe(dialog);
    expect(focus.sync()).toBe(byId('yes'));
    // Behind lies below; the trap keeps it out of reach.
    expect(focus.move(NAV_DOWN)).toBe(false);
    expect(focus.move(NAV_RIGHT)).toBe(true);
    expect(document.activeElement).toBe(byId('no'));
    dialog.remove();
    expect(focus.sync()).toBe(byId('opener'));
    expect(document.activeElement).toBe(byId('opener'));
  });

  test('A clicks the focused control once; on a text field it opens the keyboard instead', () => {
    const opened: Element[] = [];
    const { focus } = setup(
      `<button id="go" data-rect="0 0 100 20">Go</button>
       <input id="name" type="text" data-rect="0 40 100 20" />`,
      (field) => {
        opened.push(field);
      }
    );
    let clicks = 0;
    byId('go').addEventListener('click', () => {
      clicks += 1;
    });
    focus.sync();
    expect(focus.activate()).toBe(byId('go'));
    expect(clicks).toBe(1);
    focus.move(NAV_DOWN);
    focus.activate();
    expect(opened).toEqual([byId('name')]);
    expect(clicks).toBe(1);
  });

  test('B clicks [data-pad-back]; in a modal scope without one it sends Escape', () => {
    const { focus, stage } = setup(
      `<button id="back" data-pad-back data-rect="0 500 100 20">Back</button>
       <button id="x" data-rect="0 0 100 20">X</button>`
    );
    let back = 0;
    byId('back').addEventListener('click', () => {
      back += 1;
    });
    focus.sync();
    expect(focus.back()).toBe(byId('back'));
    expect(back).toBe(1);
    const dialog = document.createElement('div');
    dialog.setAttribute('aria-modal', 'true');
    dialog.setAttribute('data-rect', '100 100 400 200');
    dialog.innerHTML = `<button id="ok" data-rect="120 250 80 20">OK</button>`;
    stage.append(dialog);
    const keys: string[] = [];
    dialog.addEventListener('keydown', (event) => keys.push(event.key));
    focus.sync();
    expect(focus.back()).toBe(byId('ok'));
    expect(keys).toEqual(['Escape']);
    expect(back).toBe(1);
  });

  test('LB and RB click the neighbour of the pressed tab and focus it; the ends stop', () => {
    const { focus } = setup(`
      <button id="t1" data-pad-tab aria-pressed="true" data-rect="0 0 60 20">1</button>
      <button id="t2" data-pad-tab aria-pressed="false" data-rect="60 0 60 20">2</button>
      <button id="body" data-rect="0 100 60 20">Body</button>
    `);
    const clicked: string[] = [];
    for (const id of ['t1', 't2'])
      byId(id).addEventListener('click', () => {
        clicked.push(id);
        for (const tab of ['t1', 't2'])
          byId(tab).setAttribute('aria-pressed', String(tab === id));
      });
    focus.sync();
    expect(focus.tab(-1)).toBeNull();
    expect(focus.tab(1)).toBe(byId('t2'));
    expect(document.activeElement).toBe(byId('t2'));
    expect(focus.tab(1)).toBeNull();
    expect(focus.tab(-1)).toBe(byId('t1'));
    expect(clicked).toEqual(['t2', 't1']);
  });

  test('a slider takes the D-pad on its axis while its value changes, and focus leaves at the end', () => {
    const { focus } = setup(`
      <div id="slider" role="slider" tabindex="0" aria-valuenow="8" aria-valuemax="10" data-rect="0 0 200 20"></div>
      <button id="next" data-rect="240 0 60 20">Next</button>
    `);
    const slider = byId('slider');
    slider.addEventListener('keydown', (event) => {
      const value = Number(slider.getAttribute('aria-valuenow'));
      if (event.key === 'ArrowRight')
        slider.setAttribute('aria-valuenow', String(Math.min(10, value + 1)));
      if (event.key === 'PageUp')
        slider.setAttribute('aria-valuenow', String(Math.min(10, value + 5)));
    });
    focus.sync();
    expect(focus.move(NAV_RIGHT)).toBe(true);
    expect(slider.getAttribute('aria-valuenow')).toBe('9');
    expect(document.activeElement).toBe(slider);
    focus.move(NAV_RIGHT);
    expect(slider.getAttribute('aria-valuenow')).toBe('10');
    expect(document.activeElement).toBe(slider);
    // At the end the key changes nothing: focus moves on.
    expect(focus.move(NAV_RIGHT)).toBe(true);
    expect(document.activeElement).toBe(byId('next'));
  });

  test('a control inside a nested scope is not a candidate of the outer scope', () => {
    const { focus } = setup(`
      <button id="a" data-rect="0 0 100 20">A</button>
      <div data-pad-scope data-rect="0 0 0 0"><button id="hidden" data-rect="0 40 100 20">H</button></div>
    `);
    // The nested scope has no area, so the stage stays the scope, and its control stays out of the stage's moves.
    focus.sync();
    expect(focus.move(NAV_DOWN)).toBe(false);
  });
});
