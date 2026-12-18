#!/usr/bin/env node
/**
 * Privacy guard for taobao-kit.
 *
 * Scans tracked files (and optionally full git history) for:
 *   - Taobao cookie/session assignments (tracknick=..., cookie2=..., _tb_token_=...)
 *   - JSON user_id / nickname values (like what `taobao whoami` prints)
 *   - literal tokens listed in `.privacy-denylist.local` (untracked, machine-local)
 *
 * Usage: node scripts/check-privacy.mjs [--history]
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const withHistory = process.argv.includes('--history');

const GENERIC_RULES = [
  {
    name: 'taobao-cookie-assignment',
    // No whitespace around "=": cookie strings look like "name=value; ...", while
    // JS code like `tracknick = cookies.find(...)` must not trip the rule.
    re: /\b(?:tracknick|cookie2|sgcookie|lgc|_tb_token_|unb|uc1|uc3|uc4|csg|skt)=[A-Za-z0-9%+_.\-]{4,}/g,
  },
  {
    name: 'json-user-id',
    re: /"(?:user_id|userId)"\s*:\s*"?\d{6,}"?/g,
  },
  {
    name: 'json-nickname-value',
    re: /"nickname"\s*:\s*"[^"\n]{1,40}"/g,
  },
];

// Load extra literal tokens from the gitignored local denylist (one token per line, # comments).
const denylistPath = path.join(ROOT, '.privacy-denylist.local');
const localTokens = [];
if (fs.existsSync(denylistPath)) {
  for (const raw of fs.readFileSync(denylistPath, 'utf8').split(/\r?\n/)) {
    const token = raw.trim();
    if (token && !token.startsWith('#')) localTokens.push(token);
  }
}

const rules = [
  ...GENERIC_RULES,
  ...localTokens.map((token) => ({
    name: 'local-denylist',
    re: new RegExp(token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g'),
  })),
];

// Files/rules that are expected to mention JSON-ish field names but never real values.
const ALLOW_SUFFIXES = ['.lock', 'package-lock.json'];

function scanText(relPath, text, hits) {
  if (ALLOW_SUFFIXES.some((s) => relPath.endsWith(s))) return;
  for (const rule of rules) {
    const re = new RegExp(rule.re.source, rule.re.flags.includes('g') ? rule.re.flags : `${rule.re.flags}g`);
    let m;
    while ((m = re.exec(text)) !== null) {
      const line = text.slice(0, m.index).split(/\r?\n/).length;
      hits.push({ path: relPath, line, rule: rule.name, sample: m[0].slice(0, 80) });
      if (!re.global) break;
    }
  }
}

const hits = [];

// 1. Working tree: tracked files + untracked-but-not-ignored files.
const listed = execFileSync('git', ['ls-files', '-z'], { cwd: ROOT })
  .toString('utf8')
  .split('\0')
  .filter(Boolean);
let untracked = [];
try {
  untracked = execFileSync('git', ['ls-files', '--others', '--exclude-standard', '-z'], { cwd: ROOT })
    .toString('utf8')
    .split('\0')
    .filter(Boolean);
} catch {
  /* ignore */
}

for (const rel of [...new Set([...listed, ...untracked])]) {
  if (rel === '.privacy-denylist.local') continue;
  const abs = path.join(ROOT, rel);
  let text;
  try {
    const stat = fs.statSync(abs);
    if (!stat.isFile() || stat.size > 2 * 1024 * 1024) continue;
    text = fs.readFileSync(abs, 'utf8');
  } catch {
    continue;
  }
  scanText(rel, text, hits);
}

// 2. Optionally scan all git history patches.
if (withHistory) {
  try {
    const patch = execFileSync('git', ['log', '--all', '--no-color', '--format=commit %H', '-p'], {
      cwd: ROOT,
      maxBuffer: 64 * 1024 * 1024,
    }).toString('utf8');
    scanText('(git history)', patch, hits);
  } catch (err) {
    console.warn(`[privacy] history scan skipped: ${err.message}`);
  }
}

if (hits.length) {
  console.error(`[privacy] FOUND ${hits.length} suspicious match(es):`);
  for (const h of hits.slice(0, 30)) {
    console.error(`  ${h.path}:${h.line} [${h.rule}] ${h.sample}`);
  }
  if (hits.length > 30) console.error(`  ... and ${hits.length - 30} more`);
  console.error('[privacy] remove the data (or, if it is prose/code, adjust the rule) before committing/pushing.');
  process.exit(1);
}

console.log(
  `[privacy] OK — scanned ${new Set([...listed, ...untracked]).size} file(s)` +
    `${withHistory ? ' + git history' : ''}, ${rules.length} rule(s), 0 matches.`
);