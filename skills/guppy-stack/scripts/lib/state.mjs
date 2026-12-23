import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { now, readJSON, writeFileAtomic, writeJSON, slugify } from './util.mjs';
import { runDocPath, skeleton } from './rundoc.mjs';
import { DEFAULT_PLAYBOOK, PLAYBOOKS, playbookFor, stageKeys, stageLabel } from './playbooks.mjs';

export { stageKeys, stageLabel };

/** A failed re-verification sends the run back; two in a row reopen the premise. */
export const FAILS_BEFORE_PREMISE = 2;
export const MAX_ATTEMPTS = 4;

/** The host session that runs this command: Claude Code or Codex. The Stop hook receives the same id. */
export const hostSessionId = () =>
  process.env.CLAUDE_CODE_SESSION_ID || process.env.CODEX_SESSION_ID || process.env.CODEX_THREAD_ID;

export const guppyHome = () => process.env.GUPPY_HOME || path.join(os.homedir(), '.guppy');
const runsDir = () => path.join(guppyHome(), 'runs');
const activeFile = (sessionId) => path.join(guppyHome(), 'active', `${sessionId}.json`);
const stateFile = (dir) => path.join(dir, 'state.json');

function runId(goal, ms) {
  const d = new Date(ms);
  const pad = (n) => String(n).padStart(2, '0');
  const stamp = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
  return `${stamp}-${slugify(goal, 24)}`;
}

/** Two runs started in the same second with the same goal must not share a folder. */
function freeRunId(base) {
  let id = base;
  for (let n = 2; fs.existsSync(path.join(runsDir(), id)); n += 1) id = `${base}-${n}`;
  return id;
}

/** Every stage pending except the first, which is active. */
export function freshStages(playbookKey, ms) {
  const keys = PLAYBOOKS[playbookKey].stages.map((stage) => stage.key);
  return Object.fromEntries(keys.map((key, index) => [key, index === 0 ? { status: 'active', startedMs: ms } : { status: 'pending' }]));
}

export function createRun({ goal, cwd, playbook = DEFAULT_PLAYBOOK, target = 'project', knowledge = false, sessionId, terminalId, baseline }) {
  const ms = now();
  const id = freeRunId(runId(goal, ms));
  const dir = path.join(runsDir(), id);
  for (const sub of ['', 'evidence', 'reports']) fs.mkdirSync(path.join(dir, sub), { recursive: true });
  const state = {
    id,
    goal,
    playbook,
    // What an improvement run looks at: the project in `cwd`, or guppy-stack itself.
    target,
    // Whether the user has a knowledge base. Decides which sections the retrospective has (playbooks.mjs `playbookFor`).
    knowledge,
    cwd,
    sessionId: sessionId ?? null,
    terminalId: terminalId ?? null,
    createdMs: ms,
    updatedMs: ms,
    status: 'running',
    statusReason: '',
    stage: PLAYBOOKS[playbook].stages[0].key,
    stages: freshStages(playbook, ms),
    brief: { symptom: '', repro: '', manualRepro: false, scope: [...(PLAYBOOKS[playbook].defaultScope ?? [])], done: [] },
    checks: [],
    red: null,
    hypotheses: [],
    attempts: [],
    premiseRequiredSinceMs: 0,
    premiseHash: '',
    lastPremiseMs: 0,
    baseline,
    // What the verifier judges, taken when the build stage closes and again on PASS (scope.mjs `takeBuilt`). Null when not compared.
    built: null,
    builtHead: null,
    children: [],
    humanInterventions: 0,
    log: [{ ms, text: `실행 시작 — ${PLAYBOOKS[playbook].label}` }],
  };
  writeJSON(stateFile(dir), state);
  writeFileAtomic(runDocPath(dir), skeleton(playbookFor(playbook, knowledge)));
  if (sessionId) writeJSON(activeFile(sessionId), { dir });
  return { dir, state };
}

export function loadRun(dir) {
  const state = readJSON(stateFile(dir));
  if (!state) throw new Error(`실행 폴더가 아닙니다: ${dir}`);
  return state;
}

export function saveRun(dir, state) {
  const next = { ...state, updatedMs: now() };
  writeJSON(stateFile(dir), next);
  return next;
}

export function activeRunDir(sessionId) {
  if (!sessionId) return null;
  return readJSON(activeFile(sessionId))?.dir ?? null;
}

/** --run wins, then GUPPY_RUN, then the run this session started. */
export function resolveRunDir(flagValue) {
  const candidate = (typeof flagValue === 'string' && flagValue) || process.env.GUPPY_RUN || activeRunDir(hostSessionId());
  if (!candidate) throw new Error('실행을 찾지 못했습니다. 먼저 `guppy init --goal "…"` 을 실행하거나 --run <폴더> 를 주세요.');
  return path.isAbsolute(candidate) ? candidate : path.join(runsDir(), candidate);
}

export const withLog = (state, text) => ({ ...state, log: [...state.log, { ms: now(), text }] });

export function completeStage(state, key) {
  const ms = now();
  const keys = stageKeys(state);
  const nextKey = keys[keys.indexOf(key) + 1] ?? null;
  const stages = { ...state.stages, [key]: { ...state.stages[key], status: 'done', doneMs: ms } };
  if (nextKey) stages[nextKey] = { ...stages[nextKey], status: 'active', startedMs: ms };
  const base = { ...state, stages, stage: nextKey ?? key };
  const done = nextKey ? base : { ...base, status: 'completed', statusReason: '' };
  return withLog(done, nextKey ? `「${stageLabel(state, key)}」 완료 → 「${stageLabel(state, nextKey)}」` : `「${stageLabel(state, key)}」 완료 — 실행 종료`);
}

/** Move back to an earlier stage; every stage from there on becomes pending again. */
export function rewindTo(state, key, reason) {
  const ms = now();
  const keys = stageKeys(state);
  const from = keys.indexOf(key);
  const stages = Object.fromEntries(
    keys.map((stageKey, index) => {
      if (index < from) return [stageKey, state.stages[stageKey]];
      if (index === from) return [stageKey, { status: 'active', startedMs: ms }];
      return [stageKey, { status: 'pending' }];
    }),
  );
  return withLog({ ...state, stages, stage: key }, `「${stageLabel(state, key)}」(으)로 되돌아감 — ${reason}`);
}

export const failsSincePremise = (state) =>
  state.attempts.filter((attempt) => attempt.result === 'fail' && attempt.ms > state.lastPremiseMs).length;
