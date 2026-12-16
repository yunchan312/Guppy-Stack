import path from 'node:path';
import { listFiles, mtimeMs, readText, writeFileAtomic } from './util.mjs';
import { gitFacts } from './scope.mjs';
import { listTerminals } from './hc.mjs';
import { renderReport } from './render.mjs';
import { readRunDoc } from './rundoc.mjs';
import { writeWiki } from './wiki.mjs';

/** The verifier's verdict file. A failed one is set aside under its attempt number. */
export const verdictPath = (dir, attempt) => path.join(dir, attempt ? `verify.attempt-${attempt}.md` : 'verify.md');
export const reportPath = (dir) => path.join(dir, 'report.html');
export const evidenceDir = (dir) => path.join(dir, 'evidence');

export const evidenceSince = (dir, ms) => listFiles(evidenceDir(dir)).filter((name) => mtimeMs(path.join(evidenceDir(dir), name)) > ms).length;

/** Rebuild report.html and the run's wiki page from the run folder. Called after every change to the run. */
export function writeReport(dir, state) {
  const files = { doc: readRunDoc(dir, state), verify: readText(verdictPath(dir)), evidence: listFiles(evidenceDir(dir)) };
  const html = renderReport(state, files, {
    terminals: state.children.length > 0 ? listTerminals() : [],
    git: gitFacts(state.cwd, state.baseline),
  });
  writeFileAtomic(reportPath(dir), html);
  writeWiki(dir, state);
  return reportPath(dir);
}
