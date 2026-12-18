#!/usr/bin/env node
// Point git at the repo's .githooks directory (pre-push privacy/test guard).
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
execFileSync('git', ['config', 'core.hooksPath', '.githooks'], { cwd: ROOT, stdio: 'inherit' });
console.log('[hooks] core.hooksPath = .githooks');