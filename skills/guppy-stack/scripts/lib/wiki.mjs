import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { listFiles, readJSON, writeFileAtomic } from './util.mjs';
import { guppyHome } from './state.mjs';
import { SUMMARY, playbookOf } from './playbooks.mjs';
import { sectionBody } from './gates.mjs';
import { keywordsOf } from './keywords.mjs';
import { readRunDoc, summaryLine, verdictOf } from './rundoc.mjs';

/**
 * The wiki is the run history as markdown, written for an agent to read later:
 *   index.md       every run, newest first, one line each with the first line of its summary
 *   runs/<id>.md   one page per run: front matter, the run's document as written, then a short appendix
 *   proposals.md   every "guppy-stack 개선 제안" section, gathered across runs
 *   targets/<project>.md   per work folder: what its runs said should be fixed, and what earlier improvement runs decided
 * All of it is derived from the run folders and rebuilt by the script; edits made by hand are overwritten.
 */

const PROPOSAL_HEADING = 'guppy-stack 개선 제안';
const PROPOSAL_HEADINGS = [PROPOSAL_HEADING, `세션이 남긴 ${PROPOSAL_HEADING}`];
const STATUS_TEXT = { running: '진행 중', paused: '사람 대기 중', completed: '완료', halted: '중단' };
const HYPOTHESIS_TEXT = { open: '미확인', adopted: '채택', rejected: '기각', inconclusive: '판단 불가' };

export const wikiDir = () => path.join(guppyHome(), 'wiki');
export const wikiPagePath = (id) => path.join(wikiDir(), 'runs', `${id}.md`);
const LESSON_HEADINGS = ['다음에 구조로 고칠 것', '확인하지 못한 것'];
const DECISION_HEADINGS = ['제안', '버린 후보', '이미 해결된 것'];

/** One page per work folder; the hash keeps two folders with the same name apart. */
const targetSlug = (cwd) => `${path.basename(cwd).replace(/[^\w.-]+/g, '-') || 'root'}-${crypto.createHash('sha1').update(cwd).digest('hex').slice(0, 6)}`;
export const targetPagePath = (cwd) => path.join(wikiDir(), 'targets', `${targetSlug(cwd)}.md`);
/** The page an improvement run reads first. */
export const materialPath = (state) => (state.target === 'stack' ? path.join(wikiDir(), 'proposals.md') : targetPagePath(state.cwd));
const isStackImprove = (state) => playbookOf(state).key === 'improve' && state.target === 'stack';
const isProjectImprove = (state) => playbookOf(state).key === 'improve' && state.target !== 'stack';

const runsRoot = () => path.join(guppyHome(), 'runs');

const pad = (n) => String(n).padStart(2, '0');
const stamp = (ms) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
const oneLine = (text) => String(text ?? '').replace(/\s+/g, ' ').trim();
const cell = (text) => oneLine(text).replace(/\|/g, '\\|') || '—';
const yamlString = (text) => JSON.stringify(oneLine(text));
/** Push a section's headings down so they sit under the heading the gathered page gives it. */
const demote = (text) => text.trim().replace(/^(#{2,5})(\s)/gm, '#$1$2');

function frontMatter(dir, state, doc) {
  const lines = [
    `id: ${state.id}`,
    `playbook: ${playbookOf(state).key}`,
    `status: ${state.status}`,
    `verdict: ${yamlString(verdictOf(state, doc))}`,
    `cwd: ${yamlString(state.cwd)}`,
    `created: ${yamlString(stamp(state.createdMs))}`,
    `summary: ${yamlString(summaryLine(doc))}`,
    `keywords: ${JSON.stringify(keywordsOf(`${state.goal}\n${sectionBody(doc, SUMMARY)}`))}`,
    `run_dir: ${yamlString(dir)}`,
  ];
  return `---\n${lines.join('\n')}\n---`;
}

function hypothesesBlock(state) {
  if (state.hypotheses.length === 0) return '';
  const rows = state.hypotheses.map((h) => `| ${h.id} | ${cell(h.claim)} | ${cell(h.predict)} | ${cell(h.check)} | ${HYPOTHESIS_TEXT[h.status] ?? h.status} | ${cell(h.evidence)} |`);
  return `## 가설\n\n| id | 주장 | 맞다면 보일 것 | 확인 방법 | 결과 | 증거 |\n|---|---|---|---|---|---|\n${rows.join('\n')}`;
}

const resultText = (result) => (result ? (result.code === 0 ? '통과' : `실패 (exit ${result.code})`) : '—');

function checksBlock(state) {
  const last = state.attempts.at(-1);
  const rows = state.checks.map(({ name, cmd }) => {
    const find = (results) => resultText(results?.find((result) => result.name === name));
    return `| ${cell(name)} | \`${cell(cmd)}\` | ${find(state.red?.results)} | ${find(last?.checks)} |`;
  });
  const table = rows.length ? `| 이름 | 명령 | 변경 전 | 마지막 확인 |\n|---|---|---|---|\n${rows.join('\n')}` : '';
  const attempts = state.attempts.map(({ n, result, failures }) => `- ${n}차 확인: ${result === 'pass' ? '통과' : `실패. ${oneLine((failures ?? []).join(' '))}`}`).join('\n');
  return table || attempts ? `## 검사\n\n${[table, attempts].filter(Boolean).join('\n\n')}` : '';
}

function sourcesBlock(dir, state) {
  const files = ['evidence', 'reports'].flatMap((sub) => listFiles(path.join(dir, sub)).map((name) => path.join(dir, sub, name)));
  const verdicts = listFiles(dir).filter((name) => /^verify(\.attempt-\d+)?\.md$/.test(name)).map((name) => path.join(dir, name));
  const stopped = state.statusReason ? [`- 멈춘 이유: ${oneLine(state.statusReason)}`] : [];
  return `## 원본\n\n${[...stopped, ...[dir, path.join(dir, 'report.html'), ...verdicts, ...files].map((file) => `- \`${file}\``)].join('\n')}`;
}

export function renderWikiPage(dir, state) {
  const doc = readRunDoc(dir, state);
  const parts = [frontMatter(dir, state, doc), `# ${oneLine(state.goal)}`, doc.trim(), hypothesesBlock(state), checksBlock(state), sourcesBlock(dir, state)];
  return `${parts.filter(Boolean).join('\n\n')}\n`;
}

const withDoc = ({ dir, state }) => ({ dir, state, doc: readRunDoc(dir, state) });

function allRuns() {
  if (!fs.existsSync(runsRoot())) return [];
  return fs
    .readdirSync(runsRoot())
    .map((id) => ({ dir: path.join(runsRoot(), id), state: readJSON(path.join(runsRoot(), id, 'state.json')) }))
    .filter((run) => run.state?.id)
    .map(withDoc)
    .sort((a, b) => b.state.createdMs - a.state.createdMs);
}

function renderIndex(runs) {
  const rows = runs.map(({ state, doc }) => `| ${stamp(state.createdMs)} | ${playbookOf(state).label} | ${STATUS_TEXT[state.status] ?? state.status} | ${verdictOf(state, doc) || '—'} | [${cell(state.goal)}](runs/${state.id}.md) | ${cell(summaryLine(doc))} | \`${cell(state.cwd)}\` |`);
  return `# guppy-stack 실행 기록

guppy-stack 이 한 일의 기록이다. 스크립트가 실행 폴더에서 만들어 내므로 손으로 고치면 덮어쓰인다.

- 실행 하나가 \`runs/<id>.md\` 한 쪽이다. 맨 위 front matter 에 playbook, 상태, 판정, 작업 폴더, 요약 한 줄, 찾을 낱말이 있다.
- 같은 작업 폴더나 비슷한 목표의 과거 실행을 찾을 때는 아래 표의 작업 폴더, 목표, 요약을 본다.
- guppy-stack 자체에 대한 개선 제안은 [proposals.md](proposals.md) 에 모여 있다.
- 작업 폴더별로 회고가 남긴 개선점은 \`targets/\` 에 모여 있다: ${[...new Set(runs.map(({ state }) => state.cwd))].map((cwd) => `[${path.basename(cwd)}](targets/${targetSlug(cwd)}.md)`).join(', ') || '아직 없다'}.

| 시작 | playbook | 상태 | 판정 | 목표 | 요약 | 작업 폴더 |
|---|---|---|---|---|---|---|
${rows.join('\n')}
`;
}

/** What earlier improvement runs proposed, dropped, and found already fixed, so the next one does not start over. */
function decisionsBlock(runs) {
  const entries = runs.flatMap(({ state, doc }) => {
    const parts = DECISION_HEADINGS.map((heading) => [heading, sectionBody(doc, heading)]).filter(([, body]) => body);
    if (parts.length === 0) return [];
    return [`### ${stamp(state.createdMs)} · [runs/${state.id}.md](../runs/${state.id}.md)\n\n${parts.map(([heading, body]) => `#### ${heading}\n\n${demote(body)}`).join('\n\n')}`];
  });
  return entries.join('\n\n');
}

function renderTarget(cwd, runs) {
  const rows = runs.map(({ state, doc }) => `| ${stamp(state.createdMs)} | ${playbookOf(state).label} | ${STATUS_TEXT[state.status] ?? state.status} | ${verdictOf(state, doc) || '—'} | [${cell(state.goal)}](../runs/${state.id}.md) |`);
  const lessons = runs.flatMap(({ state, doc }) => {
    const parts = LESSON_HEADINGS.map((heading) => [heading, sectionBody(doc, heading)]).filter(([, body]) => body);
    const stopped = state.status === 'halted' && state.statusReason ? [['중단된 이유', oneLine(state.statusReason)]] : [];
    const all = [...stopped, ...parts];
    if (all.length === 0) return [];
    return [`### ${stamp(state.createdMs)} · ${playbookOf(state).label} · ${oneLine(state.goal)}\n\n출처: [runs/${state.id}.md](../runs/${state.id}.md)\n\n${all.map(([heading, body]) => `#### ${heading}\n\n${demote(body)}`).join('\n\n')}`];
  });
  const decisions = decisionsBlock(runs.filter(({ state }) => isProjectImprove(state)));
  return `---
target: ${yamlString(cwd)}
runs: ${runs.length}
---

# ${path.basename(cwd)} 에서 쌓인 것

\`${cwd}\` 에서 돌린 실행들이 남긴 개선점이다. 개선제안 playbook 이 먼저 읽는 쪽이다. 쓰인 시점의 이야기이므로 지금도 그런지는 확인해야 한다.

## 실행

| 시작 | playbook | 상태 | 판정 | 목표 |
|---|---|---|---|---|
${rows.join('\n')}

## 회고가 남긴 것

${lessons.join('\n\n') || '아직 없다.'}

## 지난 개선제안의 판단

${decisions || '아직 없다.'}
`;
}

function writeDerived(runs) {
  writeFileAtomic(path.join(wikiDir(), 'index.md'), renderIndex(runs));
  writeFileAtomic(path.join(wikiDir(), 'proposals.md'), renderProposals(runs));
  const byCwd = new Map();
  for (const run of runs) byCwd.set(run.state.cwd, [...(byCwd.get(run.state.cwd) ?? []), run]);
  for (const [cwd, group] of byCwd) writeFileAtomic(targetPagePath(cwd), renderTarget(cwd, group));
}

function renderProposals(runs) {
  const entries = runs.flatMap(({ state, doc }) => {
    const bodies = PROPOSAL_HEADINGS.map((heading) => sectionBody(doc, heading)).filter(Boolean);
    if (bodies.length === 0) return [];
    return [`## ${stamp(state.createdMs)} · ${playbookOf(state).label} · ${oneLine(state.goal)}\n\n출처: [runs/${state.id}.md](runs/${state.id}.md)\n\n${bodies.map(demote).join('\n\n')}`];
  });
  return `# guppy-stack 개선 제안 모음

각 실행의 회고와 세션 report 에서 \`## ${PROPOSAL_HEADING}\` 절만 모았다. 최신 것이 위다. 쓰인 시점의 제안이므로 지금도 그런지는 확인해야 한다. 맨 아래에 지난 개선제안 실행이 무엇을 제안하고 버렸는지가 있다.

${entries.join('\n\n') || '아직 제안이 없다.'}

# 지난 개선제안의 판단

${decisionsBlock(runs.filter(({ state }) => isStackImprove(state))).replace(/\]\(\.\.\/runs\//g, '](runs/') || '아직 없다.'}
`;
}

/** Rewrite this run's page and the two pages derived from all runs. */
export function writeWiki(dir, state) {
  writeFileAtomic(wikiPagePath(state.id), renderWikiPage(dir, state));
  const runs = allRuns().map((run) => (run.state.id === state.id ? withDoc({ dir, state }) : run));
  writeDerived(runs);
  return wikiPagePath(state.id);
}

/** Rebuild every page from the run folders. */
export function rebuildWiki() {
  const runs = allRuns();
  for (const { dir, state } of runs) writeFileAtomic(wikiPagePath(state.id), renderWikiPage(dir, state));
  writeDerived(runs);
  return { wiki: wikiDir(), pages: runs.length };
}

/** Earlier runs in the same work folder: what an orchestrator should read before starting. */
export function relatedRuns(cwd, exceptId, limit = 5) {
  return allRuns()
    .filter(({ state }) => state.cwd === cwd && state.id !== exceptId && state.status !== 'running')
    .slice(0, limit)
    .map(({ state, doc }) => ({ goal: state.goal, playbook: playbookOf(state).key, status: state.status, verdict: verdictOf(state, doc), page: wikiPagePath(state.id) }));
}
