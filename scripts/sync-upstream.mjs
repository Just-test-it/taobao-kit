#!/usr/bin/env node
/**
 * Sync the latest OpenCLI Taobao adapter into this repo.
 *
 * What it does:
 *   1. Reads the latest commit on jackwener/OpenCLI@main.
 *   2. Snapshots clis/taobao/* (+ its docs and shared helper) under upstream/opencli/.
 *   3. Records npm's latest @jackwener/opencli version in .upstream.json and flags when
 *      main has commits newer than the published npm package.
 *   4. With --bump, installs the latest npm version of @jackwener/opencli (exact pin).
 *
 * Usage: node scripts/sync-upstream.mjs [--bump]
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OWNER = 'jackwener';
const REPO = 'OpenCLI';
const BRANCH = 'main';
const TAOBAO_DIR = 'clis/taobao';
const EXTRA_FILES = ['docs/adapters/browser/taobao.md', 'clis/_shared/common.js'];
const SNAPSHOT = path.join(ROOT, 'upstream', 'opencli');
const bump = process.argv.includes('--bump');

const ghHeaders = {
  'User-Agent': 'taobao-kit-upstream-sync',
  Accept: 'application/vnd.github+json',
};
if (process.env.GITHUB_TOKEN) ghHeaders.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function requestWithRetry(url, headers = {}, { tries = 4 } = {}) {
  let lastErr;
  for (let attempt = 1; attempt <= tries; attempt += 1) {
    try {
      const res = await fetch(url, { headers });
      if (res.ok) return res;
      if (res.status === 404) {
        const err = new Error(`HTTP 404 for ${url}`);
        err.status = 404;
        throw err;
      }
      lastErr = new Error(`HTTP ${res.status} ${res.statusText} for ${url}`);
      lastErr.status = res.status;
    } catch (err) {
      if (err.status === 404) throw err;
      lastErr = err;
    }
    if (attempt < tries) await sleep(500 * attempt);
  }
  throw lastErr;
}

const ghJson = async (url) => (await requestWithRetry(url, ghHeaders)).json();

async function fetchJsonRetry(url) {
  return (await requestWithRetry(url, { 'User-Agent': ghHeaders['User-Agent'] })).json();
}

/** Get a text file at an exact commit: raw.githubusercontent first, contents API as fallback. */
async function getUpstreamFile(sha, relPath, { required = true } = {}) {
  const rawUrl = `https://raw.githubusercontent.com/${OWNER}/${REPO}/${sha}/${relPath}`;
  try {
    const res = await requestWithRetry(rawUrl, { 'User-Agent': ghHeaders['User-Agent'] });
    return await res.text();
  } catch (err) {
    if (err.status === 404 && !required) return null;
    // Fallback: GitHub contents API returns base64 content.
    try {
      const j = await ghJson(
        `https://api.github.com/repos/${OWNER}/${REPO}/contents/${relPath}?ref=${sha}`
      );
      if (j && typeof j.content === 'string') {
        return Buffer.from(j.content, 'base64').toString('utf8');
      }
    } catch (apiErr) {
      if (apiErr.status === 404 && !required) return null;
      throw new Error(`${relPath}: ${err.message}; api fallback: ${apiErr.message}`);
    }
    throw err;
  }
}

async function readIfExists(file) {
  try {
    return await fs.readFile(file, 'utf8');
  } catch {
    return null;
  }
}
async function writeIfChanged(file, content) {
  const old = await readIfExists(file);
  if (old === content) return 'same';
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, content);
  return old === null ? 'added' : 'updated';
}

async function main() {
  console.log(`[sync] checking ${OWNER}/${REPO}@${BRANCH} (${TAOBAO_DIR}) ...`);

  const commit = await ghJson(
    `https://api.github.com/repos/${OWNER}/${REPO}/commits/${BRANCH}`
  );
  const sha = commit.sha;
  const commitDate = commit.commit?.committer?.date ?? commit.commit?.author?.date;
  const commitMessage = String(commit.commit?.message ?? '').split('\n')[0];
  console.log(`[sync] upstream head: ${sha.slice(0, 7)} ${commitDate} — ${commitMessage}`);

  // 1. List files of clis/taobao at that exact commit.
  const listing = await ghJson(
    `https://api.github.com/repos/${OWNER}/${REPO}/contents/${TAOBAO_DIR}?ref=${sha}`
  );
  const files = listing.filter((e) => e.type === 'file').map((e) => e.name).sort();
  console.log(`[sync] taobao adapter files: ${files.join(', ')}`);

  const changes = [];
  const destDir = path.join(SNAPSHOT, 'clis', 'taobao');
  for (const name of files) {
    const content = await getUpstreamFile(sha, `${TAOBAO_DIR}/${name}`);
    const rel = path.join('clis', 'taobao', name);
    const state = await writeIfChanged(path.join(SNAPSHOT, rel), content);
    if (state !== 'same') changes.push(`${state} ${rel}`);
  }

  // Remove files that no longer exist upstream.
  let stale = [];
  try {
    stale = (await fs.readdir(destDir)).filter((n) => !files.includes(n));
  } catch {
    /* directory not created yet */
  }
  for (const name of stale) {
    await fs.rm(path.join(destDir, name), { force: true });
    changes.push(`deleted clis/taobao/${name}`);
  }

  // 2. Snapshot docs + the shared helper referenced by the adapter imports.
  for (const rel of EXTRA_FILES) {
    try {
      const content = await getUpstreamFile(sha, rel, { required: false });
      if (content === null) {
        console.warn(`[sync] skip ${rel}: not found upstream`);
        continue;
      }
      const state = await writeIfChanged(path.join(SNAPSHOT, rel), content);
      if (state !== 'same') changes.push(`${state} ${rel}`);
    } catch (err) {
      console.warn(`[sync] skip ${rel}: ${err.message}`);
    }
  }

  // 3. Keep the upstream license alongside the snapshot.
  try {
    const license = await getUpstreamFile(sha, 'LICENSE', { required: false });
    if (license !== null) {
      const state = await writeIfChanged(path.join(SNAPSHOT, 'LICENSE'), license);
      if (state !== 'same') changes.push(`${state} LICENSE`);
    }
  } catch (err) {
    console.warn(`[sync] skip LICENSE: ${err.message}`);
  }

  await writeIfChanged(
    path.join(SNAPSHOT, 'NOTICE.md'),
    `# OpenCLI upstream snapshot\n\n` +
      `- Source: https://github.com/${OWNER}/${REPO} (Apache-2.0, see \`LICENSE\` in this folder)\n` +
      `- Commit: \`${sha}\` (${commitDate})\n` +
      `- Message: ${commitMessage}\n\n` +
      `These files are a read-only reference snapshot of OpenCLI's Taobao adapter ` +
      `(\`${TAOBAO_DIR}\`, its docs and \`clis/_shared/common.js\`), pulled by ` +
      `\`scripts/sync-upstream.mjs\`. The runtime used by taobao-kit is the official ` +
      `\`@jackwener/opencli\` npm package pinned in \`package.json\`; this folder is for ` +
      `diffing and auditing upstream changes.\n`
  );

  // 4. Compare with npm's latest release.
  const packument = await fetchJsonRetry('https://registry.npmjs.org/@jackwener%2Fopencli');
  const npmVersion = packument['dist-tags'].latest;
  const npmPublishedAt = packument.time?.[npmVersion] ?? null;
  const npmBehindMain = Boolean(
    commitDate && npmPublishedAt && new Date(commitDate) > new Date(npmPublishedAt)
  );

  const pkgPath = path.join(ROOT, 'package.json');
  const pkg = JSON.parse(await fs.readFile(pkgPath, 'utf8'));
  const currentSpec = pkg.dependencies?.['@jackwener/opencli'] ?? null;
  const currentVersion = String(currentSpec ?? '').replace(/^[^\d]*/, '');
  let bumped = false;

  if (bump && npmVersion && npmVersion !== currentVersion) {
    console.log(
      `[sync] bumping @jackwener/opencli ${currentVersion || '(none)'} -> ${npmVersion} (exact)`
    );
    const isWin = process.platform === 'win32';
    const r = spawnSync(
      isWin ? 'npm.cmd' : 'npm',
      ['install', `@jackwener/opencli@${npmVersion}`, '--save-exact', '--no-audit', '--no-fund'],
      { cwd: ROOT, stdio: 'inherit', shell: isWin }
    );
    if (r.status !== 0) throw new Error('npm install failed while bumping @jackwener/opencli');
    bumped = true;
  } else if (bump) {
    console.log(`[sync] npm already at ${currentVersion}; no bump needed`);
  }

  const pkgAfter = JSON.parse(await fs.readFile(pkgPath, 'utf8'));
  await fs.writeFile(
    path.join(ROOT, '.upstream.json'),
    `${JSON.stringify(
      {
        repo: `${OWNER}/${REPO}`,
        branch: BRANCH,
        commit: sha,
        commitDate,
        commitMessage,
        taobaoFiles: files,
        npmVersion,
        npmPublishedAt,
        npmBehindMain,
        packageSpec: pkgAfter.dependencies?.['@jackwener/opencli'] ?? null,
        syncedAt: new Date().toISOString(),
      },
      null,
      2
    )}\n`
  );

  console.log(
    `[sync] npm latest: ${npmVersion} (${npmPublishedAt ?? 'unknown time'})` +
      `${npmBehindMain ? ' — main is AHEAD of npm; newest adapter fixes are not released yet' : ''}`
  );
  console.log(
    changes.length
      ? `[sync] snapshot changes:\n  ${changes.join('\n  ')}`
      : '[sync] snapshot unchanged'
  );
  if (bumped) console.log('[sync] dependency bumped in package.json');

  const changed = changes.length > 0 || bumped;
  if (process.env.GITHUB_OUTPUT) {
    await fs.appendFile(process.env.GITHUB_OUTPUT, `changed=${changed}\n`);
    await fs.appendFile(process.env.GITHUB_OUTPUT, `npm_behind_main=${npmBehindMain}\n`);
  }
  console.log(changed ? '[sync] RESULT: CHANGED' : '[sync] RESULT: NO_CHANGE');
}

main().catch((err) => {
  console.error('[sync] failed:', err?.message ?? err);
  process.exit(1);
});