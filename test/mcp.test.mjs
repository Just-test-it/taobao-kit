import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const FAKE = path.join(__dirname, 'fixtures', 'fake-opencli.mjs');

test('MCP server: registers tools dynamically and proxies a search call', async () => {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [path.join(ROOT, 'src', 'mcp.js')],
    env: {
      ...process.env,
      OPENCLI_BIN: FAKE,
      TAOBAO_KIT_MIN_INTERVAL_MS: '0',
      TAOBAO_KIT_ALLOW_WRITE: '0',
    },
  });
  const client = new Client({ name: 'taobao-kit-test', version: '0.0.1' });

  await client.connect(transport);
  try {
    const { tools } = await client.listTools();
    const names = tools.map((t) => t.name).sort();
    assert.deepEqual(names, [
      'taobao_cart',
      'taobao_detail',
      'taobao_reviews',
      'taobao_search',
      'taobao_sku',
      'taobao_whoami',
    ]);
    assert.ok(!names.includes('taobao_add_cart'), 'write tool must stay hidden by default');

    const res = await client.callTool({
      name: 'taobao_search',
      arguments: { query: '键盘', limit: 2, sort: 'sale' },
    });
    assert.ok(!res.isError);
    const payload = JSON.parse(res.content[0].text);
    assert.equal(payload[0].title, '假商品');
    assert.deepEqual(payload[0].argv, [
      'taobao',
      'search',
      '键盘',
      '--limit',
      '2',
      '--sort',
      'sale',
      '-f',
      'json',
    ]);

    const who = await client.callTool({ name: 'taobao_whoami', arguments: {} });
    assert.equal(JSON.parse(who.content[0].text).nickname, 'tester');
  } finally {
    await client.close();
  }
});

test('MCP server: exposes taobao_add_cart only when TAOBAO_KIT_ALLOW_WRITE=1', async () => {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [path.join(ROOT, 'src', 'mcp.js')],
    env: { ...process.env, OPENCLI_BIN: FAKE, TAOBAO_KIT_MIN_INTERVAL_MS: '0', TAOBAO_KIT_ALLOW_WRITE: '1' },
  });
  const client = new Client({ name: 'taobao-kit-test-write', version: '0.0.1' });
  await client.connect(transport);
  try {
    const { tools } = await client.listTools();
    assert.ok(tools.some((t) => t.name === 'taobao_add_cart'));
  } finally {
    await client.close();
  }
});