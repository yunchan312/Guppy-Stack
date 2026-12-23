import fs from 'node:fs';
import path from 'node:path';
import { FAILS_BEFORE_PREMISE, MAX_ATTEMPTS, completeStage, failsSincePremise, rewindTo, withLog } from './state.mjs';
import { SUMMARY, playbookOf, stageKeys, stageLabel, stageOfType, stageSpec } from './playbooks.mjs';
import * as gates from './gates.mjs';
import { changedAfterBuild, gitFacts, takeBuilt } from './scope.mjs';
import { listFiles, mtimeMs, now, readText, sh, tail } from './util.mjs';
import { evidenceSince, evidenceDir, verdictPath } from './report.mjs';
import { runDocPath } from './rundoc.mjs';

const sectionList = (headings) => headings.map((heading) => `\`## ${heading}\``).join(', ');

/** What the orchestrator has to do to close a stage, derived from the stage's gate. */
function hintFor(state, key) {
  const spec = stageSpec(state, key);
  if (!spec) return '';
  const { gate } = spec;
  const todo = {
    brief: () => '`brief` 로 무엇을 하는지, 범위, 완료 기준을 적고 `check add` 로 검사를 넣으세요.',
    hypotheses: () => '가설이나 질문을 세우세요. 각각 주장, 맞다면 보일 것, 확인 방법을 적습니다 (`hyp add`).',
    judged: () => '가설마다 investigator 를 띄워 증거로 판정하세요 (`spawn investigator`, `hyp set`).',
    rootCause: () => `run.md 의 ${sectionList(gate.headings)} 절에 \`Root cause: <X> because <Y>\` 와 근거를 쓰세요. 보고하되 멈추지 않습니다.`,
    sections: () => `run.md 의 ${sectionList([...(gate.summary ? [SUMMARY] : []), ...gate.headings])} 절을 채우세요.${gate.verdict ? ' `## 판정` 에 `VERDICT: PASS|FAIL` 한 줄이 있어야 합니다.' : ''}${gate.summary ? ' 요약은 5줄 이하, 결론부터.' : ''}`,
    changes: () => `쓰는 에이전트를 하나만 띄워 범위 안에서 바꾸게 하고(\`spawn fixer\`), run.md 의 ${sectionList(gate.headings)} 절에 무엇을 왜 바꿨는지 쓰세요.`,
    verify: () => 'verifier 를 띄워 완료 기준을 판정하게 하세요. verify.md 에 `VERDICT: PASS|FAIL|BLOCKED` 가 있어야 하고, PASS 라야 닫힙니다.',
  }[gate.type];
  return `「${spec.label}」: ${todo ? todo() : ''} 자세한 절차는 playbooks/${playbookOf(state).key}.md.`;
}

export function runChecks(state, timeoutSeconds) {
  return state.checks.map((check) => {
    const result = sh(check.cmd, { cwd: state.cwd, timeoutMs: timeoutSeconds * 1000 });
    return { name: check.name, kind: check.kind, code: result.code, ms: result.ms, tail: tail(result.output) };
  });
}

function advanceBrief(dir, state, gate, { skipRed, timeoutSeconds }) {
  const results = runChecks(state, timeoutSeconds);
  const withRed = { ...state, red: { ms: now(), results, skipped: skipRed || '' } };
  const problems =
    gate.baseline === 'red'
      ? gates.gateGoal(withRed, { redResults: results, evidenceCount: listFiles(evidenceDir(dir)).length, skipRed: Boolean(skipRed) })
      : gates.gateBrief(withRed, gate, { redResults: results, skipRed: Boolean(skipRed) });
  return { state: withRed, problems };
}

function advanceVerify(dir, state, gate, { timeoutSeconds }) {
  const allowCommit = Boolean(playbookOf(state).allowCommit);
  const verify = readText(verdictPath(dir));
  const git = gitFacts(state.cwd, state.baseline);
  // Set aside at once: while verify.md is there, the next verifier looks finished.
  const verdictFile = gates.isBlocked(verify) ? setVerdictAside(dir, state) : undefined;
  const notReady = gates.verifyPreconditions(state, { verify, git, allowCommit, changedAfterBuild: changedAfterBuild(state), verdictFile });
  if (notReady.length > 0) return { state, problems: notReady };

  const checks = runChecks(state, timeoutSeconds);
  const changedAtMs = state.stages[stageOfType(state, 'changes')?.key]?.doneMs ?? 0;
  const failures = gates.verifyFailures(state, { verify, checkResults: checks, evidenceSinceFix: evidenceSince(dir, changedAtMs), evidenceWithoutRepro: gate.evidenceWithoutRepro });
  const attempt = { n: state.attempts.length + 1, ms: now(), result: failures.length === 0 ? 'pass' : 'fail', checks, failures };
  const recorded = { ...state, attempts: [...state.attempts, attempt] };
  if (failures.length === 0) return { state: recorded.built ? { ...recorded, ...takeBuilt(state.cwd) } : recorded, problems: [] };

  // Keep the failed verdict for the record; the next attempt needs a fresh one.
  fs.renameSync(verdictPath(dir), verdictPath(dir, attempt.n));
  return { state: afterFailedAttempt(recorded, gate, readText(runDocPath(dir))), problems: failures, handled: true };
}

/**
 * Going back makes the verdict in verify.md an old one, and a BLOCKED one judges nothing, so neither may stay there.
 * It is renamed, never deleted: under its attempt number when that attempt judged it, otherwise under a free name.
 * Returns the new name.
 */
export function setVerdictAside(dir, state) {
  const file = verdictPath(dir);
  if (!fs.existsSync(file)) return '';
  const last = state.attempts.at(-1);
  const judged = last && mtimeMs(file) <= last.ms && !fs.existsSync(verdictPath(dir, last.n));
  let target = judged ? verdictPath(dir, last.n) : '';
  for (let n = 1; !target; n += 1) {
    const free = path.join(dir, `verify.unjudged-${n}.md`);
    if (!fs.existsSync(free)) target = free;
  }
  fs.renameSync(file, target);
  return path.basename(target);
}

function afterFailedAttempt(state, gate, doc) {
  if (state.attempts.length >= MAX_ATTEMPTS) {
    return withLog({ ...state, status: 'halted', statusReason: `확인이 ${MAX_ATTEMPTS}번 실패해 중단했습니다.` }, `중단 — 확인 ${MAX_ATTEMPTS}회 실패`);
  }
  if (failsSincePremise(state) >= FAILS_BEFORE_PREMISE) {
    const ms = now();
    const reopened = { ...state, premiseRequiredSinceMs: ms, premiseHash: gates.premiseHash(doc), lastPremiseMs: ms };
    return rewindTo(reopened, gate.premiseTo, `연속 ${FAILS_BEFORE_PREMISE}번 실패 — 전제를 다시 검증`);
  }
  return rewindTo(state, gate.retryTo, `${state.attempts.length}차 확인 실패`);
}

/** After two failures in a row the stage the run was sent back to also needs a written premise check. */
function premiseProblems(dir, state, gate) {
  if (gate.type === 'hypotheses') return []; // that gate asks for it itself
  const premiseStage = stageOfType(state, 'verify')?.gate.premiseTo;
  return state.stage === premiseStage ? gates.gatePremise(state, readText(runDocPath(dir))) : [];
}

/** Stages after the verify stage rest on its verdict. */
function isAfterVerify(state) {
  const verify = stageOfType(state, 'verify');
  const keys = stageKeys(state);
  return Boolean(verify) && keys.indexOf(state.stage) > keys.indexOf(verify.key);
}

function closeChanges(state, gate, doc, git) {
  const allowCommit = Boolean(playbookOf(state).allowCommit);
  const problems = gates.gateChanges(state, { doc, heading: gate.headings[0], git, allowCommit });
  // Playbooks that may commit work in a folder other sessions also write to, so theirs is not compared later.
  const isCompared = problems.length === 0 && git.git && !allowCommit;
  return { state: isCompared ? { ...state, ...takeBuilt(state.cwd) } : state, problems };
}

function runGate(dir, state, gate, options) {
  const doc = readText(runDocPath(dir));
  const git = () => gitFacts(state.cwd, state.baseline);
  switch (gate.type) {
    case 'brief':
      return advanceBrief(dir, state, gate, options);
    case 'verify':
      return advanceVerify(dir, state, gate, options);
    case 'hypotheses':
      return { state, problems: gates.gateHypotheses(state, doc) };
    case 'judged':
      return { state, problems: gates.gateJudged(state, gate.need) };
    case 'rootCause':
      return { state, problems: gates.gateDiagnosis(doc, gate.headings[0]) };
    case 'sections':
      return { state, problems: [...gates.gateSections(doc, gate.headings), ...(gate.summary ? gates.gateSummary(doc) : []), ...(gate.verdict ? gates.gateVerdict(doc) : []), ...(gate.noChanges ? gates.gateUntouched(git()) : []), ...(isAfterVerify(state) ? gates.gateBuiltUnchanged(state, changedAfterBuild(state)) : [])] };
    case 'changes':
      return closeChanges(state, gate, doc, git());
    default:
      throw new Error(`알 수 없는 통과 조건: ${gate.type}`);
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
  const spec = stageSpec(state, stage);
  if (!spec) throw new Error(`알 수 없는 단계: ${stage}`);
  const gated = runGate(dir, state, spec.gate, options);
  const result = gated.handled ? gated : { ...gated, problems: [...premiseProblems(dir, state, spec.gate), ...gated.problems] };

  if (result.problems.length > 0) {
    const failed = result.handled ? result.state : withLog(result.state, `「${stageLabel(state, stage)}」 통과 실패: ${result.problems.length}건`);
    const hint = failed.status === 'halted' ? '중단됐습니다. 어디서 왜 막혔는지 보고하고 멈추세요.' : hintFor(failed, failed.stage);
    return { state: failed, ok: false, problems: result.problems, hint };
  }
  const premiseStage = stageOfType(state, 'verify')?.gate.premiseTo;
  const passedPremise = stage === premiseStage ? { ...result.state, premiseRequiredSinceMs: 0 } : result.state;
  const next = completeStage(passedPremise, stage);
  const hint = next.status === 'completed' ? '끝났습니다. `reap` 으로 자식을 정리하고 마지막 보고를 쓰세요.' : hintFor(next, next.stage);
  return { state: next, ok: true, problems: [], hint };
}
