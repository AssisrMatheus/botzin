import { defineConfig } from 'eslint/config';

const MESSAGE =
  'Simulation code is deterministic: receive time and randomness through typed arguments.';

/**
 * Determinism rules for game-simulation code. Peers replay the same inputs and
 * must reach the same state, so wall-clock time, timers and unseeded randomness
 * are forbidden. Spread it into a workspace config with its own `files`.
 */
export default defineConfig([
  {
    rules: {
      'no-restricted-globals': [
        'error',
        { message: MESSAGE, name: 'setInterval' },
        { message: MESSAGE, name: 'setTimeout' }
      ],
      'no-restricted-syntax': [
        'error',
        {
          message: MESSAGE,
          selector:
            "CallExpression[callee.object.name='Date'][callee.property.name='now']"
        },
        {
          message: MESSAGE,
          selector: "NewExpression[callee.name='Date'][arguments.length=0]"
        },
        {
          message: MESSAGE,
          selector:
            "CallExpression[callee.object.name='Math'][callee.property.name='random']"
        },
        {
          message: MESSAGE,
          selector:
            "CallExpression[callee.object.name='performance'][callee.property.name='now']"
        }
      ]
    }
  }
]);
