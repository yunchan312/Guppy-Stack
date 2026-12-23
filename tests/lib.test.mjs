import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { changedAfterBuild, changedSince, inScope, outOfScope, takeBuilt } from '../skills/guppy-stack/scripts/lib/scope.mjs';
import { escapeHtml, renderMarkdown } from '../skills/guppy-stack/scripts/lib/md.mjs';
import { duration, renderReport } from '../skills/guppy-stack/scripts/lib/render.mjs';
import { decideStop } from '../skills/guppy-stack/scripts/lib/stop-hook.mjs';
import { completeStage, failsSincePremise, rewindTo } from '../skills/guppy-stack/scripts/lib/state.mjs';
import { PLAYBOOKS, findPlaybook } from '../skills/guppy-stack/scripts/lib/playbooks.mjs';

const STAGE_KEYS = PLAYBOOKS.fix.stages.map((stage) => stage.key);
import { keywordsOf } from '../skills/guppy-stack/scripts/lib/keywords.mjs';
import { parseArgs } from '../skills/guppy-stack/scripts/lib/util.mjs';
import { folderTrust } from '../skills/guppy-stack/scripts/lib/trust.mjs';

test('scope globs: ** crosses folders, * stays in one, a trailing slash covers the folder', () => {
  assert.equal(inScope('src/a/b/c.ts', ['src/**']), true);
  assert.equal(inScope('src/c.ts', ['src/**/*.ts']), true);
  assert.equal(inScope('src/a/c.ts', ['src/*.ts']), false);
  assert.equal(inScope('src/a/c.ts', ['src/']), true);
  assert.equal(inScope('srcx/c.ts', ['src/**']), false);
  assert.equal(inScope('./src/c.ts', ['./src/**']), true);
  assert.deepEqual(outOfScope(['src/a.ts', 'package.json'], ['src/**']), ['package.json']);
});

test('changedSince ignores files that were already dirty and are untouched', () => {
  const baseline = { dirty: { 'notes.md': 'aaa', 'src/old.ts': 'bbb' } };
  const current = { 'notes.md': 'aaa', 'src/old.ts': 'ccc', 'src/new.ts': 'ddd' };
  assert.deepEqual(changedSince(baseline, current), ['src/new.ts', 'src/old.ts']);
});

test('changedSince reports a dirty file that the run reverted', () => {
  assert.deepEqual(changedSince({ dirty: { 'a.ts': 'x' } }, {}), ['a.ts']);
});

test('markdown output escapes HTML from agent-written text', () => {
  const html = renderMarkdown('<script>alert(1)</script>\n\n`<b>` and **bold**');
  assert.equal(html.includes('<script>'), false);
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /<code>&lt;b&gt;<\/code>/);
  assert.match(html, /<strong>bold<\/strong>/);
});

test('markdown renders headings, lists, and fenced code', () => {
  const html = renderMarkdown('## 제목\n\n- 하나\n- 둘\n\n1. 첫째\n\n```\nconst a = 1 < 2;\n```\n');
  assert.match(html, /<h4>제목<\/h4>/);
  assert.match(html, /<ul><li>하나<\/li><li>둘<\/li><\/ul>/);
  assert.match(html, /<ol><li>첫째<\/li><\/ol>/);
  assert.match(html, /<pre><code>const a = 1 &lt; 2;<\/code><\/pre>/);
});

test('markdown refuses javascript: links', () => {
  assert.equal(renderMarkdown('[x](javascript:alert(1))').includes('href'), false);
  assert.match(renderMarkdown('[증거](evidence/a.png)'), /<a href="evidence\/a.png">증거<\/a>/);
});

test('escapeHtml covers quotes', () => {
  assert.equal(escapeHtml(`"a" & 'b'`), '&quot;a&quot; &amp; &#39;b&#39;');
});

const stages = (activeKey) => Object.fromEntries(STAGE_KEYS.map((key, i) => [key, { status: i < STAGE_KEYS.indexOf(activeKey) ? 'done' : key === activeKey ? 'active' : 'pending' }]));
const runState = (overrides = {}) => ({
  id: '20261216-101500-toy',
  goal: '쿠폰 <b>버그</b>',
  cwd: '/tmp/toy',
  createdMs: 1_000,
  updatedMs: 61_000,
  status: 'running',
  statusReason: '',
  stage: 'investigate',
  stages: stages('investigate'),
  brief: { symptom: '합계 0원', repro: 'npm test', manualRepro: false, scope: ['src/**'], done: ['통과'] },
  checks: [{ name: 'unit', kind: 'repro', cmd: 'npm test' }],
  red: { results: [{ name: 'unit', kind: 'repro', code: 1 }], skipped: '' },
  hypotheses: [{ id: 'H1', claim: '비율로 곱함', predict: '음수', check: '직접 호출', status: 'adopted', evidence: '`-900`' }],
  attempts: [],
  premiseRequiredSinceMs: 0,
  lastPremiseMs: 0,
  children: [],
  humanInterventions: 0,
  log: [{ ms: 1_000, text: '실행 시작' }],
  ...overrides,
});
const files = (overrides = {}) => ({ doc: '', verify: '', evidence: [], ...overrides });

test('a running report refreshes itself and escapes the goal', () => {
  const html = renderReport(runState(), files(), { nowMs: 61_000 });
  assert.match(html, /http-equiv="refresh"/);
  assert.match(html, /쿠폰 &lt;b&gt;버그&lt;\/b&gt;/);
  assert.match(html, /진행 중/);
  assert.match(html, /<code>-900<\/code>/);
});

test('a finished report stops refreshing and shows the retrospective', () => {
  const state = runState({ status: 'completed', stage: 'retro', stages: Object.fromEntries(STAGE_KEYS.map((key) => [key, { status: 'done' }])) });
  const html = renderReport(state, files({ doc: '## 예상과 어긋난 점\n없음' }), { nowMs: 99_000 });
  assert.equal(html.includes('http-equiv="refresh"'), false);
  assert.match(html, /예상과 어긋난 점/);
});

test('a halted report shows why it stopped', () => {
  const html = renderReport(runState({ status: 'halted', statusReason: '재검증이 4번 실패' }), files(), { nowMs: 61_000 });
  assert.match(html, /중단/);
  assert.match(html, /재검증이 4번 실패/);
});

test('the report shows failed checks with their output open', () => {
  const attempts = [{ n: 1, ms: 50_000, result: 'fail', failures: ['실패한 검사: unit(exit 1).'], checks: [{ name: 'unit', code: 1, ms: 1200, tail: 'AssertionError' }] }];
  const html = renderReport(runState({ attempts }), files({ verify: 'VERDICT: FAIL' }), { nowMs: 61_000 });
  assert.match(html, /1차 시도/);
  assert.match(html, /<details open>/);
  assert.match(html, /AssertionError/);
});

test('duration reads in Korean units', () => {
  assert.equal(duration(42_000), '42초');
  assert.equal(duration(125_000), '2분 5초');
  assert.equal(duration(3_720_000), '1시간 2분');
});

test('the stop hook blocks a running run once and never loops', () => {
  const state = runState();
  assert.equal(decideStop({ stop_hook_active: false }, state).block, true);
  assert.equal(decideStop({ stop_hook_active: true }, state).block, false);
});

test('the stop hook names the children that are still working and says how to wait for them', () => {
  const state = runState();
  const one = decideStop({}, state, ['gs-1-inv1']).reason;
  assert.match(one, /gs-1-inv1/);
  assert.match(one, /`hc wait gs-1-inv1`/);
  assert.doesNotMatch(one, /계속 진행해서/);
  assert.match(one, /halt[\s\S]*pause/);
  const two = decideStop({}, state, ['gs-1-inv1', 'gs-1-inv2']).reason;
  assert.match(two, /gs-1-inv1, gs-1-inv2/);
  assert.match(two, /`hc wait --children all`/);
  assert.match(decideStop({}, state, []).reason, /계속 진행해서/);
  assert.equal(decideStop({ stop_hook_active: true }, state, ['gs-1-inv1']).block, false);
});

test('the stop hook lets finished, halted, paused, and unrelated sessions stop', () => {
  for (const status of ['completed', 'halted', 'paused']) assert.equal(decideStop({}, runState({ status })).block, false);
  assert.equal(decideStop({}, null).block, false);
});

test('completing the last stage completes the run', () => {
  const done = completeStage(runState({ stage: 'retro', stages: stages('retro') }), 'retro');
  assert.equal(done.status, 'completed');
  assert.equal(done.stages.retro.status, 'done');
});

test('rewinding resets the later stages to pending', () => {
  const back = rewindTo(runState({ stage: 'verify', stages: stages('verify') }), 'fix', '1차 재검증 실패');
  assert.equal(back.stage, 'fix');
  assert.equal(back.stages.fix.status, 'active');
  assert.equal(back.stages.verify.status, 'pending');
  assert.equal(back.stages.solution.status, 'done');
});

test('failures are counted from the last premise review', () => {
  const attempts = [{ result: 'fail', ms: 10 }, { result: 'fail', ms: 20 }, { result: 'fail', ms: 40 }];
  assert.equal(failsSincePremise(runState({ attempts, lastPremiseMs: 0 })), 3);
  assert.equal(failsSincePremise(runState({ attempts, lastPremiseMs: 30 })), 1);
});

test('parseArgs keeps repeated flags as a list and bare flags as true', () => {
  const { flags, positional } = parseArgs(['add', '--scope', 'a', '--scope', 'b', '--human', '--name', 'x']);
  assert.deepEqual(positional, ['add']);
  assert.deepEqual(flags.scope, ['a', 'b']);
  assert.equal(flags.human, true);
  assert.equal(flags.name, 'x');
});

test('parseArgs never takes the text after a flag that has no value', () => {
  for (const flag of ['human', 'all', 'replace', 'manual-repro', 'no-open']) {
    const { flags, positional } = parseArgs([`--${flag}`, '글 하나', '--name', 'x']);
    assert.equal(flags[flag], true, flag);
    assert.deepEqual(positional, ['글 하나'], flag);
    assert.equal(flags.name, 'x');
  }
});

test('folder trust comes from the folder or any folder above it, and is null when it cannot be known', (t) => {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-trust-')));
  const cwd = path.join(base, 'work', 'repo');
  fs.mkdirSync(cwd, { recursive: true });
  const before = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = base;
  t.after(() => (before === undefined ? delete process.env.CLAUDE_CONFIG_DIR : (process.env.CLAUDE_CONFIG_DIR = before)));
  const claude = { fixer: { argv: ['claude', '--model', 'opus'] } };
  const withFile = (text) => {
    fs.writeFileSync(path.join(base, '.claude.json'), text);
    return folderTrust(cwd, () => claude);
  };
  const withProjects = (projects) => withFile(JSON.stringify({ projects }));
  const yes = { hasTrustDialogAccepted: true };

  assert.equal(folderTrust(cwd, () => claude), null, 'no file');
  assert.equal(withProjects({}), false);
  assert.equal(withProjects({ [cwd]: { hasTrustDialogAccepted: false }, [`${cwd}2`]: yes, [path.join(cwd, 'sub')]: yes }), false);
  assert.equal(withProjects({ [cwd]: yes }), true);
  assert.equal(withProjects({ [cwd]: { hasTrustDialogAccepted: false }, [path.dirname(cwd)]: yes }), true);
  for (const text of ['{broken', 'null', '{}', '{"projects":[]}', '{"projects":"x"}']) assert.equal(withFile(text), null, text);

  withProjects({ [cwd]: yes });
  assert.equal(folderTrust(cwd, () => ({ fixer: { argv: ['codex'] } })), null, 'no role runs Claude Code');
  assert.equal(folderTrust(cwd, () => { throw new Error('broken config'); }), null);
});

const openZones = (html) => [...html.matchAll(/<details class="zone" id="([\w-]+)" open>/g)].map((match) => match[1]);

test('the report shows the summary on top and folds every other section', () => {
  const doc = '## 요약\n- 할인율을 나누지 않았다\n\n## 진단\nRoot cause: A because B\n\n## 바꾼 것\n';
  const html = renderReport(runState({ status: 'completed', attempts: [{ n: 1, ms: 1, result: 'pass', failures: [], checks: [] }] }), files({ doc }), { nowMs: 61_000 });
  const [top, rest] = html.split('</header>');
  assert.match(top, /할인율을 나누지 않았다/);
  assert.match(top, />PASS</);
  assert.doesNotMatch(rest, /할인율을 나누지 않았다/);
  assert.match(rest, /<summary>진단<\/summary>/);
  assert.deepEqual(openZones(html), [], 'a finished report starts fully folded');
});

test('a running report opens only the part the current stage works on', () => {
  const doc = '## 요약\n\n## 진단\n\n## 고른 안\n정함\n\n## 기각한 안\n\n## 되돌릴 조건\n';
  const at = (stage) => openZones(renderReport(runState({ stage, stages: stages(stage) }), files({ doc }), { nowMs: 61_000 }));
  assert.deepEqual(at('goal'), ['goal']);
  assert.deepEqual(at('investigate'), ['hypotheses']);
  assert.deepEqual(at('diagnosis'), ['doc-1']);
  assert.deepEqual(at('solution'), ['doc-3'], 'the first section still to write');
  assert.deepEqual(at('verify'), ['verify']);
  assert.match(renderReport(runState(), files({ doc }), { nowMs: 61_000 }), /아직 요약이 없습니다\. 지금 단계: 가설 검증/);
});

test('the improvement playbook is called 개선제안 and still answers to its old names', () => {
  assert.equal(PLAYBOOKS.improve.label, '개선제안');
  for (const name of ['개선제안', '개선', '개선하기', 'improve']) assert.equal(findPlaybook(name)?.key, 'improve', name);
});

test('keywords are file names first, then words without particles, at most twelve', () => {
  assert.deepEqual(keywordsOf('쿠폰을 쓰면 쿠폰이 0원 src/discount.mjs:3 PASS/FAIL'), ['discount.mjs', '쿠폰', '쓰면', '0원', 'PASS', 'FAIL']);
  assert.equal(keywordsOf(Array.from({ length: 20 }, (_, i) => `낱말${i}`).join(' ')).length, 12);
});

test('the first commit is compared from the repository root when the run works below it', () => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-scope-'));
  const git = (...args) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: repo });
  const cwd = path.join(repo, 'src');
  fs.mkdirSync(cwd);
  fs.writeFileSync(path.join(cwd, 'a.txt'), 'a');
  git('init', '-q');
  const state = { cwd, brief: { scope: ['src/**'] }, ...takeBuilt(cwd) };
  assert.deepEqual(changedAfterBuild(state), [], 'still no commit');
  fs.writeFileSync(path.join(cwd, 'b.txt'), 'b');
  git('add', '-A');
  git('commit', '-qm', 'first');
  assert.deepEqual(changedAfterBuild(state), ['src/b.txt']);
});
