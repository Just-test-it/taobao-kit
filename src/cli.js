#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { createTaobaoClient } from './taobao.js';
import { getOpencliVersion, resolveOpencli, runOpencliJson, ROOT } from './opencli.js';

const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

const HELP = `taobao-kit ${pkg.version} — Taobao CLI/MCP built on OpenCLI's upstream Taobao adapter

Usage:
  taobao-kit search <query> [--limit N] [--sort default|sale|price] [--profile <name>]
  taobao-kit detail <item_id> [--profile <name>]
  taobao-kit sku <item_id>
  taobao-kit reviews <item_id> [--limit N]
  taobao-kit cart [--limit N] [--profile <name>]
  taobao-kit whoami [--profile <name>]
  taobao-kit add-cart <item_id> [--spec "红色 XL"] [--dry-run] [--allow-write]
  taobao-kit profiles        List connected OpenCLI Browser Bridge Chrome profiles
  taobao-kit doctor          Show engine, version and upstream sync status
  taobao-kit upstream        Print the last upstream sync record
  taobao-kit --help | --version

Notes:
  - Commands drive the Chrome you are logged into via OpenCLI's Browser Bridge extension.
  - --profile <name> (or env TAOBAO_KIT_PROFILE) picks which connected Chrome profile to use;
    run \`taobao-kit profiles\` to see available ones.
  - Output is JSON on stdout. Errors go to stderr with a non-zero exit code.
  - add-cart requires --allow-write (or TAOBAO_KIT_ALLOW_WRITE=1) unless --dry-run.
  - Calls are spaced by TAOBAO_KIT_MIN_INTERVAL_MS (default 10000 ms).
`;

function output(value) {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}

function readUpstream() {
  try {
    return JSON.parse(fs.readFileSync(path.join(ROOT, '.upstream.json'), 'utf8'));
  } catch {
    return null;
  }
}

async function doctor(client) {
  const engine = resolveOpencli();
  const report = {
    'taobao-kit': pkg.version,
    node: process.version,
    platform: `${process.platform} ${process.arch}`,
    'opencli-source': engine.label,
    'opencli-version': null,
    'taobao-commands': null,
    'allow-write': /^(1|true|yes)$/i.test(process.env.TAOBAO_KIT_ALLOW_WRITE ?? ''),
    'min-interval-ms': Number(process.env.TAOBAO_KIT_MIN_INTERVAL_MS ?? 10000),
    profile: process.env.TAOBAO_KIT_PROFILE ?? null,
    upstream: readUpstream(),
  };
  try {
    report['opencli-version'] = await getOpencliVersion();
  } catch (err) {
    report['opencli-version'] = `ERROR: ${err.message}`;
  }
  try {
    report['taobao-commands'] = await client.listCommands();
  } catch (err) {
    report['taobao-commands'] = `ERROR: ${err.message}`;
  }
  return report;
}

async function main() {
  const { values, positionals } = parseArgs({
    args: process.argv.slice(2),
    allowPositionals: true,
    options: {
      limit: { type: 'string' },
      sort: { type: 'string' },
      spec: { type: 'string' },
      'dry-run': { type: 'boolean' },
      'allow-write': { type: 'boolean' },
      profile: { type: 'string' },
      timeout: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
      version: { type: 'boolean', short: 'v' },
    },
  });

  if (values.version) {
    process.stdout.write(`${pkg.version}\n`);
    return;
  }
  if (values.help || positionals.length === 0) {
    process.stdout.write(HELP);
    return;
  }

  const [command, ...rest] = positionals;
  const client = createTaobaoClient({ profile: values.profile });

  switch (command) {
    case 'search':
      output(
        await client.search({
          query: rest.join(' '),
          limit: values.limit,
          sort: values.sort,
        })
      );
      break;
    case 'detail':
      output(await client.detail({ id: rest[0] }));
      break;
    case 'sku':
      output(await client.sku({ id: rest[0] }));
      break;
    case 'reviews':
      output(await client.reviews({ id: rest[0], limit: values.limit }));
      break;
    case 'cart':
      output(await client.cart({ limit: values.limit }));
      break;
    case 'whoami':
      output(await client.whoami());
      break;
    case 'login':
      output(await client.login({ timeout: values.timeout }));
      break;
    case 'add-cart': {
      const allowed =
        values['allow-write'] || /^(1|true|yes)$/i.test(process.env.TAOBAO_KIT_ALLOW_WRITE ?? '');
      if (!allowed && !values['dry-run']) {
        throw new Error('add-cart needs --allow-write (or TAOBAO_KIT_ALLOW_WRITE=1); use --dry-run to preview');
      }
      output(
        await client.addCart({
          id: rest[0],
          spec: values.spec,
          dryRun: Boolean(values['dry-run']),
        })
      );
      break;
    }
    case 'profiles':
      output(await runOpencliJson(['profile', 'list']));
      break;
    case 'doctor':
      output(await doctor(client));
      break;
    case 'upstream':
      output(readUpstream() ?? { message: 'no .upstream.json yet — run `npm run sync`' });
      break;
    default:
      throw new Error(`unknown command: ${command}\n\n${HELP}`);
  }
}

main().catch((err) => {
  process.stderr.write(`Error: ${err?.message ?? err}\n`);
  process.exitCode = 1;
});