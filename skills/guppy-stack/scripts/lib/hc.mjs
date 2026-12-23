import { spawnSync } from 'node:child_process';

const run = (args, timeoutMs = 90_000) => spawnSync('hc', args, { encoding: 'utf8', timeout: timeoutMs });

function parse(result) {
  try {
    return JSON.parse(result.stdout);
  } catch {
    return null;
  }
}

/** Why this session cannot start children, or null when it can. Children are Herdr terminals, started from inside one. */
export function herdrProblem() {
  if (run(['--version'], 10_000).status !== 0) return '`hc` 를 실행하지 못했습니다. herdr-core 를 설치하세요.';
  if (!process.env.HC_TERMINAL_ID) return 'Herdr 터미널 안이 아닙니다(`HC_TERMINAL_ID` 없음). Herdr 에서 연 터미널의 세션에서 다시 실행하세요.';
  return null;
}

/** Every terminal hc knows, finished ones included. Empty when hc cannot be reached. */
export function listTerminals(timeoutMs = 15_000) {
  const result = run(['ls', '--all', '--json'], timeoutMs);
  if (result.status !== 0) return [];
  return parse(result)?.terminals ?? [];
}

export function spawnTerminal({ name, cwd, labels, argv, firstMessage }) {
  const labelArgs = Object.entries(labels).flatMap(([key, value]) => ['--label', `${key}=${value}`]);
  const result = run(['run', '--bg', '--json', '--name', name, '--cwd', cwd, ...labelArgs, ...argv, firstMessage]);
  const info = parse(result);
  if (result.status !== 0 || !info?.address) {
    throw new Error(`hc run 실패 (exit ${result.status}): ${(result.stderr || result.stdout || '').trim().slice(0, 400)}`);
  }
  return info;
}

export const killTerminal = (address) => run(['kill', address], 15_000).status === 0;

export const isLive = (terminal) => Boolean(terminal) && terminal.state !== 'finished';

/**
 * Give a fresh agent a moment, then say whether it is stuck on a prompt
 * (a folder trust question, a permission request). Returns null when it is working.
 */
export function blockedReason(address, settleSeconds = 8) {
  const waited = parse(run(['wait', address, '--timeout', String(settleSeconds), '--json'], (settleSeconds + 10) * 1000));
  if (waited?.status !== 'blocked') return null;
  const status = parse(run(['get', address, '--json'], 15_000))?.status;
  return status?.msg || status?.kind || 'blocked';
}
