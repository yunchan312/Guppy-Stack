import { outOfScope } from './scope.mjs';

/**
 * Each gate is a pure function of the run state and the facts gathered for it.
 * It returns the list of problems that keep the stage from closing; an empty list passes.
 */

const filled = (value) => typeof value === 'string' && value.trim().length > 0;
const hasSection = (text, heading) => {
  const escaped = heading.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = text.match(new RegExp(`^##\\s*${escaped}\\s*\\n([\\s\\S]*?)(?=^##\\s|(?![\\s\\S]))`, 'm'));
  return Boolean(match && match[1].trim());
};

export const ROOT_CAUSE_RE = /^Root cause:\s*\S.*\sbecause\s+\S.*/im;
export const VERDICT_RE = /^VERDICT:\s*(PASS|FAIL)\b/m;
export const SOLUTION_HEADINGS = ['고른 안', '기각한 안', '되돌릴 조건'];
export const RETRO_HEADINGS = ['맞은 가설과 틀린 가설', '예상과 어긋난 점', '다음에 구조로 고칠 것', 'guppy-stack 개선 제안', 'BrainClone'];

export function gateGoal(state, { redResults, evidenceCount, skipRed }) {
  const problems = [];
  const { brief, checks } = state;
  if (!filled(brief.symptom)) problems.push('증상이 비어 있습니다 (`brief --symptom`).');
  if (!filled(brief.repro)) problems.push('재현 방법이 비어 있습니다 (`brief --repro`).');
  if (brief.scope.length === 0) problems.push('건드려도 되는 범위가 없습니다 (`brief --scope "src/**"`).');
  if (brief.done.length === 0) problems.push('완료 기준이 없습니다 (`brief --done "…"`).');

  const reproChecks = checks.filter((check) => check.kind === 'repro');
  if (reproChecks.length === 0 && !brief.manualRepro) {
    problems.push('재현 검사가 없습니다. `check add --kind repro --cmd "…"` 로 추가하거나, 명령으로 재현할 수 없으면 `brief --manual-repro` 를 주세요.');
  }
  if (reproChecks.length === 0 && brief.manualRepro && evidenceCount === 0) {
    problems.push('수동 재현은 evidence/ 에 수정 전 증거(스크린샷, 출력)가 하나 이상 있어야 합니다.');
  }
  if (reproChecks.length > 0 && !skipRed) {
    const stillGreen = redResults.filter((result) => result.kind === 'repro' && result.code === 0);
    if (stillGreen.length === reproChecks.length) {
      problems.push(`재현 검사가 수정 전인데 통과합니다(${stillGreen.map((r) => r.name).join(', ')}). 버그를 재현하지 못한 검사입니다. 검사를 고치거나 이유와 함께 \`next --skip-red "<이유>"\` 를 쓰세요.`);
    }
  }
  const brokenStatic = redResults.filter((result) => result.kind === 'static' && result.code !== 0);
  if (brokenStatic.length > 0) {
    problems.push(`정적 검사가 수정 전부터 실패합니다(${brokenStatic.map((r) => r.name).join(', ')}). 이 실행이 낸 실패와 구별할 수 없으니 검사를 좁히거나 빼세요 (\`check rm --name …\`).`);
  }
  return problems;
}

export function gateHypotheses(state, { premiseMs }) {
  const problems = [];
  const complete = state.hypotheses.filter((h) => filled(h.claim) && filled(h.predict) && filled(h.check));
  if (complete.length === 0) problems.push('가설이 없습니다. 주장, 맞다면 보일 것, 확인 방법을 모두 채운 가설이 하나 이상 필요합니다 (`hyp add`).');
  const incomplete = state.hypotheses.filter((h) => !(filled(h.claim) && filled(h.predict) && filled(h.check)));
  if (incomplete.length > 0) problems.push(`예측이나 확인 방법이 빈 가설이 있습니다: ${incomplete.map((h) => h.id).join(', ')}.`);

  if (state.premiseRequiredSinceMs > 0) {
    if (premiseMs <= state.premiseRequiredSinceMs) {
      problems.push('같은 전제의 수정이 연달아 실패했습니다. 전제를 적고 직접 검증한 결과를 premise.md 에 쓰세요.');
    }
    const fresh = state.hypotheses.filter((h) => h.createdMs > state.premiseRequiredSinceMs && h.status === 'open');
    if (fresh.length === 0) problems.push('전제를 다시 본 뒤의 새 가설이 없습니다 (`hyp add`).');
  }
  return problems;
}

export function gateInvestigate(state) {
  const problems = [];
  const open = state.hypotheses.filter((h) => h.status === 'open');
  if (open.length > 0) problems.push(`아직 결과가 없는 가설: ${open.map((h) => h.id).join(', ')} (\`hyp set <id> --status …\`).`);
  const noEvidence = state.hypotheses.filter((h) => h.status !== 'open' && !filled(h.evidence));
  if (noEvidence.length > 0) problems.push(`증거 없이 판정한 가설: ${noEvidence.map((h) => h.id).join(', ')}.`);
  if (!state.hypotheses.some((h) => h.status === 'adopted')) {
    problems.push('채택된 가설이 없습니다. 가설을 더 세우려면 `back --to hypotheses --reason "…"`, 더 갈 수 없으면 `halt --reason "…"`.');
  }
  return problems;
}

export function gateDiagnosis(_state, { diagnosis }) {
  if (!filled(diagnosis)) return ['diagnosis.md 가 없습니다.'];
  if (!ROOT_CAUSE_RE.test(diagnosis)) return ['diagnosis.md 에 `Root cause: <X> because <Y>` 한 줄이 없습니다. Y는 증거로 본 원리여야 합니다.'];
  return [];
}

export function gateSolution(_state, { solution }) {
  if (!filled(solution)) return ['solution.md 가 없습니다.'];
  return SOLUTION_HEADINGS.filter((heading) => !hasSection(solution, heading)).map((heading) => `solution.md 에 \`## ${heading}\` 내용이 없습니다.`);
}

function gitProblems(state, git) {
  const problems = [];
  if (!git.git) return problems;
  if (git.headMoved) problems.push('실행 도중 커밋이 생겼습니다. 이 실행은 커밋하지 않습니다. 사람이 직접 커밋한 것이라면 `accept-head` 로 기준을 옮기세요.');
  const outside = outOfScope(git.changed, state.brief.scope);
  if (outside.length > 0) problems.push(`범위 밖 파일이 바뀌었습니다: ${outside.join(', ')}. 되돌리거나, 사람에게 범위를 넓혀도 되는지 물으세요.`);
  return problems;
}

export function gateFix(state, { fix, git }) {
  const problems = gitProblems(state, git);
  if (!filled(fix)) problems.push('fix.md 가 없습니다. 무엇을 왜 바꿨는지 적으세요.');
  if (git.git && git.changed.length === 0) problems.push('바뀐 파일이 없습니다.');
  return problems;
}

/** Problems that mean "not ready to judge yet" — they do not count as a failed attempt. */
export function verifyPreconditions(state, { verify, git }) {
  const problems = gitProblems(state, git);
  if (!filled(verify)) problems.push('verify.md 가 없습니다. verifier 가 판정을 써야 합니다.');
  else if (!VERDICT_RE.test(verify)) problems.push('verify.md 에 `VERDICT: PASS` 또는 `VERDICT: FAIL` 줄이 없습니다.');
  return problems;
}

/** The judgment itself: every check green, the verifier says PASS, and there is something to show for it. */
export function verifyFailures(state, { verify, checkResults, evidenceSinceFix }) {
  const failures = [];
  const red = checkResults.filter((result) => result.code !== 0);
  if (red.length > 0) failures.push(`실패한 검사: ${red.map((r) => `${r.name}(exit ${r.code})`).join(', ')}.`);
  if (verify.match(VERDICT_RE)?.[1] === 'FAIL') failures.push('verifier 판정이 FAIL 입니다.');
  const hasRepro = state.checks.some((check) => check.kind === 'repro');
  if (!hasRepro && evidenceSinceFix === 0) failures.push('재현 검사가 없는 실행인데 수정 뒤의 증거가 evidence/ 에 없습니다.');
  return failures;
}

export function gateRetro(_state, { retro }) {
  if (!filled(retro)) return ['retro.md 가 없습니다.'];
  return RETRO_HEADINGS.filter((heading) => !hasSection(retro, heading)).map((heading) => `retro.md 에 \`## ${heading}\` 내용이 없습니다.`);
}
