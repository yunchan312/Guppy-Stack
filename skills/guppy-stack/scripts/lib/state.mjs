import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { now, readJSON, writeJSON, slugify } from './util.mjs';

export const STAGES = [
  { key: 'goal', label: '목표 정리' },
  { key: 'hypotheses', label: '가설 수립' },
  { key: 'investigate', label: '가설 검증' },
  { key: 'diagnosis', label: '진단 보고' },
  { key: 'solution', label: '해결 방법 탐색' },
  { key: 'fix', label: '수정' },
  { key: 'verify', label: '재검증' },
  { key: 'retro', label: '회고' },
];

export const STAGE_KEYS = STAGES.map((stage) => stage.key);
export const stageLabel = (key) => STAGES.find((stage) => stage.key === key)?.label ?? key;

/** A failed re-verification sends the run back; two in a row reopen the premise. */
export const FAILS_BEFORE_PREMISE = 2;
export const MAX_ATTEMPTS = 4;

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

export function createRun({ goal, cwd, sessionId, terminalId, baseline }) {
  const ms = now();
  const id = runId(goal, ms);
  const dir = path.join(runsDir(), id);
  for (const sub of ['', 'evidence', 'reports']) fs.mkdirSync(path.join(dir, sub), { recursive: true });
  const state = {
    id,
    goal,
    cwd,
    sessionId: sessionId ?? null,
    terminalId: terminalId ?? null,
    createdMs: ms,
    updatedMs: ms,
    status: 'running',
    statusReason: '',
    stage: 'goal',
    stages: Object.fromEntries(STAGE_KEYS.map((key) => [key, key === 'goal' ? { status: 'active', startedMs: ms } : { status: 'pending' }])),
    brief: { symptom: '', repro: '', manualRepro: false, scope: [], done: [] },
    checks: [],
    red: null,
    hypotheses: [],
    attempts: [],
    premiseRequiredSinceMs: 0,
    lastPremiseMs: 0,
    baseline,
    children: [],
    humanInterventions: 0,
    log: [{ ms, text: '실행 시작' }],
  };
  writeJSON(stateFile(dir), state);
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

/** --run wins, then GUPPY_RUN, then the run this Claude session started. */
export function resolveRunDir(flagValue) {
  const candidate = (typeof flagValue === 'string' && flagValue) || process.env.GUPPY_RUN || activeRunDir(process.env.CLAUDE_CODE_SESSION_ID);
  if (!candidate) throw new Error('실행을 찾지 못했습니다. 먼저 `guppy init --goal "…"` 을 실행하거나 --run <폴더> 를 주세요.');
  return path.isAbsolute(candidate) ? candidate : path.join(runsDir(), candidate);
}

export const withLog = (state, text) => ({ ...state, log: [...state.log, { ms: now(), text }] });

export function completeStage(state, key) {
  const ms = now();
  const index = STAGE_KEYS.indexOf(key);
  const nextKey = STAGE_KEYS[index + 1] ?? null;
  const stages = { ...state.stages, [key]: { ...state.stages[key], status: 'done', doneMs: ms } };
  if (nextKey) stages[nextKey] = { ...stages[nextKey], status: 'active', startedMs: ms };
  const base = { ...state, stages, stage: nextKey ?? key };
  const done = nextKey ? base : { ...base, status: 'completed', statusReason: '' };
  return withLog(done, nextKey ? `「${stageLabel(key)}」 완료 → 「${stageLabel(nextKey)}」` : `「${stageLabel(key)}」 완료 — 실행 종료`);
}

/** Move back to an earlier stage; every stage from there on becomes pending again. */
export function rewindTo(state, key, reason) {
  const ms = now();
  const from = STAGE_KEYS.indexOf(key);
  const stages = Object.fromEntries(
    STAGE_KEYS.map((stageKey, index) => {
      if (index < from) return [stageKey, state.stages[stageKey]];
      if (index === from) return [stageKey, { status: 'active', startedMs: ms }];
      return [stageKey, { status: 'pending' }];
    }),
  );
  return withLog({ ...state, stages, stage: key }, `「${stageLabel(key)}」(으)로 되돌아감 — ${reason}`);
}

export const failsSincePremise = (state) =>
  state.attempts.filter((attempt) => attempt.result === 'fail' && attempt.ms > state.lastPremiseMs).length;
