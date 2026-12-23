import crypto from 'node:crypto';
import { splitSections } from './md.mjs';
import { SUMMARY, stageOfType } from './playbooks.mjs';
import { outOfScope } from './scope.mjs';

/**
 * Each gate is a pure function of the run state and the facts gathered for it.
 * It returns the list of problems that keep the stage from closing; an empty list passes.
 */

const filled = (value) => typeof value === 'string' && value.trim().length > 0;
/** The text under a `## heading`, up to the next `##` or the end. Empty when the section is missing or blank. */
export const sectionBody = (text, heading) => splitSections(text).sections.find((section) => section.heading === heading)?.body ?? '';
const hasSection = (text, heading) => sectionBody(text, heading).length > 0;

export const ROOT_CAUSE_RE = /^Root cause:\s*\S.*\sbecause\s+\S.*/im;
export const VERDICT_RE = /^VERDICT:\s*(PASS|FAIL)\b/m;
/** Only the verifier may also say it could not judge. */
const VERIFIER_VERDICT_RE = /^VERDICT:\s*(PASS|FAIL|BLOCKED)\b/m;
const verifierVerdict = (verify) => verify.match(VERIFIER_VERDICT_RE)?.[1] ?? '';
export const isBlocked = (verify) => verifierVerdict(verify) === 'BLOCKED';

const SUMMARY_MAX_LINES = 5;
const SUMMARY_MAX_CHARS = 140;
const PREMISE = '전제 재검토';
const blank = (heading) => `run.md 의 \`## ${heading}\` 절이 비어 있습니다.`;

/** Every listed `##` section of run.md is filled in. */
export function gateSections(doc, headings) {
  if (!filled(doc)) return ['run.md 가 없습니다. run.md 가 생기기 전에 시작한 실행이면 `halt` 하고 새로 시작하세요.'];
  return headings.filter((heading) => !hasSection(doc, heading)).map(blank);
}

/** People read the summary first, so its length is the one the script enforces. */
export function gateSummary(doc) {
  const lines = sectionBody(doc, SUMMARY).split('\n').filter((line) => line.trim());
  if (lines.length === 0) return [blank(SUMMARY)];
  const problems = [];
  if (lines.length > SUMMARY_MAX_LINES) problems.push(`\`## ${SUMMARY}\` 이 ${lines.length}줄입니다. ${SUMMARY_MAX_LINES}줄 이하로 줄이세요.`);
  const long = lines.filter((line) => [...line].length > SUMMARY_MAX_CHARS).length;
  if (long > 0) problems.push(`\`## ${SUMMARY}\` 에 ${SUMMARY_MAX_CHARS}자를 넘는 줄이 ${long}개 있습니다. 나머지는 다른 절로 옮기세요.`);
  return problems;
}

/** A verdict section says PASS or FAIL in one line a script can read. */
export const gateVerdict = (doc) => (VERDICT_RE.test(sectionBody(doc, '판정')) ? [] : ['run.md 의 `## 판정` 절에 `VERDICT: PASS` 또는 `VERDICT: FAIL` 줄이 없습니다.']);

/** What the premise section says now, so a later look can tell whether it was rewritten. */
export const premiseHash = (doc) => crypto.createHash('sha1').update(sectionBody(doc, PREMISE)).digest('hex');

/** After failures in a row the premise section has to be written, or rewritten, since the moment it was asked for. */
export function gatePremise(state, doc) {
  if (!(state.premiseRequiredSinceMs > 0)) return [];
  if (hasSection(doc, PREMISE) && premiseHash(doc) !== state.premiseHash) return [];
  return [`연달아 실패했습니다. 두 시도가 함께 기대던 전제와 그것을 직접 검증한 결과를 run.md 의 \`## ${PREMISE}\` 절에 새로 쓰세요 (없으면 절을 추가합니다).`];
}

/**
 * The brief gate of playbooks other than bug fix. `baseline` says how the checks must behave before any change:
 *   optional  nothing is required of them (investigation)
 *   accept    acceptance checks, if any, fail now and pass once the thing is built (making)
 *   green     at least one check, and all of them pass now, pinning the behavior (restructuring)
 */
export function gateBrief(state, spec, { redResults, skipRed }) {
  const problems = [];
  const { brief, checks } = state;
  if (!filled(brief.symptom)) problems.push('무엇을 하려는지가 비어 있습니다 (`brief --symptom`).');
  if (spec.scope && brief.scope.length === 0) problems.push('건드려도 되는 범위가 없습니다 (`brief --scope "src/**"`).');
  if (brief.done.length === 0) problems.push('완료 기준이 없습니다 (`brief --done "…"`).');
  const failing = (kind) => redResults.filter((result) => result.kind === kind && result.code !== 0);

  if (spec.baseline === 'green') {
    if (checks.length === 0) problems.push('동작을 고정할 검사가 없습니다. 지금 통과하는 검사를 하나 이상 넣으세요 (`check add --kind static --cmd "…"`). 구조를 바꾼 뒤에도 같은 검사가 통과해야 합니다.');
    const red = redResults.filter((result) => result.code !== 0);
    if (red.length > 0) problems.push(`바꾸기 전인데 실패하는 검사가 있습니다(${red.map((r) => r.name).join(', ')}). 동작을 고정하지 못합니다. 검사를 고치거나 빼세요.`);
  }
  if (spec.baseline === 'accept') {
    const accept = checks.filter((check) => check.kind === 'repro');
    const green = redResults.filter((result) => result.kind === 'repro' && result.code === 0);
    if (accept.length > 0 && green.length === accept.length && !skipRed) {
      problems.push(`완료 검사가 만들기 전인데 통과합니다(${green.map((r) => r.name).join(', ')}). 아직 없는 것을 확인하는 검사가 아닙니다. 검사를 고치거나 이유와 함께 \`next --skip-red "<이유>"\` 를 쓰세요.`);
    }
    if (failing('static').length > 0) problems.push(`정적 검사가 만들기 전부터 실패합니다(${failing('static').map((r) => r.name).join(', ')}). 검사를 좁히거나 빼세요.`);
  }
  return problems;
}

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

export function gateHypotheses(state, doc) {
  const problems = [];
  const complete = state.hypotheses.filter((h) => filled(h.claim) && filled(h.predict) && filled(h.check));
  if (complete.length === 0) problems.push('가설이 없습니다. 주장, 맞다면 보일 것, 확인 방법을 모두 채운 가설이 하나 이상 필요합니다 (`hyp add`).');
  const incomplete = state.hypotheses.filter((h) => !(filled(h.claim) && filled(h.predict) && filled(h.check)));
  if (incomplete.length > 0) problems.push(`예측이나 확인 방법이 빈 가설이 있습니다: ${incomplete.map((h) => h.id).join(', ')}.`);

  if (state.premiseRequiredSinceMs > 0) {
    problems.push(...gatePremise(state, doc));
    const fresh = state.hypotheses.filter((h) => h.createdMs > state.premiseRequiredSinceMs && h.status === 'open');
    if (fresh.length === 0) problems.push('전제를 다시 본 뒤의 새 가설이 없습니다 (`hyp add`).');
  }
  return problems;
}

export function gateJudged(state, need = ['adopted']) {
  const problems = [];
  if (state.hypotheses.length === 0) problems.push('가설이나 질문이 없습니다 (`hyp add`).');
  const open = state.hypotheses.filter((h) => h.status === 'open');
  if (open.length > 0) problems.push(`아직 결과가 없는 가설: ${open.map((h) => h.id).join(', ')} (\`hyp set <id> --status …\`).`);
  const noEvidence = state.hypotheses.filter((h) => h.status !== 'open' && !filled(h.evidence));
  if (noEvidence.length > 0) problems.push(`증거 없이 판정한 가설: ${noEvidence.map((h) => h.id).join(', ')}.`);
  if (need.length > 0 && !state.hypotheses.some((h) => need.includes(h.status))) {
    problems.push('채택된 가설이 없습니다. 가설을 더 세우려면 `back --to hypotheses --reason "…"`, 더 갈 수 없으면 `halt --reason "…"`.');
  }
  return problems;
}

export function gateDiagnosis(doc, heading) {
  const missing = gateSections(doc, [heading]);
  if (missing.length > 0) return missing;
  return ROOT_CAUSE_RE.test(sectionBody(doc, heading)) ? [] : [`run.md 의 \`## ${heading}\` 절에 \`Root cause: <X> because <Y>\` 한 줄이 없습니다. Y는 증거로 본 원리여야 합니다.`];
}

/** What the run changed: the working tree, plus its own commits in playbooks that are allowed to commit. */
export const changedFiles = (git, allowCommit) => (allowCommit ? [...new Set([...git.changed, ...(git.committed ?? [])])].sort() : git.changed);

function gitProblems(state, git, allowCommit = false) {
  const problems = [];
  if (!git.git) return problems;
  if (git.headMoved && !allowCommit) problems.push('실행 도중 커밋이 생겼습니다. 이 실행은 커밋하지 않습니다. 사람이 직접 커밋한 것이라면 `accept-head` 로 기준을 옮기세요.');
  const outside = outOfScope(changedFiles(git, allowCommit), state.brief.scope);
  if (outside.length > 0) problems.push(`범위 밖 파일이 바뀌었습니다: ${outside.join(', ')}. 되돌리거나, 사람에게 범위를 넓혀도 되는지 물으세요.`);
  return problems;
}

export function gateChanges(state, { doc, heading, git, allowCommit = false }) {
  const problems = gitProblems(state, git, allowCommit);
  problems.push(...gateSections(doc, [heading]));
  // A person may have committed the run's change and moved the baseline past it (`accept-head`).
  if (git.git && !state.baseline?.acceptedCommit && changedFiles(git, allowCommit).length === 0) problems.push('바뀐 파일이 없습니다.');
  return problems;
}

/** A read-only stage must leave the work folder as it found it. */
export function gateUntouched(git) {
  if (!git.git) return [];
  const touched = changedFiles(git, true);
  return touched.length > 0 || git.headMoved ? [`읽기만 하는 실행인데 작업 폴더가 바뀌었습니다: ${touched.join(', ') || '커밋 발생'}. 되돌리세요.`] : [];
}

/** A verdict covers the code as it was when the build stage closed. `changed` lists the files that differ from it now. */
export function gateBuiltUnchanged(state, changed) {
  if (changed.length === 0) return [];
  const { retryTo } = stageOfType(state, 'verify').gate;
  return [`구현을 닫은 뒤 파일이 바뀌었습니다: ${changed.join(', ')}. 확인하지 않은 내용입니다. \`back --to ${retryTo} --reason "…"\` 으로 돌아가 구현을 다시 닫고 verifier 를 새로 띄우세요. 검사가 만드는 파일이면 \`.gitignore\` 에 넣거나 범위에서 빼세요.`];
}

/** Problems that mean "not ready to judge yet" — they do not count as a failed attempt. `verdictFile` is where the verdict is kept now. */
export function verifyPreconditions(state, { verify, git, allowCommit = false, changedAfterBuild = [], verdictFile = 'verify.md' }) {
  const problems = [...gitProblems(state, git, allowCommit), ...gateBuiltUnchanged(state, changedAfterBuild)];
  const verdict = verifierVerdict(verify);
  if (!filled(verify)) problems.push('verify.md 가 없습니다. verifier 가 판정을 써야 합니다.');
  else if (!verdict) problems.push('verify.md 에 `VERDICT: PASS`, `VERDICT: FAIL`, `VERDICT: BLOCKED` 중 한 줄이 없습니다.');
  else if (isBlocked(verify)) problems.push(`verifier 판정이 BLOCKED 입니다. 환경 때문에 확인하지 못했고 실패로 세지 않습니다. 판정은 ${verdictFile} 로 치웠습니다. 거기 적힌 막힌 것을 풀고 verifier 를 새로 띄우거나, 사람이 필요하면 \`pause --reason "…"\` 으로 멈추세요.`);
  return problems;
}

/** The judgment itself: every check green, the verifier says PASS, and there is something to show for it. */
export function verifyFailures(state, { verify, checkResults, evidenceSinceFix, evidenceWithoutRepro = true }) {
  const failures = [];
  const red = checkResults.filter((result) => result.code !== 0);
  if (red.length > 0) failures.push(`실패한 검사: ${red.map((r) => `${r.name}(exit ${r.code})`).join(', ')}.`);
  if (verifierVerdict(verify) === 'FAIL') failures.push('verifier 판정이 FAIL 입니다.');
  const hasRepro = state.checks.some((check) => check.kind === 'repro');
  if (evidenceWithoutRepro && !hasRepro && evidenceSinceFix === 0) failures.push('명령으로 확인하는 검사가 없는 실행인데 변경 뒤의 증거가 evidence/ 에 없습니다.');
  return failures;
}
