import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const isRecord = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

/** The folder and every folder above it. */
function withParents(folder) {
  const parent = path.dirname(folder);
  return parent === folder ? [folder] : [folder, ...withParents(parent)];
}

/**
 * Whether Claude Code will start in `cwd` without asking to trust the folder. Trusting a folder covers those below it.
 * Null when it cannot be known: no role runs `claude`, or its config is missing, unreadable, or shaped differently.
 * That file is internal to Claude Code and holds private data, so only the trust flags are looked at and no error is passed on.
 */
export function folderTrust(cwd, loadRoles) {
  try {
    const runsClaude = Object.values(loadRoles()).some((role) => path.basename(role.argv[0]) === 'claude');
    if (!runsClaude) return null;
    const file = path.join(process.env.CLAUDE_CONFIG_DIR || os.homedir(), '.claude.json');
    const { projects } = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!isRecord(projects)) return null;
    return withParents(fs.realpathSync(cwd)).some((folder) => projects[folder]?.hasTrustDialogAccepted === true);
  } catch {
    return null;
  }
}
