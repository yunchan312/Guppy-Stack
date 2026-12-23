import test from 'node:test';
import assert from 'node:assert/strict';
import * as gates from '../skills/guppy-stack/scripts/lib/gates.mjs';
import { PLAYBOOKS, headingsOf as headingsOfPlaybook } from '../skills/guppy-stack/scripts/lib/playbooks.mjs';

const headingsOf = (playbook, stage) => PLAYBOOKS[playbook].stages.find((s) => s.key === stage).gate.headings;
const SOLUTION = headingsOf('fix', 'solution');
const RETRO = headingsOf('fix', 'retro');

const baseState = (overrides = {}) => ({
  brief: { symptom: '쿠폰을 쓰면 합계가 0원', repro: 'npm test', manualRepro: false, scope: ['src/**'], done: ['10% 쿠폰이 10%만 깎는다'] },
  checks: [{ name: 'unit', kind: 'repro', cmd: 'npm test' }],
  hypotheses: [],
  premiseRequiredSinceMs: 0,
  ...overrides,
});
const hypothesis = (overrides = {}) => ({ id: 'H1', claim: '할인율을 비율로 쓴다', predict: 'percent=10 이면 음수가 된다', check: 'applyDiscount(100, 10) 출력', status: 'open', evidence: '', createdMs: 1, ...overrides });
const noGit = { git: false, changed: [], headMoved: false };

test('goal passes when the brief is complete and the repro check fails before the fix', () => {
  const problems = gates.gateGoal(baseState(), { redResults: [{ name: 'unit', kind: 'repro', code: 1 }], evidenceCount: 0, skipRed: false });
  assert.deepEqual(problems, []);
});

test('goal rejects a repro check that already passes', () => {
  const problems = gates.gateGoal(baseState(), { redResults: [{ name: 'unit', kind: 'repro', code: 0 }], evidenceCount: 0, skipRed: false });
  assert.equal(problems.length, 1);
  assert.match(problems[0], /수정 전인데 통과/);
});

test('goal accepts a passing repro check when the red check is skipped with a reason', () => {
  const problems = gates.gateGoal(baseState(), { redResults: [{ name: 'unit', kind: 'repro', code: 0 }], evidenceCount: 0, skipRed: true });
  assert.deepEqual(problems, []);
});

test('goal rejects a static check that fails before the fix', () => {
  const state = baseState({ checks: [{ name: 'unit', kind: 'repro', cmd: 'x' }, { name: 'lint', kind: 'static', cmd: 'y' }] });
  const problems = gates.gateGoal(state, { redResults: [{ name: 'unit', kind: 'repro', code: 1 }, { name: 'lint', kind: 'static', code: 2 }], evidenceCount: 0, skipRed: false });
  assert.equal(problems.length, 1);
  assert.match(problems[0], /수정 전부터 실패/);
});

test('goal lists every missing brief field', () => {
  const state = baseState({ brief: { symptom: '', repro: '', manualRepro: false, scope: [], done: [] }, checks: [] });
  const problems = gates.gateGoal(state, { redResults: [], evidenceCount: 0, skipRed: false });
  assert.equal(problems.length, 5);
});

test('goal with a manual repro needs evidence captured before the fix', () => {
  const state = baseState({ brief: { ...baseState().brief, manualRepro: true }, checks: [] });
  assert.equal(gates.gateGoal(state, { redResults: [], evidenceCount: 0, skipRed: false }).length, 1);
  assert.deepEqual(gates.gateGoal(state, { redResults: [], evidenceCount: 1, skipRed: false }), []);
});

test('hypotheses needs a prediction written before any check runs', () => {
  assert.equal(gates.gateHypotheses(baseState(), '').length, 1);
  const withoutPrediction = baseState({ hypotheses: [hypothesis({ predict: ' ' })] });
  assert.equal(gates.gateHypotheses(withoutPrediction, '').length, 2);
  assert.deepEqual(gates.gateHypotheses(baseState({ hypotheses: [hypothesis()] }), ''), []);
});

test('after repeated failed fixes, hypotheses needs a premise review and a new hypothesis', () => {
  const before = '## 전제 재검토\n지난번에 쓴 것\n';
  const state = baseState({ premiseRequiredSinceMs: 100, premiseHash: gates.premiseHash(before), hypotheses: [hypothesis({ status: 'adopted', createdMs: 50 })] });
  assert.equal(gates.gateHypotheses(state, before).length, 2);
  assert.equal(gates.gateHypotheses(state, '## 전제 재검토\n').length, 2, 'emptying the section is not a review');
  const reviewed = { ...state, hypotheses: [...state.hypotheses, hypothesis({ id: 'H2', createdMs: 150 })] };
  assert.deepEqual(gates.gateHypotheses(reviewed, '## 전제 재검토\n이번에 다시 본 것\n'), []);
});

test('investigate needs every hypothesis judged with evidence and one adopted', () => {
  assert.equal(gates.gateJudged(baseState({ hypotheses: [hypothesis()] })).length, 2);
  assert.equal(gates.gateJudged(baseState({ hypotheses: [hypothesis({ status: 'adopted' })] })).length, 1);
  assert.equal(gates.gateJudged(baseState({ hypotheses: [hypothesis({ status: 'rejected', evidence: '출력이 예측과 다름' })] })).length, 1);
  assert.deepEqual(gates.gateJudged(baseState({ hypotheses: [hypothesis({ status: 'adopted', evidence: 'applyDiscount(100,10) = -900' })] })), []);
});

test('diagnosis needs a root cause line with a mechanism', () => {
  assert.equal(gates.gateDiagnosis('', '진단').length, 1);
  assert.equal(gates.gateDiagnosis('## 진단\n합계가 0원이 된다.', '진단').length, 1);
  assert.equal(gates.gateDiagnosis('## 진단\nRoot cause: 할인이 잘못됨', '진단').length, 1);
  assert.equal(gates.gateDiagnosis('## 요약\nRoot cause: A because B\n\n## 진단\n모름\n', '진단').length, 1, 'the line has to be in the diagnosis section');
  assert.deepEqual(gates.gateDiagnosis('## 진단\n\nRoot cause: applyDiscount 가 percent 를 비율로 곱한다 because 100 으로 나누지 않는다\n', '진단'), []);
});

test('solution needs the chosen option, the rejected options, and what would reverse it', () => {
  const full = '## 고른 안\npercent/100\n\n## 기각한 안\n호출부에서 나누기 — 다른 호출부가 생기면 또 틀린다\n\n## 되돌릴 조건\n할인율을 비율로 저장하게 되면\n';
  assert.deepEqual(gates.gateSections(full, SOLUTION), []);
  assert.equal(gates.gateSections('## 고른 안\npercent/100\n\n## 기각한 안\n\n## 되돌릴 조건\n', SOLUTION).length, 2);
});

test('fix rejects files changed outside the scope', () => {
  const problems = gates.gateChanges(baseState(), { doc: '## 바꾼 것\n할인 계산 수정', heading: '바꾼 것', git: { git: true, changed: ['src/discount.mjs', 'package.json'], headMoved: false } });
  assert.equal(problems.length, 1);
  assert.match(problems[0], /package\.json/);
});

test('fix rejects a commit made during the run and an empty change', () => {
  assert.match(gates.gateChanges(baseState(), { doc: '## 바꾼 것\nx', heading: '바꾼 것', git: { git: true, changed: ['src/a.mjs'], headMoved: true } })[0], /커밋/);
  assert.match(gates.gateChanges(baseState(), { doc: '## 바꾼 것\nx', heading: '바꾼 것', git: { git: true, changed: [], headMoved: false } })[0], /바뀐 파일이 없습니다/);
  assert.deepEqual(gates.gateChanges(baseState(), { doc: '## 바꾼 것\nx', heading: '바꾼 것', git: { git: true, changed: ['src/a.mjs'], headMoved: false } }), []);
});

test('verify is not judged until the verifier has written a verdict', () => {
  assert.equal(gates.verifyPreconditions(baseState(), { verify: '', git: noGit }).length, 1);
  assert.equal(gates.verifyPreconditions(baseState(), { verify: '다 됐습니다', git: noGit }).length, 1);
  assert.deepEqual(gates.verifyPreconditions(baseState(), { verify: 'VERDICT: PASS\n', git: noGit }), []);
});

test('verify fails on a red check even when the verifier says PASS', () => {
  const failures = gates.verifyFailures(baseState(), { verify: 'VERDICT: PASS', checkResults: [{ name: 'unit', code: 1 }], evidenceSinceFix: 0 });
  assert.equal(failures.length, 1);
});

test('verify fails on a FAIL verdict even when every check is green', () => {
  const failures = gates.verifyFailures(baseState(), { verify: 'VERDICT: FAIL', checkResults: [{ name: 'unit', code: 0 }], evidenceSinceFix: 0 });
  assert.equal(failures.length, 1);
});

test('verify without a repro check needs evidence captured after the fix', () => {
  const state = baseState({ checks: [] });
  assert.equal(gates.verifyFailures(state, { verify: 'VERDICT: PASS', checkResults: [], evidenceSinceFix: 0 }).length, 1);
  assert.deepEqual(gates.verifyFailures(state, { verify: 'VERDICT: PASS', checkResults: [], evidenceSinceFix: 1 }), []);
});

test('retro needs every section filled, including proposals for guppy-stack itself', () => {
  const full = RETRO.map((heading) => `## ${heading}\n내용\n`).join('\n');
  assert.deepEqual(gates.gateSections(full, RETRO), []);
  assert.equal(gates.gateSections('## 맞은 가설과 틀린 가설\nH1 채택\n', RETRO).length, 4);
  const withoutProposals = RETRO.filter((heading) => heading !== 'guppy-stack 개선 제안').map((heading) => `## ${heading}\n내용\n`).join('\n');
  assert.match(gates.gateSections(withoutProposals, RETRO)[0], /guppy-stack 개선 제안/);
});

test('the summary is at most five lines of 140 characters, not counting blank lines', () => {
  const doc = (lines) => `## 요약\n\n${lines.join('\n\n')}\n\n## 결론\n${'길다\n'.repeat(20)}`;
  assert.deepEqual(gates.gateSummary(doc(Array(5).fill('가'.repeat(140)))), []);
  assert.match(gates.gateSummary(doc(Array(6).fill('줄')))[0], /6줄/);
  assert.match(gates.gateSummary(doc(['가'.repeat(141)]))[0], /140자/);
  assert.equal(gates.gateSummary('## 요약\n\n## 결론\n답\n').length, 1);
});

test('a heading quoted inside a code fence does not end or start a section', () => {
  const doc = '## 근거\n```\n## 결론\n인용\n```\n끝\n\n## 결론\n';
  assert.match(gates.sectionBody(doc, '근거'), /인용[\s\S]*끝/);
  assert.equal(gates.sectionBody(doc, '결론'), '');
});

test('no playbook uses the same heading twice, and every one starts with the summary and ends by checking it', () => {
  for (const playbook of Object.values(PLAYBOOKS)) {
    const headings = headingsOfPlaybook(playbook);
    assert.equal(new Set(headings).size, headings.length, playbook.key);
    assert.equal(headings[0], '요약');
    assert.equal(playbook.stages.at(-1).gate.summary, true, playbook.key);
  }
});

test('BLOCKED is a verdict only in verify.md, not in a run document', () => {
  assert.match(gates.verifyPreconditions(baseState(), { verify: 'VERDICT: BLOCKED\n', git: noGit })[0], /BLOCKED/);
  assert.equal(gates.gateVerdict('## 판정\nVERDICT: BLOCKED\n').length, 1);
});
