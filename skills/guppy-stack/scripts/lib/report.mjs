import path from 'node:path';
import { listFiles, mtimeMs, readText, writeFileAtomic } from './util.mjs';
import { gitFacts } from './scope.mjs';
import { listTerminals } from './hc.mjs';
import { renderReport } from './render.mjs';

import { NOTE_NAMES } from './playbooks.mjs';

export const NOTES = NOTE_NAMES;

export const notePath = (dir, name) => path.join(dir, `${name}.md`);
export const reportPath = (dir) => path.join(dir, 'report.html');
export const evidenceDir = (dir) => path.join(dir, 'evidence');

export function collectFiles(dir) {
  const notes = Object.fromEntries(NOTES.map((name) => [name, readText(notePath(dir, name))]));
  return { ...notes, evidence: listFiles(evidenceDir(dir)) };
}

export const evidenceSince = (dir, ms) => listFiles(evidenceDir(dir)).filter((name) => mtimeMs(path.join(evidenceDir(dir), name)) > ms).length;

/** Rebuild report.html from the run folder. Called after every change to the run. */
export function writeReport(dir, state) {
  const html = renderReport(state, collectFiles(dir), {
    terminals: state.children.length > 0 ? listTerminals() : [],
    git: gitFacts(state.cwd, state.baseline),
  });
  writeFileAtomic(reportPath(dir), html);
  return reportPath(dir);
}
