'use strict';

/**
 * Operational check for the HEROKU-01 import worker lifecycle.
 *
 * Steps (run in order against a real Heroku app):
 *   1. auth        connectivity + credentials (GET /account)
 *   2. formation   inspect the dyno formation
 *   3. up          scale the worker process to 1 (requires --confirm)
 *   4. verify-up   poll until the worker quantity is 1
 *   5. down        scale the worker process to 0 (requires --confirm)
 *   6. verify-down poll until the worker quantity is 0
 *
 * Read-only steps run by default. Steps that change scaling are dry-run
 * unless --confirm is passed explicitly. The token is only read from the
 * HEROKU_API_TOKEN environment variable (never from argv) and is never
 * printed. All output lines are JSON.
 *
 * Usage:
 *   HEROKU_API_TOKEN=... HEROKU_APP=<app> node scripts/heroku-worker-lifecycle.check.js <step> [--process-type worker] [--confirm] [--timeout-ms 120000]
 */

const API_BASE = 'https://api.heroku.com';
const API_VERSION = 'application/vnd.heroku+json; version=3';

function parseArgs(argv) {
  const args = {
    step: null,
    processType: 'worker',
    confirm: false,
    timeoutMs: 120_000,
  };
  const positional = [];
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === '--confirm') {
      args.confirm = true;
    } else if (token === '--process-type') {
      args.processType = argv[(index += 1)] ?? 'worker';
    } else if (token === '--timeout-ms') {
      args.timeoutMs = Number(argv[(index += 1)] ?? '');
    } else if (token.startsWith('--')) {
      throw new Error(`Unknown flag: ${token}`);
    } else {
      positional.push(token);
    }
  }
  if (positional.length !== 1) {
    throw new Error(
      'Expected exactly one step: auth|formation|up|verify-up|down|verify-down',
    );
  }
  args.step = positional[0];
  if (
    !['auth', 'formation', 'up', 'verify-up', 'down', 'verify-down'].includes(
      args.step,
    )
  ) {
    throw new Error(`Unknown step: ${args.step}`);
  }
  if (!Number.isSafeInteger(args.timeoutMs) || args.timeoutMs < 1000) {
    throw new Error('Invalid --timeout-ms (minimum 1000)');
  }
  return args;
}

function readConfig(env) {
  const token = env.HEROKU_API_TOKEN ?? '';
  const app = env.HEROKU_APP ?? '';
  if (token.trim() === '' || app.trim() === '') {
    throw new Error(
      'HEROKU_API_TOKEN and HEROKU_APP environment variables are required',
    );
  }
  return { token, app: app.trim() };
}

function headers(token) {
  return {
    Accept: API_VERSION,
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
  };
}

async function api(path, token, app, options = {}) {
  const url = `${API_BASE}/apps/${encodeURIComponent(app)}${path}`;
  const response = await fetch(url, {
    method: options.method ?? 'GET',
    headers: headers(token),
    body: options.body,
    signal: AbortSignal.timeout(15_000),
  });
  const text = await response.text();
  let body = null;
  try {
    body = text === '' ? null : JSON.parse(text);
  } catch {
    body = { raw: text.slice(0, 200) };
  }
  return { status: response.status, ok: response.ok, body };
}

function emit(record) {
  console.log(JSON.stringify(record));
}

function formationQuantity(formation, processType) {
  const entry = formation.find((item) => item && item.type === processType);
  return entry ? entry.quantity : null;
}

async function waitForQuantity({ token, app, processType, target, timeoutMs }) {
  const startedAt = Date.now();
  for (;;) {
    const res = await api('/formation', token, app);
    if (!res.ok) {
      throw new Error(`formation poll failed with status ${res.status}`);
    }
    const quantity = formationQuantity(res.body, processType);
    emit({ step: 'poll', processType, quantity });
    if (quantity === target) return quantity;
    if (Date.now() - startedAt > timeoutMs) {
      throw new Error(`timed out waiting for quantity ${target}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 5000));
  }
}

async function run(argv, env, emitFn = emit) {
  const args = parseArgs(argv);
  const { token, app } = readConfig(env);
  const { step, processType } = args;

  if (step === 'auth') {
    const res = await fetch(`${API_BASE}/account`, {
      headers: headers(token),
      signal: AbortSignal.timeout(15_000),
    });
    const body = await res.json();
    emitFn({
      step,
      ok: res.ok,
      email: res.ok ? (body.email ?? null) : null,
      status: res.status,
    });
    if (!res.ok) throw new Error(`auth failed with status ${res.status}`);
    return;
  }

  if (step === 'formation') {
    const res = await api('/formation', token, app);
    emitFn({
      step,
      ok: res.ok,
      status: res.status,
      formation: res.ok ? res.body : null,
    });
    if (!res.ok) throw new Error(`formation failed with status ${res.status}`);
    return;
  }

  const target = step === 'up' || step === 'verify-up' ? 1 : 0;
  if (step === 'up' || step === 'down') {
    if (!args.confirm) {
      emitFn({ step, dryRun: true, processType, target });
      const error = new Error('Refusing to change scaling without --confirm');
      error.code = 'CONFIRM_REQUIRED';
      throw error;
    }
    const res = await api('/formation', token, app, {
      method: 'PATCH',
      body: JSON.stringify({
        updates: [{ type: processType, quantity: target }],
      }),
    });
    emitFn({
      step,
      ok: res.ok,
      status: res.status,
      formation: res.ok ? res.body : null,
    });
    if (!res.ok) throw new Error(`scale failed with status ${res.status}`);
    return;
  }

  const quantity = await waitForQuantity({
    token,
    app,
    processType,
    target,
    timeoutMs: args.timeoutMs,
  });
  emitFn({ step, ok: true, processType, quantity });
}

if (require.main === module) {
  run(process.argv.slice(2), process.env).catch((error) => {
    const message = error instanceof Error ? error.message : 'unknown';
    emit({
      ok: false,
      error: message.replace(process.env.HEROKU_API_TOKEN ?? '', 'REDACTED'),
    });
    process.exit(error && error.code === 'CONFIRM_REQUIRED' ? 2 : 1);
  });
}

module.exports = {
  parseArgs,
  readConfig,
  formationQuantity,
  waitForQuantity,
  run,
};
