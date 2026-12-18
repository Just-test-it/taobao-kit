import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(__dirname, '..');

const LOCAL_MAIN = path.join(
  ROOT,
  'node_modules',
  '@jackwener',
  'opencli',
  'dist',
  'src',
  'main.js'
);

export class OpencliError extends Error {
  constructor(message, { code = null, stdout = '', stderr = '' } = {}) {
    super(message);
    this.name = 'OpencliError';
    this.code = code;
    this.stdout = stdout;
    this.stderr = stderr;
  }
}

/**
 * Where the OpenCLI engine lives.
 * Priority: OPENCLI_BIN env > the pinned copy in this repo's node_modules > `opencli` on PATH.
 */
export function resolveOpencli() {
  const env = process.env.OPENCLI_BIN;
  if (env) {
    if (/\.(js|mjs|cjs)$/i.test(env)) {
      return { command: process.execPath, prefix: [env], label: env, shell: false };
    }
    return { command: env, prefix: [], label: env, shell: false };
  }
  if (fs.existsSync(LOCAL_MAIN)) {
    return { command: process.execPath, prefix: [LOCAL_MAIN], label: LOCAL_MAIN, shell: false };
  }
  return { command: 'opencli', prefix: [], label: 'opencli (PATH)', shell: true };
}

export function stripAnsi(text) {
  // eslint-disable-next-line no-control-regex
  return String(text ?? '').replace(/\u001B\[[0-9;]*[A-Za-z]/g, '');
}

export function parseJsonOutput(stdout) {
  const clean = stripAnsi(stdout).trim();
  if (!clean) throw new OpencliError('opencli returned empty output');
  try {
    return JSON.parse(clean);
  } catch {
    // Sometimes warnings are printed before the JSON payload: try the first { or [.
    const starts = [clean.indexOf('{'), clean.indexOf('[')].filter((i) => i >= 0);
    if (starts.length) {
      const candidate = clean.slice(Math.min(...starts));
      try {
        return JSON.parse(candidate);
      } catch {
        /* fall through */
      }
    }
    throw new OpencliError(`could not parse JSON from opencli output: ${clean.slice(0, 300)}`);
  }
}

export function runOpencli(args, options = {}) {
  const timeoutMs = Number(options.timeoutMs ?? process.env.TAOBAO_KIT_TIMEOUT_MS ?? 180000);
  const { command, prefix, label, shell } = resolveOpencli();

  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(command, [...prefix, ...args], {
        cwd: options.cwd ?? ROOT,
        env: process.env,
        shell,
        windowsHide: true,
      });
    } catch (err) {
      reject(new OpencliError(`failed to spawn opencli (${label}): ${err.message}`));
      return;
    }

    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      try {
        child.kill();
      } catch {
        /* ignore */
      }
      reject(new OpencliError(`opencli timed out after ${timeoutMs} ms`, { stdout, stderr }));
    }, timeoutMs);

    child.stdout.on('data', (chunk) => {
      stdout += chunk;
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(new OpencliError(`failed to spawn opencli (${label}): ${err.message}`, { stderr }));
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) {
        resolve({ stdout, stderr });
        return;
      }
      const cleaned = stripAnsi(stderr)
        .trim()
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean);
      const message =
        cleaned.slice(-6).join('\n') ||
        stripAnsi(stdout).trim().slice(-500) ||
        `opencli exited with code ${code}`;
      reject(new OpencliError(message, { code, stdout, stderr }));
    });
  });
}

export async function runOpencliJson(args, options) {
  const { stdout } = await runOpencli(args, options);
  return parseJsonOutput(stdout);
}

export async function getOpencliVersion() {
  const { stdout } = await runOpencli(['--version'], { timeoutMs: 15000 });
  return stripAnsi(stdout).trim();
}