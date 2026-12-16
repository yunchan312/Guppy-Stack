import { spawnSync } from 'node:child_process';

const run = (args, timeoutMs = 90_000) => spawnSync('hc', args, { encoding: 'utf8', timeout: timeoutMs });

function parse(result) {
  try {
    return JSON.parse(result.stdout);
  } catch {
    return null;
  }
}

/** Children can only be started from inside a Herdr terminal. */
export function hcAvailable() {
  if (!process.env.HC_TERMINAL_ID) return false;
  return run(['--version'], 10_000).status === 0;
}

/** Every terminal hc knows, finished ones included. Empty when hc cannot be reached. */
export function listTerminals() {
  const result = run(['ls', '--all', '--json'], 15_000);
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
