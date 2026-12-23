#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { asList, now, parseArgs, readJSON, readText, writeFileAtomic, writeJSON } from './lib/util.mjs';
import { createRun, freshStages, guppyHome, loadRun, resolveRunDir, rewindTo, saveRun, withLog, hostSessionId } from './lib/state.mjs';
import { DEFAULT_PLAYBOOK, PLAYBOOKS, findPlaybook, playbookFor, playbookOf, stageKeys, stageLabel } from './lib/playbooks.mjs';
import { headSha, takeBaseline } from './lib/scope.mjs';
import { advance, runChecks, setVerdictAside } from './lib/advance.mjs';
import { reportPath, writeReport } from './lib/report.mjs';
import { blockedReason, herdrProblem, isLive, killTerminal, listTerminals, spawnTerminal } from './lib/hc.mjs';
import { ROLES, configPath, configProblems, knowledgeBaseOf, loadConfig, readConfig, screenCheckLine } from './lib/config.mjs';
import { sectionBody } from './lib/gates.mjs';
import { readRunDoc, runDocPath, skeleton } from './lib/rundoc.mjs';
import { stopHook } from './lib/stop-hook.mjs';
import { folderTrust } from './lib/trust.mjs';
import { materialPath, rebuildWiki, relatedRuns, wikiDir, wikiPagePath } from './lib/wiki.mjs';

const SKILL_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HYPOTHESIS_STATUSES = ['open', 'adopted', 'rejected', 'inconclusive'];

const fail = (message) => {
  throw new Error(message);
};
const need = (flags, key) => (typeof flags[key] === 'string' && flags[key].trim() ? flags[key].trim() : fail(`--${key} 가 필요합니다.`));
const splitList = (value) => asList(value).flatMap((item) => String(item).split(',')).map((item) => item.trim()).filter(Boolean);

/** Load the run, apply one change, save, and rebuild the report. */
function mutate(flags, change) {
  const dir = resolveRunDir(flags.run);
  const result = change(loadRun(dir), dir);
  const state = saveRun(dir, result.state ?? result);
  writeReport(dir, state);
  return { dir, state, extra: result.extra };
}

function openInBrowser(file) {
  const opener = process.platform === 'darwin' ? 'open' : 'xdg-open';
  spawn(opener, [file], { detached: true, stdio: 'ignore' }).on('error', () => {}).unref();
}

/** The playbooks this user can run. Those that write to the knowledge base need one. */
const usablePlaybooks = (knowledgeBase) => Object.values(PLAYBOOKS).filter((playbook) => knowledgeBase || !playbook.needsKnowledge);

function pickPlaybook(name, knowledgeBase) {
  const playbook = findPlaybook(name) ?? fail(`playbook 은 ${usablePlaybooks(knowledgeBase).map(({ key }) => key).join(' | ')} 입니다.`);
  if (playbook.needsKnowledge && !knowledgeBase) fail(`${playbook.label} 은(는) 지식베이스가 있어야 합니다. ${configPath()} 의 \`knowledgeBase\` 가 \`null\` 입니다.`);
  return playbook;
}

/** Stop before a run exists when its sub-agents could not be started. */
const requireHerdr = () => {
  const problem = herdrProblem();
  if (problem) fail(`guppy-stack 은 Herdr 가 있어야 씁니다. ${problem}`);
};
const describeStages = (state) => playbookOf(state).stages.map((stage) => stage.label);

const flushMarker = () => path.join(guppyHome(), 'flushed.json');

/** Finished runs a flush has not read yet (or every finished run with --all). */
function unflushedRuns(all) {
  const since = all ? 0 : (readJSON(flushMarker(), {}).lastFlushMs ?? 0);
  const root = path.join(guppyHome(), 'runs');
  if (!fs.existsSync(root)) return [];
  return fs
    .readdirSync(root)
    .sort()
    .map((id) => ({ dir: path.join(root, id), state: readJSON(path.join(root, id, 'state.json')) }))
    .filter(({ state }) => state && state.createdMs > since && (state.status === 'completed' || state.status === 'halted'))
    .map(({ dir, state }) => ({ run: state.id, playbook: playbookOf(state).key, status: state.status, goal: state.goal, cwd: state.cwd, dir, page: wikiPagePath(state.id), retro: Boolean(sectionBody(readRunDoc(dir, state), '예상과 어긋난 점')) }));
}

const commands = {
  reports: ({ flags }) => unflushedRuns(Boolean(flags.all)),

  /** Write the config file from the example when there is none, and say what still keeps a run from starting. */
  setup() {
    const file = configPath();
    const created = readConfig() === null;
    if (created) writeFileAtomic(file, readText(path.join(SKILL_DIR, 'config.example.json')));
    const problems = configProblems(readConfig());
    const next = created ? '예시 값으로 만들었습니다. `roles`, `knowledgeBase`, `screenCheck` 를 자기 환경에 맞게 고치세요.' : problems.length ? '위 항목을 고치세요.' : '고칠 것이 없습니다.';
    return { config: file, created, problems, herdr: herdrProblem() ?? 'ok', next };
  },

  /** The playbooks the orchestrator chooses from. */
  playbooks: () => usablePlaybooks(knowledgeBaseOf(loadConfig())).map(({ key, label, when, stages }) => ({ key, label, when, stages: stages.map((stage) => stage.label) })),

  init({ flags }) {
    const goal = need(flags, 'goal');
    const config = loadConfig();
    const knowledgeBase = knowledgeBaseOf(config);
    const playbook = typeof flags.playbook === 'string' ? pickPlaybook(flags.playbook, knowledgeBase) : PLAYBOOKS[DEFAULT_PLAYBOOK];
    requireHerdr();
    const cwd = path.resolve(typeof flags.cwd === 'string' ? flags.cwd : playbook.needsKnowledge ? knowledgeBase.path : process.cwd());
    if (!fs.existsSync(cwd)) fail(`작업 폴더가 없습니다: ${cwd}`);
    const { dir, state } = createRun({
      goal,
      cwd,
      playbook: playbook.key,
      target: flags.target === 'stack' ? 'stack' : 'project',
      knowledge: Boolean(knowledgeBase),
      sessionId: hostSessionId(),
      terminalId: process.env.HC_TERMINAL_ID,
      baseline: takeBaseline(cwd),
    });
    const report = writeReport(dir, state);
    if (!flags['no-open'] && !process.env.GUPPY_NO_OPEN) openInBrowser(report);
    return { run: state.id, playbook: playbook.key, guide: path.join(SKILL_DIR, 'playbooks', `${playbook.key}.md`), stages: describeStages(state), cwd, dir, doc: runDocPath(dir), report, wiki: wikiPagePath(state.id), wikiIndex: path.join(wikiDir(), 'index.md'), related: relatedRuns(cwd, state.id), ...(playbook.key === 'improve' ? { target: state.target, material: materialPath(state) } : {}), knowledgeBase, screenCheck: config.screenCheck, trusted: folderTrust(cwd, () => config.roles), git: state.baseline.git };
  },

  /** Change the playbook. Only before the first stage closes: after that the run has work shaped by the old one. */
  switch({ flags }) {
    const knowledgeBase = knowledgeBaseOf(loadConfig());
    const playbook = pickPlaybook(need(flags, 'to'), knowledgeBase);
    const reason = need(flags, 'reason');
    const { state } = mutate(flags, (current, dir) => {
      if (current.stage !== stageKeys(current)[0]) fail('첫 단계를 닫은 뒤에는 playbook 을 바꿀 수 없습니다. `halt` 하고 새 실행을 시작하세요.');
      if (playbook.needsKnowledge && knowledgeBase.path !== current.cwd) fail(`${playbook.label} 은(는) 작업 폴더가 달라 새 실행으로 시작해야 합니다 (\`init --playbook ${playbook.key}\`).`);
      const brief = { ...current.brief, scope: current.brief.scope.length ? current.brief.scope : [...(playbook.defaultScope ?? [])] };
      const switched = { ...current, playbook: playbook.key, stage: playbook.stages[0].key, stages: freshStages(playbook.key, now()), brief };
      writeFileAtomic(runDocPath(dir), skeleton(playbookFor(playbook.key, current.knowledge), readText(runDocPath(dir))));
      return withLog(switched, `playbook 변경 → ${playbook.label} — ${reason}`);
    });
    return { playbook: state.playbook, guide: path.join(SKILL_DIR, 'playbooks', `${state.playbook}.md`), stages: describeStages(state) };
  },

  brief({ flags }) {
    const { state } = mutate(flags, (current) => {
      const brief = {
        ...current.brief,
        ...(typeof flags.symptom === 'string' ? { symptom: flags.symptom } : {}),
        ...(typeof flags.repro === 'string' ? { repro: flags.repro } : {}),
        ...(flags['manual-repro'] ? { manualRepro: true } : {}),
        scope: [...new Set([...(flags.replace ? [] : current.brief.scope), ...splitList(flags.scope)])],
        done: [...(flags.replace ? [] : current.brief.done), ...asList(flags.done)],
      };
      return { ...current, brief };
    });
    return state.brief;
  },

  check({ flags, positional }) {
    const action = positional[0];
    if (action === 'run') {
      const dir = resolveRunDir(flags.run);
      return runChecks(loadRun(dir), loadConfig().checkTimeoutSeconds ?? 600);
    }
    const name = need(flags, 'name');
    const { state } = mutate(flags, (current) => {
      const others = current.checks.filter((check) => check.name !== name);
      if (action === 'rm') return { ...current, checks: others };
      if (action !== 'add') fail('check add | rm | run 중 하나를 쓰세요.');
      const kind = flags.kind === 'static' ? 'static' : flags.kind === 'repro' ? 'repro' : fail('--kind 는 repro 또는 static 입니다.');
      return { ...current, checks: [...others, { name, kind, cmd: need(flags, 'cmd') }] };
    });
    return state.checks;
  },

  hyp({ flags, positional }) {
    const action = positional[0];
    const { state } = mutate(flags, (current) => {
      if (action === 'add') {
        const hypothesis = {
          id: `H${current.hypotheses.length + 1}`,
          claim: need(flags, 'claim'),
          predict: need(flags, 'predict'),
          check: need(flags, 'check'),
          status: 'open',
          evidence: '',
          createdMs: now(),
        };
        return { ...current, hypotheses: [...current.hypotheses, hypothesis] };
      }
      if (action !== 'set') fail('hyp add | set <id> 중 하나를 쓰세요.');
      const id = positional[1] ?? fail('가설 id 가 필요합니다 (예: H1).');
      if (!current.hypotheses.some((h) => h.id === id)) fail(`가설 ${id} 가 없습니다.`);
      const status = HYPOTHESIS_STATUSES.includes(flags.status) ? flags.status : fail(`--status 는 ${HYPOTHESIS_STATUSES.join(' | ')} 입니다.`);
      const evidence = need(flags, 'evidence');
      return { ...current, hypotheses: current.hypotheses.map((h) => (h.id === id ? { ...h, status, evidence } : h)) };
    });
    return state.hypotheses.map(({ id, claim, status }) => ({ id, claim, status }));
  },

  next({ flags }) {
    const options = { skipRed: typeof flags['skip-red'] === 'string' ? flags['skip-red'] : '', timeoutSeconds: loadConfig().checkTimeoutSeconds ?? 600 };
    const { state, extra } = mutate(flags, (current, dir) => {
      const result = advance(dir, current, options);
      return { state: result.state, extra: result };
    });
    if (!extra.ok) process.exitCode = 1;
    // A finished flush is the line the next flush reads reports from.
    if (state.status === 'completed' && playbookOf(state).allowCommit) writeJSON(flushMarker(), { lastFlushMs: state.createdMs, run: state.id });
    return { ok: extra.ok, status: state.status, stage: state.stage, stageLabel: stageLabel(state, state.stage), problems: extra.problems, next: extra.hint };
  },

  back({ flags }) {
    const reason = need(flags, 'reason');
    const { state } = mutate(flags, (current, dir) => {
      const keys = stageKeys(current);
      const to = keys.includes(flags.to) ? flags.to : fail(`--to 는 ${keys.join(' | ')} 입니다.`);
      if (keys.indexOf(to) >= keys.indexOf(current.stage)) fail('앞 단계로만 되돌아갈 수 있습니다.');
      setVerdictAside(dir, current);
      return rewindTo(current, to, reason);
    });
    return { stage: state.stage };
  },

  pause: ({ flags }) => setStatus(flags, 'paused', `사람 대기 — ${need(flags, 'reason')}`, true),
  resume: ({ flags }) => setStatus(flags, 'running', '', false),
  halt: ({ flags }) => setStatus(flags, 'halted', need(flags, 'reason'), false),

  note({ flags, positional }) {
    const text = positional.join(' ').trim() || fail('기록할 내용을 주세요.');
    mutate(flags, (current) => withLog({ ...current, humanInterventions: current.humanInterventions + (flags.human ? 1 : 0) }, flags.human ? `사람 개입: ${text}` : text));
    return { logged: text };
  },

  'accept-head'({ flags }) {
    // Before the build has closed once, the commit cannot hold this run's change.
    const { state } = mutate(flags, (current) => withLog({ ...current, baseline: { ...current.baseline, head: headSha(current.cwd), acceptedCommit: Boolean(current.built) } }, '사람이 한 커밋을 기준으로 받아들임'));
    return { head: state.baseline.head };
  },

  spawn({ flags, positional }) {
    const role = ROLES.includes(positional[0]) ? positional[0] : fail(`역할은 ${ROLES.join(' | ')} 입니다.`);
    const task = need(flags, 'task');
    const config = loadConfig();
    requireHerdr();
    const { extra } = mutate(flags, (current, dir) => {
      const terminals = new Map(listTerminals().map((terminal) => [terminal.address, terminal]));
      const liveFixers = current.children.filter((child) => child.role === 'fixer' && isLive(terminals.get(child.address)));
      if (liveFixers.length > 0 && role !== 'investigator') {
        fail(`fixer 가 아직 살아 있습니다(${liveFixers.map((c) => c.name).join(', ')}). 보고를 읽은 뒤 \`hc kill <이름>\` 으로 끝내고 다시 띄우세요. 쓰는 에이전트는 한 번에 하나입니다.`);
      }
      const count = current.children.filter((child) => child.role === role).length + 1;
      const name = `gs-${current.id.slice(9, 15)}-${role.slice(0, 3)}${count}`;
      // The verifier's report is the verdict file the verify gate reads.
      const report = role === 'verifier' ? '' : `${name}.md`;
      const reportFile = role === 'verifier' ? path.join(dir, 'verify.md') : path.join(dir, 'reports', report);
      const firstMessage = [
        `${path.join(SKILL_DIR, 'roles', `${role}.md`)} 를 먼저 끝까지 읽어라. 그 다음 아래 과제를 한다.`,
        `실행 폴더: ${dir}`,
        `작업 폴더: ${current.cwd}`,
        `보고 파일: ${reportFile}`,
        `부모 터미널: ${process.env.HC_TERMINAL_ID}`,
        `건드려도 되는 범위: ${current.brief.scope.join(', ') || '(없음)'}`,
        `화면 확인 도구: ${screenCheckLine(config)}`,
        `과제: ${task}`,
      ].join('\n');
      const info = spawnTerminal({ name, cwd: current.cwd, labels: { run: current.id, role }, argv: config.roles[role].argv, firstMessage });
      const child = { name, role, address: info.address, task, report, startedMs: now() };
      return {
        state: withLog({ ...current, children: [...current.children, child] }, `${role} 시작: ${name} (${info.address})`),
        extra: { ...child, reportFile },
      };
    });
    const blocked = blockedReason(extra.address);
    if (!blocked) return extra;
    return { ...extra, warning: `시작하자마자 멈췄습니다: ${blocked}. \`hc read ${extra.name}\` 으로 화면을 보세요. 폴더 신뢰나 권한을 묻는 창이면 대신 답하지 말고 사용자에게 알리세요.` };
  },

  reap({ flags }) {
    const { extra } = mutate(flags, (current) => {
      const terminals = new Map(listTerminals().map((terminal) => [terminal.address, terminal]));
      const killed = current.children.filter((child) => isLive(terminals.get(child.address)) && killTerminal(child.address)).map((child) => child.name);
      return { state: killed.length ? withLog(current, `자식 정리: ${killed.join(', ')}`) : current, extra: killed };
    });
    return { killed: extra };
  },

  status({ flags }) {
    const dir = resolveRunDir(flags.run);
    const state = loadRun(dir);
    return {
      run: state.id,
      dir,
      report: reportPath(dir),
      wiki: wikiPagePath(state.id),
      playbook: playbookOf(state).key,
      status: state.status,
      stage: state.stage,
      stageLabel: stageLabel(state, state.stage),
      hypotheses: state.hypotheses.map(({ id, status }) => `${id}:${status}`),
      attempts: state.attempts.map(({ n, result }) => `${n}:${result}`),
      children: state.children.map(({ name, role }) => `${name}(${role})`),
    };
  },

  render({ flags }) {
    const dir = resolveRunDir(flags.run);
    return { report: writeReport(dir, loadRun(dir)) };
  },

  /** Rebuild every wiki page from the run folders. */
  wiki: () => rebuildWiki(),

  'stop-hook': () => stopHook(),
};

function setStatus(flags, status, reason, human) {
  const { state } = mutate(flags, (current) =>
    withLog({ ...current, status, statusReason: reason, humanInterventions: current.humanInterventions + (human ? 1 : 0) }, status === 'running' ? '다시 진행' : `${status === 'paused' ? '일시 정지' : '중단'} — ${reason}`),
  );
  return { status: state.status, reason: state.statusReason };
}

function main() {
  const [name, ...rest] = process.argv.slice(2);
  const command = commands[name];
  if (!command) {
    console.error(`사용법: guppy <${Object.keys(commands).join(' | ')}> [옵션]`);
    process.exit(2);
  }
  try {
    const output = command(parseArgs(rest));
    if (output !== undefined) console.log(JSON.stringify(output, null, 2));
  } catch (error) {
    console.error(`guppy ${name}: ${error.message}`);
    process.exit(1);
  }
}

main();
