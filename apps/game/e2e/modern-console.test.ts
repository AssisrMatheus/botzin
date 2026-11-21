// spec: docs/specs/game/scenes/validation.md#the-harness
import { describe, expect, test } from 'bun:test';

import {
  consoleProblems,
  parseConsole,
  parseErrors
} from './modern-console.ts';

describe('the modern harness console check', () => {
  test('reads agent-browser console and errors JSON', () => {
    const console = parseConsole(
      '{"success":true,"data":{"messages":[{"text":"hi","type":"log"},{"text":"e1","type":"error"}]},"error":null}'
    );
    const errors = parseErrors(
      '{"success":true,"data":{"errors":[{"text":"Error: boom","url":null}]},"error":null}'
    );

    expect(console).toEqual([
      { text: 'hi', type: 'log' },
      { text: 'e1', type: 'error' }
    ]);
    expect(errors).toEqual([{ text: 'Error: boom', url: null }]);
    expect(parseConsole('not json')).toEqual([]);
  });

  test('a three.js uncaptured WebGPU validation error fails', () => {
    expect(
      consoleProblems(
        [
          {
            text: 'WebGPURenderer: Uncaptured WebGPU GPUValidationError: Destroyed texture used in a submit.',
            type: 'error'
          }
        ],
        []
      )
    ).toHaveLength(1);
  });

  test("Chrome's WebGPU warnings and page errors fail; logs and other warnings pass", () => {
    const problems = consoleProblems(
      [
        { text: 'ready', type: 'log' },
        { text: '[vite] connected.', type: 'debug' },
        { text: 'some deprecation', type: 'warning' },
        { text: 'WebGPU: too many warnings, no more...', type: 'warning' }
      ],
      [{ text: 'TypeError: x is undefined', url: null }]
    );

    expect(problems).toEqual([
      'warning: WebGPU: too many warnings, no more...',
      'page error: TypeError: x is undefined'
    ]);
  });

  test('a problem names the harness step it came after', () => {
    expect(
      consoleProblems(
        [
          { text: 'modern-harness: mix r-ultra', type: 'info' },
          { text: 'modern-harness: mix r+traa', type: 'info' },
          { text: 'GPUValidationError: Destroyed texture', type: 'error' }
        ],
        []
      )
    ).toEqual(['[mix r+traa] error: GPUValidationError: Destroyed texture']);
  });

  test('a clean page has no problems', () => {
    expect(consoleProblems([{ text: 'hi', type: 'info' }], [])).toEqual([]);
  });
});
