import test from 'node:test';
import assert from 'node:assert/strict';
import { assertItemId, buildArgs, createTaobaoClient } from '../src/taobao.js';
import { parseJsonOutput } from '../src/opencli.js';

test('buildArgs: search defaults and options', () => {
  assert.deepEqual(buildArgs('search', { query: '机械键盘' }), [
    'taobao',
    'search',
    '机械键盘',
    '--limit',
    '10',
    '--sort',
    'default',
    '-f',
    'json',
  ]);
  assert.deepEqual(buildArgs('search', { query: 'x', limit: '5', sort: 'sale' }), [
    'taobao',
    'search',
    'x',
    '--limit',
    '5',
    '--sort',
    'sale',
    '-f',
    'json',
  ]);
  assert.throws(() => buildArgs('search', { query: 'x', sort: 'hot' }), /sort/);
  assert.throws(() => buildArgs('search', { query: 'x', limit: 41 }), /limit/);
  assert.throws(() => buildArgs('search', { query: '   ' }), /query/);
});

test('buildArgs: detail / sku / reviews / cart / add-cart', () => {
  assert.deepEqual(buildArgs('detail', { id: '827563850178' }), [
    'taobao',
    'detail',
    '827563850178',
    '-f',
    'json',
  ]);
  assert.throws(() => assertItemId('abc'), /invalid Taobao item id/);
  assert.throws(() => assertItemId('123'), /invalid Taobao item id/);
  assert.deepEqual(buildArgs('sku', { id: '123456' }), ['taobao', 'sku', '123456', '-f', 'json']);
  assert.deepEqual(buildArgs('reviews', { id: '123456', limit: 5 }), [
    'taobao',
    'reviews',
    '123456',
    '--limit',
    '5',
    '-f',
    'json',
  ]);
  assert.deepEqual(buildArgs('cart', {}), ['taobao', 'cart', '--limit', '20', '-f', 'json']);
  assert.deepEqual(buildArgs('add-cart', { id: '123456', spec: '红色 XL', dryRun: true }), [
    'taobao',
    'add-cart',
    '123456',
    '--spec',
    '红色 XL',
    '--dry-run',
    '-f',
    'json',
  ]);
  assert.deepEqual(buildArgs('whoami', {}), ['taobao', 'whoami', '-f', 'json']);
});

test('client passes built argv to runner and returns its result', async () => {
  const seen = [];
  const client = createTaobaoClient({
    minIntervalMs: 0,
    runner: async (args) => {
      seen.push(args);
      return [{ rank: 1, title: '测试', price: '¥9.9' }];
    },
  });
  const out = await client.search({ query: '键盘', limit: 3 });
  assert.equal(seen.length, 1);
  assert.deepEqual(seen[0], ['taobao', 'search', '键盘', '--limit', '3', '--sort', 'default', '-f', 'json']);
  assert.equal(out[0].title, '测试');
});

test('client throttles consecutive calls to minIntervalMs', async () => {
  let t = 1000;
  const slept = [];
  const client = createTaobaoClient({
    minIntervalMs: 100,
    now: () => t,
    sleepFn: async (ms) => {
      slept.push(ms);
      t += ms;
    },
    runner: async () => ({ ok: true }),
  });
  await client.whoami();
  await client.cart();
  assert.deepEqual(slept, [100]);
});

test('client keeps working after a failed call', async () => {
  let n = 0;
  const client = createTaobaoClient({
    minIntervalMs: 0,
    runner: async () => {
      n += 1;
      if (n === 1) throw new Error('boom');
      return { ok: true };
    },
  });
  await assert.rejects(() => client.whoami(), /boom/);
  assert.deepEqual(await client.whoami(), { ok: true });
});

test('parseJsonOutput tolerates warnings and ANSI colors', () => {
  assert.deepEqual(parseJsonOutput('WARN something\n[{"a":1}]'), [{ a: 1 }]);
  assert.deepEqual(parseJsonOutput('\u001b[32m{"ok":true}\u001b[0m'), { ok: true });
  assert.throws(() => parseJsonOutput('   '), /empty output/);
});

test('buildArgs: --profile is prepended before the site command', () => {
  assert.deepEqual(buildArgs('search', { query: '键盘' }, { profile: 'work' }), [
    '--profile',
    'work',
    'taobao',
    'search',
    '键盘',
    '--limit',
    '10',
    '--sort',
    'default',
    '-f',
    'json',
  ]);
  assert.deepEqual(buildArgs('whoami', {}, { profile: '   ' }), ['taobao', 'whoami', '-f', 'json']);
});

test('client passes the profile option to runner', async () => {
  const seen = [];
  const client = createTaobaoClient({
    profile: 'work',
    minIntervalMs: 0,
    runner: async (args) => {
      seen.push(args);
      return {};
    },
  });
  await client.whoami();
  assert.deepEqual(seen[0], ['--profile', 'work', 'taobao', 'whoami', '-f', 'json']);
});