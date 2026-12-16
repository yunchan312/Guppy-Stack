import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(ROOT, 'skills/guppy-stack/scripts/guppy.mjs');
const FIXTURE = path.join(ROOT, 'evals/toy-cart');
const BUGGY = 'return amount - amount * percent;';
const FIXED = 'return amount - (amount * percent) / 100;';

/** A fresh copy of the sample project in its own git repo, with its own guppy home. */
function sandbox(sessionId) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-test-'));
  const repo = path.join(base, 'repo');
  fs.cpSync(FIXTURE, repo, { recursive: true });
  const git = (args) => spawnSync('git', args, { cwd: repo, encoding: 'utf8' });
  git(['init', '-q']);
  git(['add', '-A']);
  git(['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'init']);
  const env = { ...process.env, GUPPY_HOME: path.join(base, 'home'), GUPPY_NO_OPEN: '1', CLAUDE_CODE_SESSION_ID: sessionId, GUPPY_RUN: '' };
  delete env.HC_TERMINAL_ID;
  delete env.NODE_TEST_CONTEXT; // otherwise the sample project's own `node --test` reports through this runner and exits 0
  const guppy = (args, input) => {
    const result = spawnSync('node', [CLI, ...args], { cwd: repo, env, encoding: 'utf8', input });
    let json = null;
    try {
      json = JSON.parse(result.stdout);
    } catch {
      /* not every command prints JSON */
    }
    return { code: result.status, json, stdout: result.stdout, stderr: result.stderr };
  };
  const discount = path.join(repo, 'src/discount.mjs');
  const setDiscount = (line) => fs.writeFileSync(discount, fs.readFileSync(discount, 'utf8').replace(/return amount - .*;/, line));
  return { repo, guppy, git, setDiscount };
}

function startRun(box, extra = []) {
  const init = box.guppy(['init', '--goal', '쿠폰을 쓰면 합계가 0원이 된다', ...extra]);
  assert.equal(init.code, 0, init.stderr);
  const dir = init.json.dir;
  const write = (name, text) => fs.writeFileSync(path.join(dir, name), text);
  const state = () => JSON.parse(fs.readFileSync(path.join(dir, 'state.json'), 'utf8'));
  const report = () => fs.readFileSync(path.join(dir, 'report.html'), 'utf8');
  return { dir, write, state, report, init: init.json };
}

function throughSolution(box, run) {
  box.guppy(['brief', '--symptom', '10% 쿠폰을 쓰면 합계가 0원', '--repro', 'npm test', '--scope', 'src/**', '--done', '10% 쿠폰이 10%만 깎는다']);
  box.guppy(['check', 'add', '--name', 'unit', '--kind', 'repro', '--cmd', 'npm test']);
  box.guppy(['check', 'add', '--name', 'lint', '--kind', 'static', '--cmd', 'npm run lint']);
  assert.equal(box.guppy(['next']).json.stage, 'hypotheses');
  box.guppy(['hyp', 'add', '--claim', '할인율을 비율로 곱한다', '--predict', 'applyDiscount(100,10) 이 음수', '--check', '직접 호출']);
  box.guppy(['hyp', 'add', '--claim', 'subtotal 이 0을 준다', '--predict', 'subtotal 테스트 실패', '--check', 'npm test 출력']);
  assert.equal(box.guppy(['next']).json.stage, 'investigate');
  box.guppy(['hyp', 'set', 'H1', '--status', 'adopted', '--evidence', '`applyDiscount(100,10)` → `-900`']);
  box.guppy(['hyp', 'set', 'H2', '--status', 'rejected', '--evidence', 'subtotal 테스트는 통과']);
  assert.equal(box.guppy(['next']).json.stage, 'diagnosis');
  run.write('diagnosis.md', 'Root cause: applyDiscount 가 percent 를 그대로 곱한다 because 100 으로 나누지 않는다\n');
  assert.equal(box.guppy(['next']).json.stage, 'solution');
  run.write('solution.md', '## 고른 안\npercent / 100\n\n## 기각한 안\n호출부에서 나누기 — 호출부가 늘면 또 틀린다\n\n## 되돌릴 조건\n할인율을 비율로 저장하게 되면\n');
  assert.equal(box.guppy(['next']).json.stage, 'fix');
}

test('a run goes from goal to retrospective and the report follows every stage', () => {
  const box = sandbox('session-happy');
  const run = startRun(box);
  assert.match(run.report(), /진행 중/);

  const early = box.guppy(['next']);
  assert.equal(early.code, 1);
  assert.ok(early.json.problems.length >= 4);

  throughSolution(box, run);
  assert.equal(run.state().red.results.find((r) => r.name === 'unit').code !== 0, true);

  const noChange = box.guppy(['next']);
  assert.equal(noChange.code, 1);

  box.setDiscount(FIXED);
  run.write('fix.md', '`applyDiscount` 에서 percent 를 100 으로 나눈다.\n');
  assert.equal(box.guppy(['next']).json.stage, 'verify');

  const noVerdict = box.guppy(['next']);
  assert.equal(noVerdict.code, 1);
  assert.equal(run.state().attempts.length, 0, 'a missing verdict is not a failed attempt');

  run.write('verify.md', '처음 재현을 다시 돌렸다.\n\nVERDICT: PASS\n');
  const verified = box.guppy(['next']);
  assert.equal(verified.json.stage, 'retro', JSON.stringify(verified.json));
  assert.equal(run.state().attempts[0].result, 'pass');

  run.write('retro.md', '## 맞은 가설과 틀린 가설\nH1 채택, H2 기각\n\n## 예상과 어긋난 점\n없음\n\n## 다음에 구조로 고칠 것\n할인율 타입에 단위를 붙인다\n\n## guppy-stack 개선 제안\n없음. 단계와 통과 조건이 이 일에 맞았다\n\n## BrainClone\n기록할 트리거 없음\n');
  const done = box.guppy(['next']);
  assert.equal(done.json.status, 'completed');

  const html = run.report();
  assert.match(html, /완료/);
  assert.equal(html.includes('http-equiv="refresh"'), false);
  assert.match(html, /src\/discount\.mjs/);
  assert.match(html, /할인율 타입에 단위를 붙인다/);
});

test('a change outside the scope cannot pass the fix stage', () => {
  const box = sandbox('session-scope');
  const run = startRun(box);
  throughSolution(box, run);
  box.setDiscount(FIXED);
  fs.writeFileSync(path.join(box.repo, 'package.json'), fs.readFileSync(path.join(box.repo, 'package.json'), 'utf8').replace('"private": true', '"private": false'));
  run.write('fix.md', '수정');
  const result = box.guppy(['next']);
  assert.equal(result.code, 1);
  assert.match(result.json.problems.join(' '), /범위 밖 파일.*package\.json/);
  assert.equal(result.json.stage, 'fix');
});

test('a commit made during the run cannot pass the fix stage', () => {
  const box = sandbox('session-commit');
  const run = startRun(box);
  throughSolution(box, run);
  box.setDiscount(FIXED);
  box.git(['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qam', 'fix']);
  run.write('fix.md', '수정');
  const result = box.guppy(['next']);
  assert.equal(result.code, 1);
  assert.match(result.json.problems.join(' '), /커밋/);
});

test('a failed re-verification returns to fix, and a second one reopens the premise', () => {
  const box = sandbox('session-fail');
  const run = startRun(box);
  throughSolution(box, run);

  const wrongFix = () => {
    box.setDiscount('return amount - amount * percent * 1;');
    run.write('fix.md', '틀린 수정');
    assert.equal(box.guppy(['next']).json.stage, 'verify');
    run.write('verify.md', 'VERDICT: PASS\n');
    return box.guppy(['next']);
  };

  const first = wrongFix();
  assert.equal(first.code, 1);
  assert.equal(first.json.stage, 'fix');
  assert.equal(fs.existsSync(path.join(run.dir, 'verify.md')), false, 'a failed verdict is set aside');
  assert.equal(fs.existsSync(path.join(run.dir, 'verify.attempt-1.md')), true);

  box.setDiscount(BUGGY);
  const second = wrongFix();
  assert.equal(second.json.stage, 'hypotheses');
  assert.ok(run.state().premiseRequiredSinceMs > 0);

  const blocked = box.guppy(['next']);
  assert.equal(blocked.code, 1);
  assert.match(blocked.json.problems.join(' '), /premise\.md/);

  run.write('premise.md', '전제: 계산이 cart.mjs 에서 틀린다 → 직접 호출해 보니 discount.mjs 였다.\n');
  box.guppy(['hyp', 'add', '--claim', '나눗셈이 빠졌다', '--predict', '100 으로 나누면 통과', '--check', 'npm test']);
  assert.equal(box.guppy(['next']).json.stage, 'investigate');
  assert.equal(run.state().premiseRequiredSinceMs, 0);
});

test('the stop hook blocks only the session that owns an unfinished run', () => {
  const box = sandbox('session-hook');
  startRun(box);
  const hook = (payload) => box.guppy(['stop-hook'], JSON.stringify(payload));

  const blocked = hook({ session_id: 'session-hook', stop_hook_active: false });
  assert.equal(blocked.code, 0);
  assert.equal(blocked.json.decision, 'block');

  assert.equal(hook({ session_id: 'session-hook', stop_hook_active: true }).stdout, '');
  assert.equal(hook({ session_id: 'someone-else', stop_hook_active: false }).stdout, '');

  box.guppy(['halt', '--reason', '테스트 중단']);
  assert.equal(hook({ session_id: 'session-hook', stop_hook_active: false }).stdout, '');
});

test('the stop hook fails open on bad input', () => {
  const box = sandbox('session-bad');
  const result = box.guppy(['stop-hook'], 'not json');
  assert.equal(result.code, 0);
  assert.equal(result.stdout, '');
});

test('spawn refuses outside a Herdr terminal and says what to do instead', () => {
  const box = sandbox('session-spawn');
  startRun(box);
  const result = box.guppy(['spawn', 'investigator', '--task', 'H1 확인']);
  assert.equal(result.code, 1);
  assert.match(result.stderr, /subagent/);
});

const sections = (headings) => headings.map((heading) => `## ${heading}\n내용\n`).join('\n');
const RETRO = sections(['맞은 판단과 틀린 판단', '예상과 어긋난 점', '다음에 구조로 고칠 것', 'guppy-stack 개선 제안', 'BrainClone']);

test('the investigation playbook ends in a conclusion and refuses a changed work folder', () => {
  const box = sandbox('session-investigate');
  const run = startRun(box, ['--playbook', '조사']);
  assert.equal(run.init.playbook, 'investigate');
  assert.deepEqual(run.init.stages, ['질문 정리', '가설·질문 수립', '조사', '결론 보고', '회고']);

  box.guppy(['brief', '--symptom', '할인이 어떻게 계산되는가', '--done', '계산식을 파일:줄로 인용한다']);
  assert.equal(box.guppy(['next']).json.stage, 'hypotheses');
  box.guppy(['hyp', 'add', '--claim', 'percent 를 그대로 곱한다', '--predict', '100 으로 나누는 코드가 없다', '--check', 'src/discount.mjs 읽기']);
  assert.equal(box.guppy(['next']).json.stage, 'investigate');
  box.guppy(['hyp', 'set', 'H1', '--status', 'rejected', '--evidence', 'src/discount.mjs:2']);
  assert.equal(box.guppy(['next']).json.stage, 'report', 'an investigation may close with every hypothesis rejected');

  run.write('diagnosis.md', sections(['결론', '근거', '확인하지 못한 것']));
  box.setDiscount(FIXED);
  const touched = box.guppy(['next']);
  assert.equal(touched.code, 1);
  assert.match(touched.json.problems.join(' '), /읽기만 하는 실행/);
  box.setDiscount(BUGGY);
  assert.equal(box.guppy(['next']).json.stage, 'retro');
  run.write('retro.md', sections(['맞은 가설과 틀린 가설', '예상과 어긋난 점', '다음에 구조로 고칠 것', 'guppy-stack 개선 제안', 'BrainClone']));
  assert.equal(box.guppy(['next']).json.status, 'completed');
  assert.match(run.report(), /조사만/);
});

test('the making playbook wants a completion check that fails before the thing exists', () => {
  const box = sandbox('session-make');
  const run = startRun(box, ['--playbook', 'make']);
  box.guppy(['brief', '--symptom', '할인 계산을 고친다', '--scope', 'src/**', '--done', '10% 쿠폰이 10%만 깎는다']);
  box.guppy(['check', 'add', '--name', 'lint', '--kind', 'repro', '--cmd', 'npm run lint']);
  const green = box.guppy(['next']);
  assert.equal(green.code, 1);
  assert.match(green.json.problems.join(' '), /만들기 전인데 통과/);
  box.guppy(['check', 'rm', '--name', 'lint']);
  box.guppy(['check', 'add', '--name', 'unit', '--kind', 'repro', '--cmd', 'npm test']);
  assert.equal(box.guppy(['next']).json.stage, 'design');
  run.write('solution.md', sections(['고른 안', '기각한 안', '되돌릴 조건']));
  assert.equal(box.guppy(['next']).json.stage, 'build');
  box.setDiscount(FIXED);
  run.write('fix.md', '할인율을 100으로 나눔');
  assert.equal(box.guppy(['next']).json.stage, 'verify');
  run.write('verify.md', 'VERDICT: PASS\n');
  assert.equal(box.guppy(['next']).json.stage, 'retro');
  run.write('retro.md', RETRO);
  assert.equal(box.guppy(['next']).json.status, 'completed');
});

test('the restructuring playbook pins behavior with checks that pass before and after', () => {
  const box = sandbox('session-refactor');
  const run = startRun(box, ['--playbook', '구조변경']);
  box.guppy(['brief', '--symptom', 'discount 모듈을 정리한다', '--scope', 'src/**', '--done', '동작이 그대로다']);
  assert.match(box.guppy(['next']).json.problems.join(' '), /동작을 고정할 검사가 없습니다/);
  box.guppy(['check', 'add', '--name', 'unit', '--kind', 'static', '--cmd', 'npm test']);
  assert.match(box.guppy(['next']).json.problems.join(' '), /바꾸기 전인데 실패/);
  box.guppy(['check', 'rm', '--name', 'unit']);
  box.guppy(['check', 'add', '--name', 'lint', '--kind', 'static', '--cmd', 'npm run lint']);
  assert.equal(box.guppy(['next']).json.stage, 'design');
  run.write('solution.md', sections(['지금 구조의 문제', '고른 안', '기각한 안', '되돌릴 조건']));
  assert.equal(box.guppy(['next']).json.stage, 'change');
  box.setDiscount('return amount - amount * percent; // moved');
  run.write('fix.md', '주석 추가');
  assert.equal(box.guppy(['next']).json.stage, 'verify');
  run.write('verify.md', 'VERDICT: PASS\n');
  assert.equal(box.guppy(['next']).json.stage, 'retro', 'no evidence file is needed when the pinned checks pass');
});

test('the flush playbook may commit, and two failed checks reopen the plan with a premise note', () => {
  const box = sandbox('session-flush');
  const run = startRun(box, ['--playbook', 'flush', '--cwd', box.repo]);
  assert.deepEqual(run.state().brief.scope, ['**']);
  run.write('candidates.md', sections(['읽은 report', '새로 넣을 것', '정리할 것', '기록하지 않는 것']));
  assert.equal(box.guppy(['next']).json.stage, 'plan');
  run.write('plan.md', sections(['쓸 곳', '정리 방법', '상한과 순서']));
  assert.equal(box.guppy(['next']).json.stage, 'write');
  assert.match(box.guppy(['next']).json.problems.join(' '), /바뀐 파일이 없습니다/);

  fs.writeFileSync(path.join(box.repo, 'note.md'), '새 기록\n');
  box.git(['add', '-A']);
  box.git(['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'docs: note']);
  run.write('fix.md', 'note.md 추가');
  assert.equal(box.guppy(['next']).json.stage, 'verify', 'a commit made by the run counts as its change');

  run.write('verify.md', 'VERDICT: FAIL\n');
  assert.equal(box.guppy(['next']).json.stage, 'write');
  box.guppy(['next']);
  run.write('verify.md', 'VERDICT: FAIL\n');
  assert.equal(box.guppy(['next']).json.stage, 'plan', 'two failures in a row go back to the plan');
  assert.match(box.guppy(['next']).json.problems.join(' '), /premise\.md/);
  run.write('premise.md', '전제: 규칙을 잘못 읽었다\n');
  assert.equal(box.guppy(['next']).json.stage, 'write');
});

test('the session retrospective writes its report and then runs the flush stages', () => {
  const box = sandbox('session-session');
  const run = startRun(box, ['--playbook', '세션 회고', '--cwd', box.repo]);
  assert.deepEqual(run.init.stages, ['세션 훑기', '세션 report', 'report 읽기', '기록 계획', '기록', '규칙 대조', '회고']);
  run.write('collect.md', sections(['한 일', '사용자가 바로잡은 것', '막히거나 되돌아간 곳']));
  assert.equal(box.guppy(['next']).json.stage, 'session-report');
  assert.match(box.guppy(['next']).json.problems.join(' '), /session-report\.md/);
  run.write('session-report.md', sections(['guppy-stack 개선 제안', 'BrainClone 에 넣을 것']));
  assert.equal(box.guppy(['next']).json.stage, 'collect');
  assert.match(run.report(), /세션 report/);
});

test('the playbook can be switched only before the first stage closes', () => {
  const box = sandbox('session-switch');
  const run = startRun(box);
  const switched = box.guppy(['switch', '--to', '조사만', '--reason', '고칠지는 나중에 정한다']);
  assert.equal(switched.json.playbook, 'investigate');
  assert.equal(run.state().stage, 'goal');
  box.guppy(['brief', '--symptom', '왜 0원이 되는가', '--done', '원인을 인용한다']);
  assert.equal(box.guppy(['next']).json.stage, 'hypotheses');
  assert.equal(box.guppy(['switch', '--to', 'fix', '--reason', '고치기로 함']).code, 1);
  assert.equal(box.guppy(['init', '--goal', 'x', '--playbook', '없는것']).code, 1);
  assert.equal(box.guppy(['playbooks']).json.length, 6);
});
