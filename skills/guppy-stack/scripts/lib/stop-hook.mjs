import fs from 'node:fs';
import { listTerminals } from './hc.mjs';
import { activeRunDir, loadRun, saveRun, stageLabel, withLog } from './state.mjs';

/** hooks.json gives the whole hook 10 seconds. */
const HC_TIMEOUT_MS = 3_000;

/** Names of this run's children that Herdr says are working. Empty when hc cannot be reached. */
function workingChildren(state) {
  if (state.children.length === 0) return [];
  const working = new Set(listTerminals(HC_TIMEOUT_MS).filter(({ status }) => status === 'working').map(({ address }) => address));
  return state.children.filter(({ address }) => working.has(address)).map(({ name }) => name);
}

function whatToDo(working) {
  if (working.length === 0) return '계속 진행해서 회고까지 마치세요.';
  const wait = working.length === 1 ? `hc wait ${working[0]}` : 'hc wait --children all';
  return `하위 에이전트가 아직 일하고 있습니다: ${working.join(', ')}. \`${wait}\` 로 기다린 뒤 보고 파일을 읽고 이어 가세요.`;
}

/** The decision, separated from stdin, stdout and hc so it can be tested. `working` names the children still at work. */
export function decideStop(input, state, working = []) {
  if (!state || state.status !== 'running') return { block: false };
  // Claude Code and Codex set this when they are already continuing because of a Stop hook. Nudge once, never loop.
  if (input.stop_hook_active) return { block: false, log: '정지 허용 — 이미 한 번 막았음' };
  return {
    block: true,
    reason: [
      `guppy-stack 실행 ${state.id} 이(가) 「${stageLabel(state, state.stage)}」 단계에서 끝나지 않았습니다.`,
      whatToDo(working),
      '더 갈 수 없으면 어디서 왜 막혔는지 적어 `guppy halt --reason "…"`,',
      '사람의 답이 필요하면 `guppy pause --reason "…"` 을 실행한 뒤 멈추세요.',
    ].join(' '),
  };
}

/**
 * Stop hook entry. It only acts for the session that started a run, and it fails open:
 * any error here must never keep an unrelated session from stopping.
 */
export function stopHook() {
  try {
    const input = JSON.parse(fs.readFileSync(0, 'utf8') || '{}');
    const dir = activeRunDir(input.session_id);
    if (!dir) return undefined;
    const state = loadRun(dir);
    const decision = decideStop(input, state);
    if (decision.log) saveRun(dir, withLog(state, decision.log));
    if (decision.block) process.stdout.write(JSON.stringify({ decision: 'block', reason: decideStop(input, state, workingChildren(state)).reason }));
  } catch {
    // fail open
  }
  return undefined;
}
