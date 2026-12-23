import fs from 'node:fs';
import { activeRunDir, loadRun, saveRun, stageLabel, withLog } from './state.mjs';

/** The decision, separated from stdin and stdout so it can be tested. */
export function decideStop(input, state) {
  if (!state || state.status !== 'running') return { block: false };
  // Claude Code and Codex set this when they are already continuing because of a Stop hook. Nudge once, never loop.
  if (input.stop_hook_active) return { block: false, log: '정지 허용 — 이미 한 번 막았음' };
  return {
    block: true,
    reason: [
      `guppy-stack 실행 ${state.id} 이(가) 「${stageLabel(state, state.stage)}」 단계에서 끝나지 않았습니다.`,
      '계속 진행해서 회고까지 마치세요. 더 갈 수 없으면 어디서 왜 막혔는지 적어 `guppy halt --reason "…"`,',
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
    if (decision.block) process.stdout.write(JSON.stringify({ decision: 'block', reason: decision.reason }));
  } catch {
    // fail open
  }
  return undefined;
}
