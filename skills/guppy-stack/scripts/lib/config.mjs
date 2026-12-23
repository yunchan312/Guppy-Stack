import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { guppyHome } from './state.mjs';

/**
 * What differs from one user to the next lives in `<guppy home>/config.json`: how each role is started,
 * where the knowledge base is, and what looks at a screen. There are no defaults. `knowledgeBase` and
 * `screenCheck` may be null, but they have to be written down, so that not having one is a decision.
 */
export const ROLES = ['investigator', 'fixer', 'verifier'];

export const configPath = () => path.join(guppyHome(), 'config.json');
export const expandHome = (value) => (value === '~' || value.startsWith('~/') ? path.join(os.homedir(), value.slice(1)) : value);

const isRecord = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const isText = (value) => typeof value === 'string' && value.trim() !== '';

function roleProblems(roles) {
  if (!isRecord(roles)) return ['`roles` 가 없습니다. 역할마다 `{ "argv": [...] }` 를 적으세요.'];
  return ROLES.filter((role) => !(Array.isArray(roles[role]?.argv) && roles[role].argv.length > 0 && roles[role].argv.every(isText))).map(
    (role) => `\`roles.${role}.argv\` 는 실행 명령을 낱말별로 적은 배열이어야 합니다.`,
  );
}

/** `null` is a valid answer; a missing key is not. */
function optionalRecordProblems(config, key, required, optional, meaning) {
  if (!(key in config)) return [`\`${key}\` 가 없습니다. ${meaning} 없으면 \`null\` 을 적으세요.`];
  const value = config[key];
  if (value === null) return [];
  if (!isRecord(value)) return [`\`${key}\` 는 객체이거나 \`null\` 이어야 합니다.`];
  return [
    ...required.filter((field) => !isText(value[field])).map((field) => `\`${key}.${field}\` 가 필요합니다.`),
    ...optional.filter((field) => field in value && !isText(value[field])).map((field) => `\`${key}.${field}\` 는 비어 있지 않은 글이어야 합니다.`),
  ];
}

/** Everything wrong with a parsed config, in the user's words. Empty when it can be used. */
export function configProblems(config) {
  if (!isRecord(config)) return ['설정은 JSON 객체여야 합니다.'];
  const timeout = config.checkTimeoutSeconds;
  return [
    ...roleProblems(config.roles),
    ...optionalRecordProblems(config, 'knowledgeBase', ['path', 'rules'], ['styleDocs'], '회고에서 나온 것을 기록할 지식베이스 폴더입니다.'),
    ...optionalRecordProblems(config, 'screenCheck', ['tool'], ['skill'], '화면을 직접 확인할 때 쓰는 도구입니다.'),
    ...(timeout === undefined || (Number.isFinite(timeout) && timeout > 0) ? [] : ['`checkTimeoutSeconds` 는 0보다 큰 수여야 합니다.']),
  ];
}

/** The config file as written, or null when there is none. Throws when it is not JSON. */
export function readConfig() {
  let text;
  try {
    text = fs.readFileSync(configPath(), 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw new Error(`${configPath()} 을(를) 읽지 못했습니다: ${error.message}`);
  }
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new Error(`${configPath()} 이(가) JSON 이 아닙니다: ${error.message}`);
  }
}

/** The config, or an error that says what to fix. */
export function loadConfig() {
  const config = readConfig();
  if (config === null) throw new Error(`설정 파일이 없습니다: ${configPath()}. \`guppy setup\` 으로 만든 뒤 값을 채우세요.`);
  const problems = configProblems(config);
  if (problems.length > 0) throw new Error(`설정 파일(${configPath()})을 고쳐야 합니다.\n- ${problems.join('\n- ')}`);
  return config;
}

/** The knowledge base with absolute paths, or null when the user has none. `rules` and `styleDocs` are relative to `path`. */
export function knowledgeBaseOf(config) {
  const base = config.knowledgeBase;
  if (!base) return null;
  const root = path.resolve(expandHome(base.path));
  const inside = (relative) => path.resolve(root, expandHome(relative));
  return { path: root, rules: inside(base.rules), styleDocs: base.styleDocs ? inside(base.styleDocs) : null };
}

/** One line a sub-agent can act on. */
export function screenCheckLine(config) {
  const check = config.screenCheck;
  if (!check) return '없음. 화면은 열어 보지 않고, 확인하지 못한 것으로 보고한다.';
  return check.skill ? `${check.tool} (\`${check.skill}\` 스킬)` : check.tool;
}
