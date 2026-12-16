import fs from 'node:fs';
import {
  FAILS_BEFORE_PREMISE,
  MAX_ATTEMPTS,
  completeStage,
  failsSincePremise,
  rewindTo,
  stageLabel,
  withLog,
} from './state.mjs';
import * as gates from './gates.mjs';
import { gitFacts } from './scope.mjs';
import { listFiles, mtimeMs, now, readText, sh, tail } from './util.mjs';
import { evidenceSince, evidenceDir, notePath } from './report.mjs';

const HINTS = {
  hypotheses: '가설을 세우세요. 가설마다 주장, 맞다면 보일 것, 확인 방법을 적습니다 (`hyp add`).',
  investigate: '가설마다 investigator 를 띄워 증거로 판정하세요 (`spawn investigator`, `hyp set`).',
  diagnosis: 'diagnosis.md 에 `Root cause: <X> because <Y>` 와 근거를 쓰세요. 보고하되 멈추지 않습니다.',
  solution: 'solution.md 에 `## 고른 안`, `## 기각한 안`, `## 되돌릴 조건` 을 쓰세요.',
  fix: 'fixer 를 하나만 띄워 범위 안에서 고치게 하고, fix.md 에 무엇을 왜 바꿨는지 쓰세요.',
  verify: 'verifier 를 띄워 처음 재현을 다시 돌리게 하세요. verify.md 에 `VERDICT: PASS|FAIL` 이 있어야 합니다.',
  retro: 'retro.md 에 회고를 쓰세요. guppy-stack 개선 제안과 BrainClone 기록 트리거 점검이 들어갑니다.',
};

export function runChecks(state, timeoutSeconds) {
  return state.checks.map((check) => {
    const result = sh(check.cmd, { cwd: state.cwd, timeoutMs: timeoutSeconds * 1000 });
    return { name: check.name, kind: check.kind, code: result.code, ms: result.ms, tail: tail(result.output) };
  });
}

function advanceGoal(dir, state, { skipRed, timeoutSeconds }) {
  const results = runChecks(state, timeoutSeconds);
  const withRed = { ...state, red: { ms: now(), results, skipped: skipRed || '' } };
  const problems = gates.gateGoal(withRed, { redResults: results, evidenceCount: listFiles(evidenceDir(dir)).length, skipRed: Boolean(skipRed) });
  return { state: withRed, problems };
}

function advanceVerify(dir, state, { timeoutSeconds }) {
  const verify = readText(notePath(dir, 'verify'));
  const git = gitFacts(state.cwd, state.baseline);
  const notReady = gates.verifyPreconditions(state, { verify, git });
  if (notReady.length > 0) return { state, problems: notReady };

  const checks = runChecks(state, timeoutSeconds);
  const failures = gates.verifyFailures(state, { verify, checkResults: checks, evidenceSinceFix: evidenceSince(dir, state.stages.fix.doneMs ?? 0) });
  const attempt = { n: state.attempts.length + 1, ms: now(), result: failures.length === 0 ? 'pass' : 'fail', checks, failures };
  const recorded = { ...state, attempts: [...state.attempts, attempt] };
  if (failures.length === 0) return { state: recorded, problems: [] };

  // Keep the failed verdict for the record; the next attempt needs a fresh one.
  fs.renameSync(notePath(dir, 'verify'), notePath(dir, `verify.attempt-${attempt.n}`));
  return { state: afterFailedAttempt(recorded), problems: failures, handled: true };
}

function afterFailedAttempt(state) {
  if (state.attempts.length >= MAX_ATTEMPTS) {
    return withLog({ ...state, status: 'halted', statusReason: `재검증이 ${MAX_ATTEMPTS}번 실패해 중단했습니다.` }, `중단 — 재검증 ${MAX_ATTEMPTS}회 실패`);
  }
  if (failsSincePremise(state) >= FAILS_BEFORE_PREMISE) {
    const ms = now();
    const reopened = { ...state, premiseRequiredSinceMs: ms, lastPremiseMs: ms };
    return rewindTo(reopened, 'hypotheses', `같은 전제의 수정이 ${FAILS_BEFORE_PREMISE}번 실패 — 전제를 다시 검증`);
  }
  return rewindTo(state, 'fix', `${state.attempts.length}차 재검증 실패`);
}

function simpleGate(dir, state) {
  const note = (name) => readText(notePath(dir, name));
  switch (state.stage) {
    case 'hypotheses':
      return gates.gateHypotheses(state, { premiseMs: mtimeMs(notePath(dir, 'premise')) });
    case 'investigate':
      return gates.gateInvestigate(state);
    case 'diagnosis':
      return gates.gateDiagnosis(state, { diagnosis: note('diagnosis') });
    case 'solution':
      return gates.gateSolution(state, { solution: note('solution') });
    case 'fix':
      return gates.gateFix(state, { fix: note('fix'), git: gitFacts(state.cwd, state.baseline) });
    case 'retro':
      return gates.gateRetro(state, { retro: note('retro') });
    default:
      throw new Error(`알 수 없는 단계: ${state.stage}`);
  }
}

/**
 * Try to close the current stage. Returns the new state, whether it passed,
 * the problems when it did not, and a hint for what the next stage needs.
 */
export function advance(dir, state, options) {
  if (state.status !== 'running') {
    return { state, ok: false, problems: [`실행 상태가 '${state.status}' 입니다. 계속하려면 \`resume\`.`], hint: '' };
  }
  const stage = state.stage;
  const special = stage === 'goal' ? advanceGoal(dir, state, options) : stage === 'verify' ? advanceVerify(dir, state, options) : null;
  const result = special ?? { state, problems: simpleGate(dir, state) };

  if (result.problems.length > 0) {
    const failed = result.handled ? result.state : withLog(result.state, `「${stageLabel(stage)}」 통과 실패: ${result.problems.length}건`);
    const hint = failed.status === 'halted' ? '중단됐습니다. 어디서 왜 막혔는지 보고하고 멈추세요.' : (HINTS[failed.stage] ?? '');
    return { state: failed, ok: false, problems: result.problems, hint };
  }
  const passedPremise = stage === 'hypotheses' ? { ...result.state, premiseRequiredSinceMs: 0 } : result.state;
  const next = completeStage(passedPremise, stage);
  const hint = next.status === 'completed' ? '끝났습니다. `reap` 으로 자식을 정리하고 마지막 보고를 쓰세요.' : HINTS[next.stage];
  return { state: next, ok: true, problems: [], hint };
}
