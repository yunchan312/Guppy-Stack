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

/** Every file git sees as changed or untracked, with a hash of its current content. Git names them from the repository root. */
export function dirtyMap(cwd, root = cwd) {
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
  return Object.fromEntries(files.map((file) => [file, fileHash(root, file)]));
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

const namesFrom = (result) => (result.code === 0 ? result.output.split('\0').filter(Boolean) : []);

/** Files touched by commits made after the baseline. */
export function committedSince(cwd, head) {
  if (!head) return [];
  // -z: without it git quotes names that are not ASCII and they match nothing.
  // --no-renames: a moved file is listed under its old name too, not only the new one.
  return namesFrom(git(cwd, `diff --name-only --no-renames -z ${head} HEAD`));
}

/** Every file in the current commit; none while the repository has no commit. */
const committedFiles = (cwd) => namesFrom(git(cwd, 'ls-tree -r --name-only --full-tree -z HEAD'));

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

const repoRoot = (cwd) => git(cwd, 'rev-parse --show-toplevel').output.replace(/\n$/, '');

/**
 * The code a verdict covers: the changed files with their hashes, and the commit they sit on.
 * Taken when the build stage closes, and again when the verdict passes, because the checks may write files themselves.
 */
export const takeBuilt = (cwd) => ({ built: dirtyMap(cwd, repoRoot(cwd)), builtHead: headSha(cwd) });

/**
 * Files in the scope whose content is not what it was at the last snapshot (see `takeBuilt`).
 * It compares content, so committing the same content is not a change. Without a snapshot there is nothing to compare.
 */
export function changedAfterBuild(state) {
  const { cwd, built, builtHead, brief } = state;
  if (!built) return [];
  const root = repoRoot(cwd);
  const edited = Object.keys(built).filter((file) => fileHash(root, file) !== built[file]);
  // Without a commit back then, every file committed now came later or is in the snapshot.
  const committed = builtHead ? committedSince(cwd, builtHead) : committedFiles(cwd);
  const appeared = [...Object.keys(dirtyMap(cwd)), ...committed].filter((file) => !Object.hasOwn(built, file));
  return [...new Set([...edited, ...appeared])].filter((file) => inScope(file, brief.scope)).sort();
}
