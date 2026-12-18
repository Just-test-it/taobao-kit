#!/usr/bin/env node
import fs from 'node:fs';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { createTaobaoClient } from './taobao.js';

const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const allowWrite = /^(1|true|yes)$/i.test(process.env.TAOBAO_KIT_ALLOW_WRITE ?? '');
const client = createTaobaoClient();

const log = (...args) => console.error('[taobao-kit]', ...args);

const server = new McpServer({ name: 'taobao-kit', version: pkg.version });

/** Run a client call and normalize success/error into MCP tool results. */
async function handle(fn) {
  try {
    const result = await fn();
    return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
  } catch (err) {
    const message = err?.message ?? String(err);
    log('tool call failed:', message);
    return {
      isError: true,
      content: [{ type: 'text', text: JSON.stringify({ error: message }, null, 2) }],
    };
  }
}

const itemId = z.string().regex(/^\d{5,24}$/, '商品 ID 应为 5-24 位数字');

function registerReadTools(commands) {
  if (commands.has('search')) {
    server.registerTool(
      'taobao_search',
      {
        title: '淘宝商品搜索',
        description:
          '用关键词搜索淘宝/天猫商品（经 OpenCLI 淘宝适配器，在已登录的 Chrome 里执行）。返回标题、价格、销量、店铺、发货地、item_id、链接等。',
        inputSchema: {
          query: z.string().min(1).describe('搜索关键词，例如：机械键盘'),
          limit: z.number().int().min(1).max(40).optional().describe('返回数量 1-40，默认 10'),
          sort: z.enum(['default', 'sale', 'price']).optional().describe('排序：default 综合 / sale 销量 / price 价格'),
        },
      },
      ({ query, limit, sort }) => handle(() => client.search({ query, limit, sort }))
    );
  }

  if (commands.has('detail')) {
    server.registerTool(
      'taobao_detail',
      {
        title: '淘宝商品详情',
        description: '读取某个淘宝/天猫商品的详情页字段（field/value 列表：价格、标题、规格等）。',
        inputSchema: { id: itemId.describe('商品 ID（数字）') },
      },
      ({ id }) => handle(() => client.detail({ id }))
    );
  }

  if (commands.has('sku')) {
    server.registerTool(
      'taobao_sku',
      {
        title: '淘宝商品 SKU',
        description: '读取商品的规格（SKU）及各规格对应的价格、库存。',
        inputSchema: { id: itemId.describe('商品 ID（数字）') },
      },
      ({ id }) => handle(() => client.sku({ id }))
    );
  }

  if (commands.has('reviews')) {
    server.registerTool(
      'taobao_reviews',
      {
        title: '淘宝商品评价',
        description: '读取商品的买家评价（用户、内容、日期、规格）。',
        inputSchema: {
          id: itemId.describe('商品 ID（数字）'),
          limit: z.number().int().min(1).max(20).optional().describe('返回评价数量 1-20，默认 10'),
        },
      },
      ({ id, limit }) => handle(() => client.reviews({ id, limit }))
    );
  }

  if (commands.has('cart')) {
    server.registerTool(
      'taobao_cart',
      {
        title: '查看淘宝购物车',
        description: '只读读取当前淘宝账号的购物车商品列表。',
        inputSchema: {
          limit: z.number().int().min(1).max(50).optional().describe('返回数量 1-50，默认 20'),
        },
      },
      ({ limit }) => handle(() => client.cart({ limit }))
    );
  }

  if (commands.has('whoami')) {
    server.registerTool(
      'taobao_whoami',
      {
        title: '淘宝登录状态',
        description: '检查当前 Chrome 里的淘宝登录状态和账号昵称。',
        inputSchema: {},
      },
      () => handle(() => client.whoami())
    );
  }
}

function registerWriteTools(commands) {
  if (commands.has('add-cart')) {
    server.registerTool(
      'taobao_add_cart',
      {
        title: '淘宝加入购物车',
        description:
          '把指定商品加入购物车（不会下单或付款）。仅在 TAOBAO_KIT_ALLOW_WRITE=1 时暴露；建议先用 dry_run 预览规格。',
        inputSchema: {
          id: itemId.describe('商品 ID（数字）'),
          spec: z.string().optional().describe('规格关键词，多个规格用空格分隔，例如：红色 XL'),
          dry_run: z.boolean().optional().describe('true 表示只预览不实际加购'),
        },
      },
      ({ id, spec, dry_run }) =>
        handle(() => client.addCart({ id, spec, dryRun: Boolean(dry_run) }))
    );
  }
}

async function main() {
  // Discover what the installed OpenCLI's taobao adapter supports, so new upstream
  // commands can be enabled here without guessing (e.g. `sku` landed after 2.1.0).
  let commands = null;
  try {
    commands = new Set(await client.listCommands());
    log('opencli taobao commands:', [...commands].join(', '));
  } catch (err) {
    log('could not query `opencli taobao --help -f json`:', err?.message ?? err);
    commands = new Set(['search', 'detail', 'reviews', 'cart', 'add-cart', 'whoami']);
  }

  registerReadTools(commands);
  if (allowWrite) {
    registerWriteTools(commands);
    log('write tools enabled (TAOBAO_KIT_ALLOW_WRITE=1)');
  } else {
    log('read-only mode (set TAOBAO_KIT_ALLOW_WRITE=1 to expose taobao_add_cart)');
  }

  const transport = new StdioServerTransport();
  await server.connect(transport);
  log(`MCP server ${pkg.name}@${pkg.version} ready on stdio`);
}

main().catch((err) => {
  log('fatal:', err);
  process.exit(1);
});