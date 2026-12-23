import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { joinSections, splitSections } from '../skills/guppy-stack/scripts/lib/md.mjs';
import { PLAYBOOKS, headingsOf } from '../skills/guppy-stack/scripts/lib/playbooks.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(ROOT, 'skills/guppy-stack/scripts/guppy.mjs');
const FIXTURE = path.join(ROOT, 'evals/toy-cart');
const EXAMPLE_CONFIG = JSON.parse(fs.readFileSync(path.join(ROOT, 'skills/guppy-stack/config.example.json'), 'utf8'));
const BUGGY = 'return amount - amount * percent;';
const FIXED = 'return amount - (amount * percent) / 100;';

/** A fresh copy of the sample project in its own git repo, with its own guppy home. */
function sandbox(sessionId, sessionEnv = 'CLAUDE_CODE_SESSION_ID') {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-test-'));
  const repo = path.join(base, 'repo');
  fs.cpSync(FIXTURE, repo, { recursive: true });
  const git = (args) => spawnSync('git', args, { cwd: repo, encoding: 'utf8' });
  git(['init', '-q']);
  git(['add', '-A']);
  git(['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'init']);
  const env = { ...process.env, GUPPY_HOME: path.join(base, 'home'), CLAUDE_CONFIG_DIR: base, GUPPY_NO_OPEN: '1', GUPPY_RUN: '' };
  for (const key of ['CLAUDE_CODE_SESSION_ID', 'CODEX_SESSION_ID', 'CODEX_THREAD_ID']) delete env[key];
  env[sessionEnv] = sessionId;
  // Runs start only inside Herdr: a stand-in `hc` that answers every call, and the id Herdr gives its terminals.
  const bin = path.join(base, 'herdr');
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'hc'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  env.PATH = `${bin}:${process.env.PATH}`;
  env.HC_TERMINAL_ID = 't-test';
  const setConfig = (change = {}) => {
    fs.mkdirSync(env.GUPPY_HOME, { recursive: true });
    fs.writeFileSync(path.join(env.GUPPY_HOME, 'config.json'), JSON.stringify({ ...EXAMPLE_CONFIG, knowledgeBase: { path: repo, rules: 'CLAUDE.md' }, ...change }));
  };
  setConfig();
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
  return { base, env, repo, guppy, git, setDiscount, setConfig };
}

function startRun(box, extra = []) {
  const init = box.guppy(['init', '--goal', '쿠폰을 쓰면 합계가 0원이 된다', ...extra]);
  assert.equal(init.code, 0, init.stderr);
  const dir = init.json.dir;
  const write = (name, text) => fs.writeFileSync(path.join(dir, name), text);
  const doc = () => fs.readFileSync(path.join(dir, 'run.md'), 'utf8');
  /** Put the given sections into run.md, in place of what those headings hold now. */
  const fill = (text) => {
    const given = splitSections(text).sections;
    const { sections: current } = splitSections(doc());
    const kept = current.map((section) => given.find(({ heading }) => heading === section.heading) ?? section);
    const added = given.filter(({ heading }) => !current.some((section) => section.heading === heading));
    write('run.md', joinSections({ preamble: '', sections: [...kept, ...added] }));
  };
  const state = () => JSON.parse(fs.readFileSync(path.join(dir, 'state.json'), 'utf8'));
  const report = () => fs.readFileSync(path.join(dir, 'report.html'), 'utf8');
  return { dir, write, doc, fill, state, report, init: init.json };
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
  run.fill('## 진단\nRoot cause: applyDiscount 가 percent 를 그대로 곱한다 because 100 으로 나누지 않는다\n');
  assert.equal(box.guppy(['next']).json.stage, 'solution');
  run.fill('## 고른 안\npercent / 100\n\n## 기각한 안\n호출부에서 나누기 — 호출부가 늘면 또 틀린다\n\n## 되돌릴 조건\n할인율을 비율로 저장하게 되면\n');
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
  run.fill('## 바꾼 것\n`applyDiscount` 에서 percent 를 100 으로 나눈다.\n');
  assert.equal(box.guppy(['next']).json.stage, 'verify');

  const noVerdict = box.guppy(['next']);
  assert.equal(noVerdict.code, 1);
  assert.equal(run.state().attempts.length, 0, 'a missing verdict is not a failed attempt');

  run.write('verify.md', '처음 재현을 다시 돌렸다.\n\nVERDICT: PASS\n');
  const verified = box.guppy(['next']);
  assert.equal(verified.json.stage, 'retro', JSON.stringify(verified.json));
  assert.equal(run.state().attempts[0].result, 'pass');

  run.fill('## 요약\n- 쿠폰 할인율을 100으로 나누지 않아 합계가 0원이 됐고 고쳤다\n\n## 맞은 가설과 틀린 가설\nH1 채택, H2 기각\n\n## 예상과 어긋난 점\n없음\n\n## 다음에 구조로 고칠 것\n할인율 타입에 단위를 붙인다\n\n## guppy-stack 개선 제안\n없음. 단계와 통과 조건이 이 일에 맞았다\n\n## 지식베이스\n기록할 트리거 없음\n');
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
  run.fill('## 바꾼 것\n수정');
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
  run.fill('## 바꾼 것\n수정');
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
    run.fill('## 바꾼 것\n틀린 수정');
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
  assert.match(blocked.json.problems.join(' '), /전제 재검토/);

  run.fill('## 전제 재검토\n전제: 계산이 cart.mjs 에서 틀린다 → 직접 호출해 보니 discount.mjs 였다.\n');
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

test('a human intervention is recorded with the flag before or after the text', () => {
  const box = sandbox('session-note');
  const run = startRun(box);
  assert.equal(box.guppy(['note', '--human', '방향을 바꿈']).code, 0);
  assert.equal(box.guppy(['note', '범위를 줄임', '--human']).code, 0);
  assert.equal(run.state().humanInterventions, 2);
  assert.deepEqual(run.state().log.slice(-2).map(({ text }) => text), ['사람 개입: 방향을 바꿈', '사람 개입: 범위를 줄임']);
});

test('the stop hook asks hc which children work, and blocks as before when hc fails or hangs', () => {
  const box = sandbox('session-children');
  const run = startRun(box);
  const child = (name, address) => ({ name, role: 'investigator', address, startedMs: 1 });
  run.write('state.json', JSON.stringify({ ...run.state(), children: [child('gs-x-inv1', 't8'), child('gs-x-inv2', 't9')] }));
  const bin = path.join(box.base, 'bin');
  const called = path.join(box.base, 'called');
  fs.mkdirSync(bin);
  box.env.PATH = `${bin}:${process.env.PATH}`;
  const fakeHc = (body) => fs.writeFileSync(path.join(bin, 'hc'), `#!/bin/sh\ntouch "${called}"\n${body}\n`, { mode: 0o755 });
  const terminals = [
    { address: 't8', name: 'gs-x-inv1', state: 'live', status: 'working' },
    { address: 't9', name: 'gs-x-inv2', state: 'live', status: 'idle' },
    { address: 't7', name: 'not-ours', state: 'live', status: 'working' },
  ];
  const stop = (extra = {}) => box.guppy(['stop-hook'], JSON.stringify({ session_id: 'session-children', ...extra }));

  fakeHc(`echo '${JSON.stringify({ terminals })}'`);
  assert.equal(stop({ stop_hook_active: true }).stdout, '');
  assert.equal(fs.existsSync(called), false, 'hc is asked only when the hook is about to block');
  const { reason } = stop().json;
  assert.match(reason, /hc wait gs-x-inv1/);
  assert.doesNotMatch(reason, /inv2|not-ours/);

  fakeHc('exit 1');
  assert.match(stop().json.reason, /계속 진행해서/);
  fakeHc('exec sleep 30');
  const started = Date.now();
  assert.match(stop().json.reason, /계속 진행해서/);
  assert.ok(Date.now() - started < 8_000, 'the hook answers well inside its 10 second limit');
});

test('the stop hook fails open on bad input', () => {
  const box = sandbox('session-bad');
  const result = box.guppy(['stop-hook'], 'not json');
  assert.equal(result.code, 0);
  assert.equal(result.stdout, '');
});

test('a run starts only inside Herdr, and a child is started only there', () => {
  const box = sandbox('session-herdr');
  startRun(box);
  delete box.env.HC_TERMINAL_ID;
  for (const args of [['init', '--goal', 'x'], ['spawn', 'investigator', '--task', 'H1 확인']]) {
    const result = box.guppy(args);
    assert.equal(result.code, 1);
    assert.match(result.stderr, /Herdr 가 있어야[\s\S]*HC_TERMINAL_ID/);
  }
  box.env.HC_TERMINAL_ID = 't-test';
  box.env.PATH = '/usr/bin:/bin';
  const node = process.execPath;
  const noHc = spawnSync(node, [CLI, 'init', '--goal', 'x'], { cwd: box.repo, env: box.env, encoding: 'utf8' });
  assert.equal(noHc.status, 1);
  assert.match(noHc.stderr, /herdr-core 를 설치/);
});

test('a run needs a config file that decides every setting, and setup writes one', () => {
  const box = sandbox('session-config');
  const file = path.join(box.env.GUPPY_HOME, 'config.json');
  fs.rmSync(file);
  const missing = box.guppy(['init', '--goal', 'x']);
  assert.equal(missing.code, 1);
  assert.match(missing.stderr, /설정 파일이 없습니다[\s\S]*guppy setup/);

  const setup = box.guppy(['setup']).json;
  assert.deepEqual([setup.config, setup.created, setup.problems, setup.herdr], [file, true, [], 'ok']);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), EXAMPLE_CONFIG);
  assert.equal(box.guppy(['init', '--goal', 'x']).code, 0, 'the example config is enough to start');

  fs.writeFileSync(file, JSON.stringify({ roles: { ...EXAMPLE_CONFIG.roles, fixer: { argv: [] } }, knowledgeBase: { path: '~/notes' } }));
  const again = box.guppy(['setup']).json;
  assert.equal(again.created, false, 'setup never overwrites a config');
  assert.deepEqual(again.problems.map((problem) => problem.match(/`([^`]+)`/)[1]), ['roles.fixer.argv', 'knowledgeBase.rules', 'screenCheck']);
  assert.match(box.guppy(['init', '--goal', 'x']).stderr, /screenCheck[\s\S]*null/);
});

test('without a knowledge base the retrospective has no section for it and the playbooks that write to one are gone', () => {
  const box = sandbox('session-no-knowledge');
  box.setConfig({ knowledgeBase: null });
  const run = startRun(box, ['--playbook', '조사']);
  assert.equal(run.init.knowledgeBase, null);
  assert.equal(splitSections(run.doc()).sections.some(({ heading }) => heading === '지식베이스'), false);
  assert.deepEqual(box.guppy(['playbooks']).json.map(({ key }) => key), ['fix', 'investigate', 'verify', 'improve', 'make', 'refactor']);
  for (const args of [['init', '--goal', 'x', '--playbook', 'flush'], ['switch', '--to', 'session', '--reason', 'x']]) {
    assert.match(box.guppy(args).stderr, /지식베이스가 있어야/);
  }
});

test('init tells the orchestrator where the knowledge base is and what looks at a screen', () => {
  const box = sandbox('session-settings');
  box.setConfig({ knowledgeBase: { path: box.repo, rules: 'RULES.md', styleDocs: 'dev' }, screenCheck: { tool: 'ego lite', skill: 'ego-browser' } });
  const { init } = startRun(box, ['--playbook', 'flush']);
  assert.equal(init.cwd, box.repo, 'a flush works in the knowledge base');
  assert.deepEqual(init.knowledgeBase, { path: box.repo, rules: path.join(box.repo, 'RULES.md'), styleDocs: path.join(box.repo, 'dev') });
  assert.deepEqual(init.screenCheck, { tool: 'ego lite', skill: 'ego-browser' });
});

test('a run from before the knowledge base was a setting keeps the section names it was written with', () => {
  const box = sandbox('session-legacy');
  const run = startRun(box, ['--playbook', '조사']);
  const { knowledge, ...legacy } = run.state();
  assert.equal(knowledge, true);
  run.write('state.json', JSON.stringify(legacy));
  box.guppy(['switch', '--to', 'make', '--reason', 'x']);
  assert.equal(splitSections(run.doc()).sections.at(-1).heading, 'BrainClone');
});

const sections = (headings) => headings.map((heading) => `## ${heading}\n내용\n`).join('\n');
const RETRO = sections(['요약', '맞은 판단과 틀린 판단', '예상과 어긋난 점', '다음에 구조로 고칠 것', 'guppy-stack 개선 제안', '지식베이스']);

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

  run.fill(sections(['요약', '결론', '근거', '확인하지 못한 것']));
  box.setDiscount(FIXED);
  const touched = box.guppy(['next']);
  assert.equal(touched.code, 1);
  assert.match(touched.json.problems.join(' '), /읽기만 하는 실행/);
  box.setDiscount(BUGGY);
  assert.equal(box.guppy(['next']).json.stage, 'retro');
  run.fill(sections(['맞은 가설과 틀린 가설', '예상과 어긋난 점', '다음에 구조로 고칠 것', 'guppy-stack 개선 제안', '지식베이스']));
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
  run.fill(sections(['고른 안', '기각한 안', '되돌릴 조건']));
  assert.equal(box.guppy(['next']).json.stage, 'build');
  box.setDiscount(FIXED);
  run.fill('## 바꾼 것\n할인율을 100으로 나눔');
  assert.equal(box.guppy(['next']).json.stage, 'verify');
  run.write('verify.md', 'VERDICT: PASS\n');
  assert.equal(box.guppy(['next']).json.stage, 'retro');
  run.fill(RETRO);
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
  run.fill(sections(['지금 구조의 문제', '고른 안', '기각한 안', '되돌릴 조건']));
  assert.equal(box.guppy(['next']).json.stage, 'change');
  box.setDiscount('return amount - amount * percent; // moved');
  run.fill('## 바꾼 것\n주석 추가');
  assert.equal(box.guppy(['next']).json.stage, 'verify');
  run.write('verify.md', 'VERDICT: PASS\n');
  assert.equal(box.guppy(['next']).json.stage, 'retro', 'no evidence file is needed when the pinned checks pass');
});

test('the flush playbook may commit, and two failed checks reopen the plan with a premise note', () => {
  const box = sandbox('session-flush');
  const run = startRun(box, ['--playbook', 'flush', '--cwd', box.repo]);
  assert.deepEqual(run.state().brief.scope, ['**']);
  run.fill(sections(['읽은 report', '새로 넣을 것', '정리할 것', '기록하지 않는 것']));
  assert.equal(box.guppy(['next']).json.stage, 'plan');
  run.fill(sections(['쓸 곳', '정리 방법', '상한과 순서']));
  assert.equal(box.guppy(['next']).json.stage, 'write');
  assert.match(box.guppy(['next']).json.problems.join(' '), /바뀐 파일이 없습니다/);

  fs.writeFileSync(path.join(box.repo, 'note.md'), '새 기록\n');
  box.git(['add', '-A']);
  box.git(['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'docs: note']);
  run.fill('## 바꾼 것\nnote.md 추가');
  assert.equal(box.guppy(['next']).json.stage, 'verify', 'a commit made by the run counts as its change');

  run.write('verify.md', 'VERDICT: FAIL\n');
  assert.equal(box.guppy(['next']).json.stage, 'write');
  box.guppy(['next']);
  run.write('verify.md', 'VERDICT: FAIL\n');
  assert.equal(box.guppy(['next']).json.stage, 'plan', 'two failures in a row go back to the plan');
  assert.match(box.guppy(['next']).json.problems.join(' '), /전제 재검토/);
  run.fill('## 전제 재검토\n전제: 규칙을 잘못 읽었다\n');
  assert.equal(box.guppy(['next']).json.stage, 'write');
});

test('the session retrospective writes its report and then runs the flush stages', () => {
  const box = sandbox('session-session');
  const run = startRun(box, ['--playbook', '세션 회고', '--cwd', box.repo]);
  assert.deepEqual(run.init.stages, ['세션 훑기', '세션 report', 'report 읽기', '기록 계획', '기록', '규칙 대조', '회고']);
  run.fill(sections(['한 일', '사용자가 바로잡은 것', '막히거나 되돌아간 곳']));
  assert.equal(box.guppy(['next']).json.stage, 'session-report');
  assert.match(box.guppy(['next']).json.problems.join(' '), /세션이 남긴 guppy-stack 개선 제안/);
  run.fill(sections(['세션이 남긴 guppy-stack 개선 제안', '지식베이스에 넣을 것']));
  assert.equal(box.guppy(['next']).json.stage, 'collect');
  assert.match(run.report(), /지식베이스에 넣을 것/);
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
  assert.equal(box.guppy(['playbooks']).json.length, 8);
});

test('the verification playbook closes on a FAIL verdict and records failing checks without blocking', () => {
  const box = sandbox('session-verify');
  const run = startRun(box, ['--playbook', '검증']);
  assert.equal(run.init.playbook, 'verify');
  box.guppy(['brief', '--symptom', '10% 쿠폰이 10%만 깎는다는 주장', '--done', '100원에 10% 쿠폰이면 90원']);
  box.guppy(['check', 'add', '--name', 'unit', '--kind', 'static', '--cmd', 'npm test']);
  assert.equal(box.guppy(['next']).json.stage, 'hypotheses', 'a failing check is a finding, not a blocker');
  box.guppy(['hyp', 'add', '--claim', '10% 쿠폰은 10%만 깎는다', '--predict', 'applyDiscount(100,10) 이 90', '--check', '직접 호출']);
  assert.equal(box.guppy(['next']).json.stage, 'investigate');
  box.guppy(['hyp', 'set', 'H1', '--status', 'rejected', '--evidence', '`applyDiscount(100,10)` → `-900`']);
  assert.equal(box.guppy(['next']).json.stage, 'report');
  run.fill(sections(['요약', '판정', '근거', '확인하지 못한 것']));
  assert.match(box.guppy(['next']).json.problems.join(' '), /VERDICT/);
  run.fill('## 근거\nVERDICT: FAIL\n');
  assert.match(box.guppy(['next']).json.problems.join(' '), /VERDICT/, 'the verdict has to be in its own section');
  run.fill('## 판정\nVERDICT: FAIL\n');
  assert.equal(box.guppy(['next']).json.stage, 'retro');
  assert.match(run.report(), /검증하기/);
});

test('every run is written to the wiki as a page, an index line, and gathered proposals', () => {
  const box = sandbox('session-wiki');
  const first = startRun(box, ['--playbook', '조사']);
  const home = path.dirname(path.dirname(first.dir));
  const wiki = (name) => fs.readFileSync(path.join(home, 'wiki', name), 'utf8');
  box.guppy(['brief', '--symptom', '할인이 어떻게 계산되는가', '--done', '계산식을 인용한다']);
  box.guppy(['next']);
  box.guppy(['hyp', 'add', '--claim', 'percent 를 그대로 곱한다', '--predict', '나누는 코드가 없다', '--check', '읽기 | 호출']);
  box.guppy(['next']);
  box.guppy(['hyp', 'set', 'H1', '--status', 'adopted', '--evidence', 'src/discount.mjs:2']);
  box.guppy(['next']);
  first.fill('## 요약\n- src/discount.mjs:2 가 percent 를 그대로 곱한다\n- 나누는 코드는 없다\n\n## 결론\n그대로 곱한다\n\n## 근거\nsrc/discount.mjs:2\n\n## 확인하지 못한 것\n없음\n');
  box.guppy(['next']);
  first.fill('## 맞은 가설과 틀린 가설\nH1\n\n## 예상과 어긋난 점\n없음\n\n## 다음에 구조로 고칠 것\n없음\n\n## guppy-stack 개선 제안\n- 조사에서 범위를 묻지 않게 한다\n\n## 지식베이스\n없음\n');
  assert.equal(box.guppy(['next']).json.status, 'completed');

  const page = wiki(`runs/${first.state().id}.md`);
  assert.match(page, /^---\nid: /);
  assert.match(page, /playbook: investigate/);
  assert.match(page, /status: completed/);
  assert.ok(page.includes(first.doc().trim()), 'the document is in the page as written');
  assert.match(page, /\nsummary: "src\/discount\.mjs:2 가 percent 를 그대로 곱한다"\n/);
  assert.match(page, /\nkeywords: \["discount\.mjs",/);
  assert.match(page, /## 가설\n[\s\S]*## 원본\n/);
  assert.match(page, /읽기 \\\| 호출/, 'a pipe inside a table cell is escaped');
  assert.match(wiki('index.md'), new RegExp(`runs/${first.state().id}\\.md\\) \\| src/discount\\.mjs:2 가 percent 를 그대로 곱한다 \\|`));
  assert.match(wiki('proposals.md'), /조사에서 범위를 묻지 않게 한다/);

  const second = box.guppy(['init', '--goal', '같은 폴더의 다음 일', '--playbook', 'make']);
  assert.equal(second.json.related.length, 1, 'a new run is told about earlier runs in the same folder');
  assert.equal(second.json.related[0].page, path.join(home, 'wiki', 'runs', `${first.state().id}.md`));
  assert.equal(box.guppy(['wiki']).json.pages, 2);
});

test('the improvement playbook reads what earlier runs left and its decisions are kept for the next one', () => {
  const box = sandbox('session-improve');
  const earlier = startRun(box, ['--playbook', '조사']);
  const home = path.dirname(path.dirname(earlier.dir));
  box.guppy(['brief', '--symptom', '할인이 어떻게 계산되는가', '--done', '인용']);
  box.guppy(['next']);
  box.guppy(['hyp', 'add', '--claim', 'a', '--predict', 'b', '--check', 'c']);
  box.guppy(['next']);
  box.guppy(['hyp', 'set', 'H1', '--status', 'adopted', '--evidence', 'src/discount.mjs:2']);
  box.guppy(['next']);
  earlier.fill(sections(['요약', '결론', '근거', '확인하지 못한 것']));
  box.guppy(['next']);
  earlier.fill('## 맞은 가설과 틀린 가설\nH1\n\n## 예상과 어긋난 점\n없음\n\n## 다음에 구조로 고칠 것\n- 할인율 타입을 Percent 로 만든다\n\n## guppy-stack 개선 제안\n- 조사 단계 문구를 줄인다\n\n## 지식베이스\n없음\n');
  assert.equal(box.guppy(['next']).json.status, 'completed');

  const run = startRun(box, ['--playbook', '개선']);
  assert.equal(run.init.target, 'project');
  const material = () => fs.readFileSync(run.init.material, 'utf8');
  assert.match(material(), /할인율 타입을 Percent 로 만든다/);
  assert.doesNotMatch(material(), /조사 단계 문구를 줄인다/, 'proposals about the stack belong to the stack page, not the project page');

  run.fill(sections(['읽은 실행', '후보']));
  assert.equal(box.guppy(['next']).json.stage, 'hypotheses');
  box.guppy(['hyp', 'add', '--claim', '할인율이 아직 number 다', '--predict', 'Percent 타입이 없다', '--check', 'src 검색']);
  assert.equal(box.guppy(['next']).json.stage, 'investigate');
  box.guppy(['hyp', 'set', 'H1', '--status', 'adopted', '--evidence', 'src/discount.mjs:1']);
  assert.equal(box.guppy(['next']).json.stage, 'report');
  run.fill('## 요약\nPercent 타입부터\n\n## 제안\n1. Percent 타입 도입 (refactor)\n\n## 버린 후보\n없음\n\n## 이미 해결된 것\n없음\n');
  assert.equal(box.guppy(['next']).json.stage, 'retro');
  assert.match(material(), /지난 개선제안의 판단[\s\S]*Percent 타입 도입/);

  const stack = box.guppy(['init', '--goal', 'guppy-stack 개선', '--playbook', 'improve', '--target', 'stack']);
  assert.equal(stack.json.material, path.join(home, 'wiki', 'proposals.md'));
  assert.match(fs.readFileSync(stack.json.material, 'utf8'), /조사 단계 문구를 줄인다/);
});

test('init reports whether Claude Code trusts the folder and starts either way', () => {
  const box = sandbox('session-trust');
  const config = path.join(box.base, '.claude.json');
  const init = () => startRun(box).init;
  assert.equal(init().trusted, null);
  fs.writeFileSync(config, JSON.stringify({ secret: 'do-not-print', projects: {} }));
  assert.equal(init().trusted, false);
  fs.writeFileSync(config, '{"secret":"do-not-print", broken');
  const broken = box.guppy(['init', '--goal', 'x']);
  assert.equal(broken.json.trusted, null);
  assert.doesNotMatch(broken.stdout + broken.stderr, /do-not-print/);
});

test('init lays out run.md with the headings of the playbook, the summary first', () => {
  const box = sandbox('session-skeleton');
  const run = startRun(box, ['--playbook', '조사']);
  assert.equal(run.init.doc, path.join(run.dir, 'run.md'));
  const headings = () => splitSections(run.doc()).sections.map(({ heading }) => heading);
  assert.deepEqual(headings(), ['요약', '결론', '근거', '확인하지 못한 것', '맞은 가설과 틀린 가설', '예상과 어긋난 점', '다음에 구조로 고칠 것', 'guppy-stack 개선 제안', '지식베이스']);

  run.fill('## 요약\n이미 쓴 것\n');
  box.guppy(['switch', '--to', 'make', '--reason', '만드는 일이다']);
  assert.deepEqual(headings().slice(0, 5), ['요약', '고른 안', '기각한 안', '되돌릴 조건', '바꾼 것']);
  assert.match(run.doc(), /이미 쓴 것/, 'switching does not throw away what was written');
});

test('an answering stage does not close on a missing or overlong summary', () => {
  const box = sandbox('session-summary');
  const run = startRun(box, ['--playbook', '조사']);
  box.guppy(['brief', '--symptom', '질문', '--done', '답']);
  box.guppy(['next']);
  box.guppy(['hyp', 'add', '--claim', 'a', '--predict', 'b', '--check', 'c']);
  box.guppy(['next']);
  box.guppy(['hyp', 'set', 'H1', '--status', 'adopted', '--evidence', 'd']);
  assert.match(box.guppy(['next']).json.next, /run\.md 의 `## 요약`, `## 결론`/);
  run.fill(sections(['결론', '근거', '확인하지 못한 것']));
  assert.match(box.guppy(['next']).json.problems.join(' '), /## 요약/);
  run.fill(`## 요약\n${'- 줄\n'.repeat(6)}`);
  assert.match(box.guppy(['next']).json.problems.join(' '), /6줄/);
  run.fill(`## 요약\n${'- 줄\n'.repeat(5)}`);
  assert.equal(box.guppy(['next']).json.stage, 'retro');
});

test('a premise review written before the second failure does not count again', () => {
  const box = sandbox('session-premise');
  const run = startRun(box, ['--playbook', 'flush', '--cwd', box.repo]);
  run.fill(sections(['읽은 report', '새로 넣을 것', '정리할 것', '기록하지 않는 것', '쓸 곳', '정리 방법', '상한과 순서', '바꾼 것', '전제 재검토']));
  box.guppy(['next']);
  box.guppy(['next']);
  fs.writeFileSync(path.join(box.repo, 'note.md'), '새 기록\n');
  for (const back of ['write', 'plan']) {
    assert.equal(box.guppy(['next']).json.stage, 'verify');
    run.write('verify.md', 'VERDICT: FAIL\n');
    assert.equal(box.guppy(['next']).json.stage, back);
  }
  run.fill('## 쓸 곳\n다른 절만 고침\n');
  assert.match(box.guppy(['next']).json.problems.join(' '), /전제 재검토/);
  run.fill('## 전제 재검토\n이번에 다시 본 것\n');
  assert.equal(box.guppy(['next']).json.stage, 'write');
});

test('a run from before run.md still gets a report, a wiki page, and its lessons gathered', () => {
  const box = sandbox('session-legacy');
  const run = startRun(box);
  const wiki = path.join(path.dirname(path.dirname(run.dir)), 'wiki');
  fs.rmSync(path.join(run.dir, 'run.md'));
  run.write('diagnosis.md', '# 진단\n\nRoot cause: 나눗셈이 없다 because 퍼센트가 정수다\n\n## 본 것\n출력 그대로\n');
  run.write('solution.md', '# 설계\n\n## 고른 안\n\n### 위치\n100으로 나눈다\n');
  run.write('fix.md', 'discount.mjs 를 고쳤다\n');
  run.write('retro.md', '## 다음에 구조로 고칠 것\n- Percent 타입\n\n## guppy-stack 개선 제안\n- 단계 문구를 줄인다\n');

  assert.equal(box.guppy(['wiki']).code, 0);
  const page = fs.readFileSync(path.join(wiki, 'runs', `${run.state().id}.md`), 'utf8');
  assert.match(page, /## 진단\n\nRoot cause: 나눗셈이 없다[\s\S]*### 본 것\n\n출력 그대로[\s\S]*## 고른 안\n\n### 위치[\s\S]*## 바꾼 것\n\ndiscount\.mjs/);
  assert.match(fs.readFileSync(path.join(wiki, 'proposals.md'), 'utf8'), /단계 문구를 줄인다/);
  const target = fs.readdirSync(path.join(wiki, 'targets'))[0];
  assert.match(fs.readFileSync(path.join(wiki, 'targets', target), 'utf8'), /Percent 타입/);

  assert.equal(box.guppy(['render']).code, 0);
  assert.match(run.report(), /<summary>진단<\/summary>[\s\S]*나눗셈이 없다/);
  assert.equal(fs.existsSync(path.join(run.dir, 'run.md')), false, 'reading an old run does not create the file');

  box.guppy(['halt', '--reason', '예전 실행']);
  const [listed] = box.guppy(['reports']).json;
  assert.equal(listed.page, path.join(wiki, 'runs', `${run.state().id}.md`));
  assert.equal(listed.retro, false);
});

test('a proposal from a session report is gathered next to those from retrospectives', () => {
  const box = sandbox('session-proposals');
  const run = startRun(box, ['--playbook', 'session', '--cwd', box.repo]);
  run.fill('## 세션이 남긴 guppy-stack 개선 제안\n- 세션에서 나온 제안\n\n## guppy-stack 개선 제안\n- 회고에서 나온 제안\n');
  box.guppy(['wiki']);
  const text = fs.readFileSync(path.join(path.dirname(path.dirname(run.dir)), 'wiki', 'proposals.md'), 'utf8');
  assert.match(text, /세션에서 나온 제안/);
  assert.match(text, /회고에서 나온 제안/);
});

/** A making run whose build stage is closed and whose verifier has not spoken yet. */
function throughBuild(box, { scope = 'src/**', args = [], check = 'grep -q "/ 100;" src/discount.mjs' } = {}) {
  const run = startRun(box, ['--playbook', 'make', ...args]);
  box.guppy(['brief', '--symptom', '할인 계산을 고친다', '--scope', scope, '--done', '10% 쿠폰이 10%만 깎는다']);
  box.guppy(['check', 'add', '--name', 'fixed', '--kind', 'repro', '--cmd', check]);
  assert.equal(box.guppy(['next']).json.stage, 'design');
  run.fill(sections(['고른 안', '기각한 안', '되돌릴 조건', '바꾼 것']));
  assert.equal(box.guppy(['next']).json.stage, 'build');
  box.setDiscount(FIXED);
  assert.equal(box.guppy(['next']).json.stage, 'verify');
  return run;
}
const commitAll = (box) => {
  box.git(['add', '-A']);
  box.git(['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'human']);
};
const srcFile = (box, name) => path.join(box.repo, 'src', name);

test('a verdict does not count when a file in the scope changed after the build closed', () => {
  const box = sandbox('session-stale-verify');
  const run = throughBuild(box);
  run.write('verify.md', 'VERDICT: PASS\n');

  box.setDiscount(`${FIXED} // later`);
  fs.writeFileSync(srcFile(box, 'late.mjs'), 'export {};\n');
  const stale = box.guppy(['next']);
  assert.equal(stale.code, 1);
  assert.equal(stale.json.stage, 'verify');
  assert.match(stale.json.problems.join(' '), /src\/discount\.mjs, src\/late\.mjs.*back --to build/);
  assert.equal(run.state().attempts.length, 0, 'a stale verdict is not a failed attempt');

  fs.rmSync(srcFile(box, 'late.mjs'));
  box.guppy(['back', '--to', 'build', '--reason', '검증 중 고침']);
  assert.equal(box.guppy(['next']).json.stage, 'verify');
  run.write('verify.md', 'VERDICT: PASS\n');
  assert.equal(box.guppy(['next']).json.stage, 'retro', 'closing the build again makes the new content the one to verify');
});

test('files that were already changed before the run are not taken for later changes', () => {
  const box = sandbox('session-predirty');
  fs.writeFileSync(srcFile(box, 'mine.mjs'), 'export {};\n');
  const run = throughBuild(box);
  run.write('verify.md', 'VERDICT: PASS\n');
  assert.equal(box.guppy(['next']).json.stage, 'retro');
});

test('the retrospective does not close on code nobody verified, but a commit of the verified code is fine', () => {
  const box = sandbox('session-stale-retro');
  fs.writeFileSync(srcFile(box, '메모.mjs'), 'export {};\n');
  const run = throughBuild(box, { scope: '**' });
  run.write('verify.md', 'VERDICT: PASS\n');
  assert.equal(box.guppy(['next']).json.stage, 'retro');
  run.fill(RETRO);

  const cart = fs.readFileSync(srcFile(box, 'cart.mjs'), 'utf8');
  fs.writeFileSync(srcFile(box, 'cart.mjs'), `${cart}// later\n`);
  const edited = box.guppy(['next']);
  assert.equal(edited.code, 1);
  assert.match(edited.json.problems.join(' '), /src\/cart\.mjs.*back --to build/);
  commitAll(box);
  assert.match(box.guppy(['next']).json.problems.join(' '), /src\/cart\.mjs/, 'committing the later change does not hide it');

  fs.writeFileSync(srcFile(box, 'cart.mjs'), cart);
  commitAll(box);
  const done = box.guppy(['next']);
  assert.equal(done.json.status, 'completed', JSON.stringify(done.json));
});

test('a commit of unverified code has to be verified, and the build can close again without new edits', () => {
  const box = sandbox('session-accept-head');
  const run = throughBuild(box);
  run.write('verify.md', 'VERDICT: PASS\n');
  fs.appendFileSync(srcFile(box, 'cart.mjs'), '// later\n');
  commitAll(box);
  box.guppy(['accept-head']);
  assert.match(box.guppy(['next']).json.problems.join(' '), /src\/cart\.mjs/, 'accepting the commit does not verify it');

  box.guppy(['back', '--to', 'build', '--reason', '사람이 고쳐 커밋함']);
  const closed = box.guppy(['next']);
  assert.equal(closed.json.stage, 'verify', JSON.stringify(closed.json));
  run.write('verify.md', 'VERDICT: PASS\n');
  assert.equal(box.guppy(['next']).json.stage, 'retro');
});

test('a commit accepted before the build ever closed does not stand in for a change', () => {
  const box = sandbox('session-accept-early');
  const run = startRun(box, ['--playbook', 'make']);
  box.guppy(['brief', '--symptom', '할인 계산을 고친다', '--scope', 'src/**', '--done', '10% 쿠폰이 10%만 깎는다']);
  assert.equal(box.guppy(['next']).json.stage, 'design');
  fs.appendFileSync(srcFile(box, 'cart.mjs'), '// unrelated\n');
  commitAll(box);
  box.guppy(['accept-head']);
  run.fill(sections(['고른 안', '기각한 안', '되돌릴 조건', '바꾼 것']));
  assert.equal(box.guppy(['next']).json.stage, 'build');
  const empty = box.guppy(['next']);
  assert.equal(empty.json.stage, 'build');
  assert.match(empty.json.problems.join(' '), /바뀐 파일이 없습니다/);
});

test('moving a file out of the scope is a later change even when it is committed', () => {
  const box = sandbox('session-moved');
  const run = throughBuild(box);
  const move = (from, to) => {
    box.git(['mv', from, to]);
    commitAll(box);
  };
  run.write('verify.md', 'VERDICT: PASS\n');
  move('src/cart.mjs', 'moved.mjs');
  box.guppy(['accept-head']);
  const atVerify = box.guppy(['next']);
  assert.equal(atVerify.json.stage, 'verify');
  assert.match(atVerify.json.problems.join(' '), /구현을 닫은 뒤.*src\/cart\.mjs/);

  move('moved.mjs', 'src/cart.mjs');
  box.guppy(['accept-head']);
  assert.equal(box.guppy(['next']).json.stage, 'retro');
  run.fill(RETRO);
  move('src/cart.mjs', 'moved.mjs');
  const atRetro = box.guppy(['next']);
  assert.equal(atRetro.json.status, 'running');
  assert.match(atRetro.json.problems.join(' '), /구현을 닫은 뒤.*src\/cart\.mjs/);
});

test('a file added by the first commit of a repository is a later change', () => {
  const box = sandbox('session-unborn');
  fs.rmSync(path.join(box.repo, '.git'), { recursive: true });
  box.git(['init', '-q']);
  const run = throughBuild(box, { scope: '**' });
  assert.equal(run.state().builtHead, null);
  run.write('verify.md', 'VERDICT: PASS\n');
  fs.writeFileSync(srcFile(box, 'late.mjs'), 'export {};\n');
  commitAll(box);
  box.guppy(['accept-head']);
  const late = box.guppy(['next']);
  assert.equal(late.json.stage, 'verify');
  assert.match(late.json.problems.join(' '), /구현을 닫은 뒤 파일이 바뀌었습니다: src\/late\.mjs\./, 'only the new file, not the committed ones that stayed the same');

  fs.rmSync(srcFile(box, 'late.mjs'));
  commitAll(box);
  box.guppy(['accept-head']);
  assert.equal(box.guppy(['next']).json.stage, 'retro');
});

test('a check that rewrites a file in the scope does not hold up the retrospective', () => {
  const box = sandbox('session-check-writes');
  const run = throughBuild(box, { check: 'echo run >> src/out.log; grep -q "/ 100;" src/discount.mjs' });
  run.write('verify.md', 'VERDICT: PASS\n');
  assert.equal(box.guppy(['next']).json.stage, 'retro');
  run.fill(RETRO);
  fs.appendFileSync(srcFile(box, 'out.log'), 'by hand\n');
  assert.match(box.guppy(['next']).json.problems.join(' '), /src\/out\.log.*\.gitignore/, 'later changes still count, and the way out is named');
  fs.writeFileSync(srcFile(box, 'out.log'), 'run\nrun\n');
  assert.equal(box.guppy(['next']).json.status, 'completed');
});

test('later changes are seen when the run works in a folder below the repository root', () => {
  const box = sandbox('session-subfolder');
  const run = throughBuild(box, { args: ['--cwd', path.join(box.repo, 'src')], check: 'grep -q "/ 100;" discount.mjs' });
  run.write('verify.md', 'VERDICT: PASS\n');
  box.setDiscount(`${FIXED} // later`);
  assert.match(box.guppy(['next']).json.problems.join(' '), /구현을 닫은 뒤.*src\/discount\.mjs/);
});

test('going back sets the verdict aside so that it cannot pass twice, and never deletes one', () => {
  const box = sandbox('session-back');
  const run = throughBuild(box);
  const verdicts = () => fs.readdirSync(run.dir).filter((name) => name.startsWith('verify')).sort();

  run.write('verify.md', 'VERDICT: PASS\n');
  assert.equal(box.guppy(['next']).json.stage, 'retro');
  box.guppy(['back', '--to', 'verify', '--reason', '다시 확인']);
  assert.deepEqual(verdicts(), ['verify.attempt-1.md'], 'the verdict of attempt 1 keeps its number');
  assert.equal(box.guppy(['next']).code, 1);
  assert.equal(run.state().stage, 'verify');

  for (const note of ['첫째', '둘째']) {
    run.write('verify.md', `${note}\n\nVERDICT: PASS\n`);
    box.guppy(['back', '--to', 'build', '--reason', '판정 전에 고침']);
    assert.equal(box.guppy(['next']).json.stage, 'verify');
  }
  assert.equal(verdicts().length, 3, 'verdicts that were never judged are kept under names of their own');
  assert.equal(verdicts().includes('verify.md'), false);
  assert.equal(verdicts().includes('verify.attempt-2.md'), false);
});

test('a BLOCKED verdict is neither a pass nor a failed attempt', () => {
  const box = sandbox('session-blocked');
  const run = throughBuild(box);
  run.write('verify.md', '로그인이 풀렸다.\n\nVERDICT: BLOCKED\n');
  const blocked = box.guppy(['next']);
  assert.equal(blocked.code, 1);
  assert.equal(blocked.json.stage, 'verify');
  assert.match(blocked.json.problems.join(' '), /BLOCKED.*verify\.unjudged-1\.md.*pause/);
  assert.equal(run.state().attempts.length, 0);
  assert.equal(fs.existsSync(path.join(run.dir, 'verify.md')), false, 'the next verifier is waited for by this file');
  assert.match(fs.readFileSync(path.join(run.dir, 'verify.unjudged-1.md'), 'utf8'), /로그인이 풀렸다/);
  run.write('verify.md', '아직 막혀 있다.\n\nVERDICT: BLOCKED\n');
  assert.match(box.guppy(['next']).json.problems.join(' '), /verify\.unjudged-2\.md/);
  run.write('verify.md', 'VERDICT: PASS\n');
  assert.equal(box.guppy(['next']).json.stage, 'retro');
});

test('reopening the design is not held up by what the last build left', () => {
  const box = sandbox('session-redesign');
  throughBuild(box);
  box.guppy(['back', '--to', 'design', '--reason', '설계가 틀림']);
  box.setDiscount(`${FIXED} // redesign`);
  assert.equal(box.guppy(['next']).json.stage, 'build');
});

test('runs without a snapshot of the build are not compared', () => {
  const finish = (box, run) => {
    run.write('verify.md', 'VERDICT: PASS\n');
    assert.equal(box.guppy(['next']).json.stage, 'retro');
    run.fill(RETRO);
    assert.equal(box.guppy(['next']).json.status, 'completed');
  };

  const old = sandbox('session-old');
  const oldRun = throughBuild(old);
  const { built, ...before } = oldRun.state();
  assert.deepEqual(Object.keys(built), ['src/discount.mjs']);
  oldRun.write('state.json', JSON.stringify(before));
  old.setDiscount(`${FIXED} // later`);
  finish(old, oldRun);

  const plain = sandbox('session-nogit');
  fs.rmSync(path.join(plain.repo, '.git'), { recursive: true });
  const plainRun = throughBuild(plain);
  plain.setDiscount(`${FIXED} // later`);
  finish(plain, plainRun);
});

test('a flush is not held up by another session writing to the same folder', () => {
  const box = sandbox('session-flush-shared');
  const run = startRun(box, ['--playbook', 'flush', '--cwd', box.repo]);
  run.fill(PLAYBOOKS.flush.stages.map(({ gate }) => sections(gate.headings ?? [])).join('\n') + sections(['요약']));
  box.guppy(['next']);
  box.guppy(['next']);
  fs.writeFileSync(path.join(box.repo, 'note.md'), '새 기록\n');
  assert.equal(box.guppy(['next']).json.stage, 'verify');
  fs.writeFileSync(path.join(box.repo, 'other.md'), '다른 세션\n');
  run.write('verify.md', 'VERDICT: PASS\n');
  assert.equal(box.guppy(['next']).json.stage, 'retro');
  fs.writeFileSync(path.join(box.repo, 'note.md'), '다른 세션이 고침\n');
  assert.equal(box.guppy(['next']).json.status, 'completed');
});

for (const playbook of Object.values(PLAYBOOKS)) {
  test(`the ${playbook.key} playbook closes every stage with run.md as its only document`, () => {
    const box = sandbox(`session-all-${playbook.key}`);
    const run = startRun(box, ['--playbook', playbook.key, '--cwd', box.repo]);
    const pinned = playbook.key === 'refactor' ? ['static', 'npm run lint'] : ['repro', 'npm test'];
    const work = {
      brief: () => {
        box.guppy(['brief', '--symptom', '할 일', '--repro', 'npm test', '--scope', 'src/**', '--done', '기준']);
        box.guppy(['check', 'add', '--name', 'check', '--kind', pinned[0], '--cmd', pinned[1]]);
      },
      hypotheses: () => box.guppy(['hyp', 'add', '--claim', 'a', '--predict', 'b', '--check', 'c']),
      judged: () => box.guppy(['hyp', 'set', 'H1', '--status', 'adopted', '--evidence', 'd']),
      changes: () => box.setDiscount(FIXED),
      verify: () => run.write('verify.md', 'VERDICT: PASS\n'),
    };
    const special = { 진단: 'Root cause: A because B', 판정: 'VERDICT: PASS' };
    for (const { key, gate } of playbook.stages) {
      assert.equal(run.state().stage, key);
      work[gate.type]?.();
      const headings = [...(gate.summary ? ['요약'] : []), ...(gate.headings ?? [])];
      run.fill(headings.map((heading) => `## ${heading}\n${special[heading] ?? '내용'}\n`).join('\n'));
      const result = box.guppy(['next']);
      assert.equal(result.code, 0, `${key}: ${result.stdout}${result.stderr}`);
    }
    assert.equal(run.state().status, 'completed');
    assert.deepEqual(splitSections(run.doc()).sections.map(({ heading }) => heading), headingsOf(playbook));
    const documents = fs.readdirSync(run.dir).filter((name) => name.endsWith('.md') && name !== 'verify.md');
    assert.deepEqual(documents, ['run.md']);
  });
}

for (const sessionEnv of ['CODEX_SESSION_ID', 'CODEX_THREAD_ID']) {
  test(`a Codex session (${sessionEnv}) finds its own run and its Stop hook blocks once`, () => {
    const box = sandbox('codex-1', sessionEnv);
    const run = startRun(box);
    const status = box.guppy(['status']);
    assert.equal(status.code, 0, status.stderr);
    assert.equal(run.state().sessionId, 'codex-1');

    const stop = (input) => box.guppy(['stop-hook'], JSON.stringify(input)).stdout;
    assert.equal(JSON.parse(stop({ session_id: 'codex-1', stop_hook_active: false })).decision, 'block');
    assert.equal(stop({ session_id: 'codex-1', stop_hook_active: true }), '');
    assert.equal(stop({ session_id: 'other', stop_hook_active: false }), '');
  });
}
