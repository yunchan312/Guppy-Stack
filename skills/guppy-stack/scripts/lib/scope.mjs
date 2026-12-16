import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { sh } from './util.mjs';

/** `**` crosses folders, `*` stays inside one, a trailing `/` means everything below. */
export function globToRegex(glob) {
  const normalized = glob.trim().replace(/^\.\//, '').replace(/\/$/, '/**');
  let pattern = '';
  for (let i = 0; i < normalized.length; i += 1) {
    const ch = normalized[i];
    if (ch === '*' && normalized[i + 1] === '*') {
      const slashAfter = normalized[i + 2] === '/';
      pattern += slashAfter ? '(?:.*/)?' : '.*';
      i += slashAfter ? 2 : 1;
    } else if (ch === '*') {
      pattern += '[^/]*';
    } else if (ch === '?') {
      pattern += '[^/]';
    } else {
      pattern += ch.replace(/[.+^${}()|[\]\\]/g, '\\$&');
    }
  }
  return new RegExp(`^${pattern}$`);
}

export function inScope(file, globs) {
  const normalized = file.replace(/^\.\//, '');
  return globs.some((glob) => globToRegex(glob).test(normalized));
}

export const outOfScope = (files, globs) => files.filter((file) => !inScope(file, globs));

const git = (cwd, args) => sh(`git ${args}`, { cwd, timeoutMs: 60_000 });

export const isGitRepo = (cwd) => git(cwd, 'rev-parse --is-inside-work-tree').code === 0;

export function headSha(cwd) {
  const result = git(cwd, 'rev-parse HEAD');
  return result.code === 0 ? result.output.trim() : null;
}

function fileHash(cwd, file) {
  try {
    return crypto.createHash('sha1').update(fs.readFileSync(path.join(cwd, file))).digest('hex');
  } catch {
    return 'deleted';
  }
}

/** Every file git sees as changed or untracked, with a hash of its current content. */
export function dirtyMap(cwd) {
  const result = git(cwd, 'status --porcelain -z --untracked-files=all');
  if (result.code !== 0) return {};
  const entries = result.output.split('\0').filter(Boolean);
  const files = [];
  for (let i = 0; i < entries.length; i += 1) {
    const status = entries[i].slice(0, 2);
    files.push(entries[i].slice(3));
    if (status.includes('R') || status.includes('C')) {
      i += 1; // a rename also lists its old path
      files.push(entries[i]);
    }
  }
  return Object.fromEntries(files.map((file) => [file, fileHash(cwd, file)]));
}

export function takeBaseline(cwd) {
  if (!isGitRepo(cwd)) return { git: false, head: null, dirty: {} };
  return { git: true, head: headSha(cwd), dirty: dirtyMap(cwd) };
}

/** Files this run changed: dirty now, and not identical to how they were at the start. */
export function changedSince(baseline, current) {
  const touched = Object.keys(current).filter((file) => baseline.dirty[file] !== current[file]);
  const restored = Object.keys(baseline.dirty).filter((file) => !(file in current));
  return [...touched, ...restored].sort();
}

/** Files touched by commits made after the baseline. Used by playbooks that are allowed to commit. */
export function committedSince(cwd, head) {
  if (!head) return [];
  const result = git(cwd, `diff --name-only ${head} HEAD`);
  return result.code === 0 ? result.output.split('\n').map((line) => line.trim()).filter(Boolean) : [];
}

export function gitFacts(cwd, baseline) {
  if (!baseline?.git) return { git: false, changed: [], headMoved: false, committed: [] };
  const headMoved = headSha(cwd) !== baseline.head;
  return {
    git: true,
    changed: changedSince(baseline, dirtyMap(cwd)),
    headMoved,
    committed: headMoved ? committedSince(cwd, baseline.head) : [],
  };
}
