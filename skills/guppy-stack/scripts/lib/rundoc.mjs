import path from 'node:path';
import { joinSections, splitSections } from './md.mjs';
import { VERDICT_RE, sectionBody } from './gates.mjs';
import { PLAYBOOKS, SUMMARY, headingsOf, playbookFor, playbookOf } from './playbooks.mjs';
import { readText } from './util.mjs';

/**
 * A run has one document, `run.md`, written by the orchestrator. The script only lays out its headings
 * (at `init` and `switch`) and reads it. Runs from before it existed kept one file per stage; `readRunDoc`
 * is the only place that knows about those.
 */
export const runDocPath = (dir) => path.join(dir, 'run.md');

/** The headings of a playbook (as `playbookFor` gives it) in order. Whatever `existing` already says is kept under the same heading, or at the end. */
export function skeleton(playbook, existing = '') {
  const { preamble, sections } = splitSections(existing);
  const headings = headingsOf(playbook).map((heading) => ({ heading, body: '' }));
  return joinSections({ preamble, sections: merge([...headings, ...sections.filter((section) => section.body)]) });
}

/** Sections with the same heading become one, in the place of the first. */
function merge(sections) {
  const bodies = new Map();
  for (const { heading, body } of sections) bodies.set(heading, [...(bodies.get(heading) ?? []), body].filter(Boolean));
  return [...bodies].map(([heading, parts]) => ({ heading, body: parts.join('\n\n') }));
}

/** The stage files of earlier runs, in the order they were written, with the section each belongs to now. */
const LEGACY_NOTES = [
  ['collect', () => '한 일'],
  ['session-report', () => 'BrainClone 에 넣을 것'],
  ['candidates', (key) => (key === 'improve' ? '후보' : '새로 넣을 것')],
  ['plan', () => '쓸 곳'],
  ['diagnosis', (key) => ({ investigate: '결론', verify: '판정' })[key] ?? '진단'],
  ['premise', () => '전제 재검토'],
  ['solution', () => '고른 안'],
  ['fix', () => '바꾼 것'],
  ['proposals', () => '제안'],
  ['retro', () => '예상과 어긋난 점'],
];
/** Only runs from before `run.md` are read this way, so the headings are the ones of that time. */
const KNOWN_HEADINGS = new Set(Object.keys(PLAYBOOKS).flatMap((key) => headingsOf(playbookFor(key, undefined))).filter((heading) => heading !== SUMMARY));
/** This heading used to appear in both the session report and the retrospective. */
const LEGACY_RENAMES = { 'session-report': { 'guppy-stack 개선 제안': '세션이 남긴 guppy-stack 개선 제안' } };

/** One old file as sections: known headings stay sections, everything else goes under `title`, one level down. */
function legacySections(text, title, renames = {}) {
  const { preamble, sections } = splitSections(text);
  const named = sections.map(({ heading, body }) => ({ heading: renames[heading] ?? heading, body }));
  const loose = named.filter(({ heading }) => !KNOWN_HEADINGS.has(heading)).map(({ heading, body }) => `### ${heading}\n\n${body.replace(/^(#{3,5})(\s)/gm, '#$1$2')}`.trim());
  const own = [preamble.replace(/^#\s[^\n]*\n*/, '').trim(), ...loose].filter(Boolean).join('\n\n');
  return [...(own ? [{ heading: title, body: own }] : []), ...named.filter(({ heading }) => KNOWN_HEADINGS.has(heading))];
}

/** The run's document. For a run from before `run.md`, its stage files joined into the same shape. */
export function readRunDoc(dir, state) {
  const doc = readText(runDocPath(dir));
  if (doc) return doc;
  const { key } = playbookOf(state);
  const sections = LEGACY_NOTES.flatMap(([name, title]) => legacySections(readText(path.join(dir, `${name}.md`)), title(key), LEGACY_RENAMES[name]));
  return joinSections({ preamble: '', sections: merge(sections) });
}

/** PASS or FAIL when the run produced a verdict, otherwise an empty string. */
export function verdictOf(state, doc) {
  const last = state.attempts.at(-1);
  if (last) return last.result === 'pass' ? 'PASS' : 'FAIL';
  return sectionBody(doc, '판정').match(VERDICT_RE)?.[1] ?? '';
}

/** The first line of the summary, without its list marker. */
export const summaryLine = (doc) => sectionBody(doc, SUMMARY).split('\n')[0].replace(/^([-*]|\d+\.)\s+/, '').trim();
