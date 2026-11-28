// spec: docs/specs/ui/touch.md#fullscreen
import { describe, expect, test } from 'bun:test';

import {
  canFullscreen,
  type FullscreenDocument,
  keepFullscreen
} from './fullscreen.ts';

/**
 * A pointer lift of one type.
 * @param pointerType the device
 * @returns the event
 */
const lift = (pointerType: string) =>
  Object.assign(new Event('pointerup'), { pointerType });

/**
 * A document whose fullscreen request is recorded and resolves at once.
 * @param standard whether it has the standard `requestFullscreen` (else only `webkitRequestFullscreen`)
 * @returns the document and the recording
 */
const fakeDocument = (standard = true) => {
  const asked: string[] = [];
  const doc = Object.assign(new EventTarget(), {
    documentElement: {} as FullscreenDocument['documentElement'],
    fullscreenElement: null as Element | null
  });
  const root = { tagName: 'HTML' } as unknown as Element;
  doc.documentElement = Object.assign(
    root,
    standard
      ? {
          /**
           * Records the request and enters fullscreen.
           * @param options the options
           * @returns a resolved promise
           */
          requestFullscreen: (options?: FullscreenOptions) => {
            asked.push(`request ${String(options?.navigationUI)}`);
            doc.fullscreenElement = root;
            return Promise.resolve();
          }
        }
      : {
          /** Records the prefixed request. */
          webkitRequestFullscreen: () => {
            asked.push('webkit');
          }
        }
  );
  return { asked, doc };
};

describe('keepFullscreen', () => {
  test('a finger lift asks for fullscreen, then locks landscape; a mouse never asks; full screen asks no more', async () => {
    const { asked, doc } = fakeDocument();
    const stop = keepFullscreen(doc, (orientation) => {
      asked.push(`lock ${orientation}`);
      return Promise.resolve();
    });
    doc.dispatchEvent(lift('mouse'));
    expect(asked).toEqual([]);
    doc.dispatchEvent(lift('touch'));
    // The request, the lock and the request's end settle.
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(asked).toEqual(['request hide', 'lock landscape']);
    doc.dispatchEvent(lift('touch'));
    expect(asked).toHaveLength(2);
    // The player left full screen with a system gesture: the next lift asks again.
    doc.fullscreenElement = null;
    doc.dispatchEvent(lift('touch'));
    expect(asked.at(-1)).toBe('request hide');
    stop();
    doc.fullscreenElement = null;
    const before = asked.length;
    doc.dispatchEvent(lift('touch'));
    expect(asked).toHaveLength(before);
  });

  test('iPadOS uses the prefixed request; an iPhone browser (no request at all) is left alone', () => {
    const { asked, doc } = fakeDocument(false);
    keepFullscreen(doc, undefined);
    doc.dispatchEvent(lift('touch'));
    expect(asked).toEqual(['webkit']);
    const iphone = Object.assign(new EventTarget(), {
      documentElement: {} as FullscreenDocument['documentElement']
    });
    expect(canFullscreen(iphone)).toBe(false);
    expect(() => {
      keepFullscreen(iphone, undefined)();
    }).not.toThrow();
  });
});
