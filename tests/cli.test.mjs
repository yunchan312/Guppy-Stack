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

function startRun(box) {
  const init = box.guppy(['init', '--goal', '쿠폰을 쓰면 합계가 0원이 된다']);
  assert.equal(init.code, 0, init.stderr);
  const dir = init.json.dir;
  const write = (name, text) => fs.writeFileSync(path.join(dir, name), text);
  const state = () => JSON.parse(fs.readFileSync(path.join(dir, 'state.json'), 'utf8'));
  const report = () => fs.readFileSync(path.join(dir, 'report.html'), 'utf8');
  return { dir, write, state, report };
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
