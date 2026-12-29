'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const {
  parseArgs,
  readConfig,
  formationQuantity,
  waitForQuantity,
} = require('./heroku-worker-lifecycle.check.js');

describe('heroku-worker-lifecycle check script', () => {
  it('parses steps and flags', () => {
    assert.equal(parseArgs(['auth']).step, 'auth');
    const up = parseArgs(['up', '--confirm', '--process-type', 'worker']);
    assert.equal(up.confirm, true);
    assert.equal(up.processType, 'worker');
    assert.throws(() => parseArgs(['up', '--nope']), /Unknown flag/);
    assert.throws(() => parseArgs([]), /exactly one step/);
    assert.throws(() => parseArgs(['restart']), /Unknown step/);
  });

  it('requires token and app from the environment', () => {
    assert.throws(() => readConfig({}), /HEROKU_API_TOKEN and HEROKU_APP/);
    assert.deepEqual(readConfig({ HEROKU_API_TOKEN: 't', HEROKU_APP: ' a ' }), {
      token: 't',
      app: 'a',
    });
  });

  it('reads formation quantities by process type', () => {
    const formation = [
      { type: 'web', quantity: 1 },
      { type: 'worker', quantity: 0 },
    ];
    assert.equal(formationQuantity(formation, 'worker'), 0);
    assert.equal(formationQuantity(formation, 'clock'), null);
  });

  it('polls the formation until the target quantity is visible', async () => {
    const seen = [];
    const realFetch = globalThis.fetch;
    globalThis.fetch = async () => {
      seen.push(1);
      const quantity = seen.length >= 2 ? 1 : 0;
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify([{ type: 'worker', quantity, size: 'basic' }]),
      };
    };
    try {
      const quantity = await waitForQuantity({
        token: 't',
        app: 'a',
        processType: 'worker',
        target: 1,
        timeoutMs: 60_000,
      });
      assert.equal(quantity, 1);
      assert.ok(seen.length >= 2);
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});
