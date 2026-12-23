import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

export const now = () => Date.now();

export function readJSON(file, fallback = null) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return fallback;
    throw new Error(`${file} 을(를) 읽지 못했습니다: ${error.message}`);
  }
}

/** Write through a temp file so a reader never sees a half-written file. */
export function writeFileAtomic(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, file);
}

export const writeJSON = (file, value) => writeFileAtomic(file, `${JSON.stringify(value, null, 2)}\n`);

export function readText(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return '';
    throw error;
  }
}

export function mtimeMs(file) {
  try {
    return fs.statSync(file).mtimeMs;
  } catch {
    return 0;
  }
}

export function listFiles(dir) {
  try {
    return fs.readdirSync(dir).filter((name) => fs.statSync(path.join(dir, name)).isFile()).sort();
  } catch {
    return [];
  }
}

/** Run a shell command. Never throws: the exit code is the answer. */
export function sh(cmd, { cwd, timeoutMs = 600_000 } = {}) {
  const started = now();
  const result = spawnSync('sh', ['-c', cmd], { cwd, encoding: 'utf8', timeout: timeoutMs, maxBuffer: 32 * 1024 * 1024 });
  const timedOut = result.error?.code === 'ETIMEDOUT';
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`;
  return {
    code: timedOut ? 124 : (result.status ?? 1),
    output,
    timedOut,
    ms: now() - started,
    spawnError: result.error && !timedOut ? result.error.message : null,
  };
}

export const tail = (text, lines = 40) => text.trimEnd().split('\n').slice(-lines).join('\n');

/** Flags that never carry a value, so the text after them is a positional. */
const VALUELESS_FLAGS = new Set(['human', 'all', 'replace', 'manual-repro', 'no-open']);

/** `--key value` flags (repeatable) plus positionals. `--flag` with no value is true. */
export function parseArgs(argv) {
  const flags = {};
  const positional = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith('--')) {
      positional.push(arg);
      continue;
    }
    const key = arg.slice(2);
    const next = argv[i + 1];
    const value = VALUELESS_FLAGS.has(key) || next === undefined || next.startsWith('--') ? true : next;
    if (value !== true) i += 1;
    flags[key] = key in flags ? [].concat(flags[key], value) : value;
  }
  return { flags, positional };
}

export const asList = (value) => (value === undefined || value === true ? [] : [].concat(value));

export function slugify(text, max = 32) {
  const slug = text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, max);
  return slug || 'run';
}
