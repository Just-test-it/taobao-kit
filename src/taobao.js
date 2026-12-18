import { runOpencliJson } from './opencli.js';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function assertItemId(id) {
  const value = String(id ?? '').trim();
  if (!/^\d{5,24}$/.test(value)) {
    throw new Error(`invalid Taobao item id: ${JSON.stringify(id)} (expected 5-24 digits)`);
  }
  return value;
}

function clampInt(value, min, max, name) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) {
    throw new Error(`${name} must be an integer between ${min} and ${max}`);
  }
  return n;
}

/**
 * Pure function: (command, params) -> argv for `opencli`.
 * Mirrors the argument definitions reported by `opencli taobao <cmd> --help -f json` (OpenCLI 2.1.0).
 */
export function buildArgs(command, params = {}, options = {}) {
  const args = buildCommandArgs(command, params);
  // `--profile` is a global OpenCLI option and must come before the site command.
  const profile = options.profile ? String(options.profile).trim() : '';
  return profile ? ['--profile', profile, ...args] : args;
}

function buildCommandArgs(command, params = {}) {
  switch (command) {
    case 'search': {
      const query = String(params.query ?? '').trim();
      if (!query) throw new Error('query is required');
      const limit = clampInt(params.limit ?? 10, 1, 40, 'limit');
      const sort = String(params.sort ?? 'default');
      if (!['default', 'sale', 'price'].includes(sort)) {
        throw new Error('sort must be one of: default, sale, price');
      }
      return ['taobao', 'search', query, '--limit', String(limit), '--sort', sort, '-f', 'json'];
    }
    case 'detail':
      return ['taobao', 'detail', assertItemId(params.id), '-f', 'json'];
    case 'sku':
      // Only available once OpenCLI ships the `sku` command (upstream main after 2.1.0).
      return ['taobao', 'sku', assertItemId(params.id), '-f', 'json'];
    case 'reviews': {
      const limit = clampInt(params.limit ?? 10, 1, 20, 'limit');
      return ['taobao', 'reviews', assertItemId(params.id), '--limit', String(limit), '-f', 'json'];
    }
    case 'cart': {
      const limit = clampInt(params.limit ?? 20, 1, 50, 'limit');
      return ['taobao', 'cart', '--limit', String(limit), '-f', 'json'];
    }
    case 'add-cart': {
      const args = ['taobao', 'add-cart', assertItemId(params.id)];
      if (params.spec) args.push('--spec', String(params.spec));
      if (params.dryRun) args.push('--dry-run');
      args.push('-f', 'json');
      return args;
    }
    case 'whoami':
      return ['taobao', 'whoami', '-f', 'json'];
    case 'login': {
      const timeout = clampInt(params.timeout ?? 300, 10, 900, 'timeout');
      return ['taobao', 'login', '--timeout', String(timeout), '-f', 'json'];
    }
    default:
      throw new Error(`unknown taobao command: ${command}`);
  }
}

/**
 * Client around `opencli taobao ...`.
 * - Calls are serialized through a minimum interval (default 10 s) to be gentle with Taobao.
 * - `runner` is injectable for tests.
 */
export function createTaobaoClient({
  runner = runOpencliJson,
  minIntervalMs = Number(process.env.TAOBAO_KIT_MIN_INTERVAL_MS ?? 10000),
  profile = process.env.TAOBAO_KIT_PROFILE || undefined,
  now = Date.now,
  sleepFn = sleep,
} = {}) {
  let lastStart = -Infinity;
  let queue = Promise.resolve();

  async function throttle() {
    if (!(minIntervalMs > 0)) return;
    const wait = lastStart + minIntervalMs - now();
    if (wait > 0) await sleepFn(wait);
    lastStart = now();
  }

  function call(command, params) {
    const args = buildArgs(command, params, { profile });
    const run = queue.then(async () => {
      await throttle();
      return runner(args);
    });
    // Keep the queue alive even if one call fails.
    queue = run.catch(() => {});
    return run;
  }

  return {
    call,
    buildArgs,
    search: (params) => call('search', params),
    detail: (params) => call('detail', params),
    sku: (params) => call('sku', params),
    reviews: (params) => call('reviews', params),
    cart: (params = {}) => call('cart', params),
    addCart: (params) => call('add-cart', params),
    whoami: () => call('whoami', {}),
    login: (params = {}) => call('login', params),
    async listCommands() {
      const help = await runner(['taobao', '--help', '-f', 'json']);
      return Array.isArray(help?.commands) ? help.commands.map((c) => c.name) : [];
    },
  };
}