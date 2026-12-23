/**
 * A playbook is the list of stages a run goes through and the condition that closes each one.
 * Adding a playbook means adding an entry here and a `playbooks/<key>.md` the orchestrator follows.
 *
 * Gate types (see gates.mjs and advance.mjs):
 *   brief      the goal is written down and the checks behave as expected before any change
 *   hypotheses every hypothesis or question has a prediction and a way to check it
 *   judged     every hypothesis or question has a verdict with evidence
 *   rootCause  the section holds a `Root cause: X because Y` line
 *   sections   every listed `##` section of run.md is filled in (`summary` also checks the length of `## 요약`)
 *   changes    the section says what changed; files changed, all inside the scope, and nothing was committed (unless allowed)
 *   verify     every check exits 0 and the verifier wrote VERDICT: PASS
 */

/** The section people read first. */
export const SUMMARY = '요약';
const DECISION = ['고른 안', '기각한 안', '되돌릴 조건'];
/** Where a retrospective lists what the knowledge base should take in. Runs without a knowledge base do not have it. */
export const KNOWLEDGE = '지식베이스';
const SESSION_KNOWLEDGE = '지식베이스에 넣을 것';
/** What those sections were called before the knowledge base became a setting. */
const LEGACY_HEADINGS = { [KNOWLEDGE]: 'BrainClone', [SESSION_KNOWLEDGE]: 'BrainClone 에 넣을 것' };
const RETRO_TAIL = ['예상과 어긋난 점', '다음에 구조로 고칠 것', 'guppy-stack 개선 제안', KNOWLEDGE];
const retro = (first) => ({ key: 'retro', label: '회고', gate: { type: 'sections', headings: [first, ...RETRO_TAIL], summary: true } });

/** Shared by the flush playbook and by the session retrospective, which ends in a flush. */
const FLUSH_STAGES = [
  { key: 'collect', label: 'report 읽기', gate: { type: 'sections', headings: ['읽은 report', '새로 넣을 것', '정리할 것', '기록하지 않는 것'] } },
  { key: 'plan', label: '기록 계획', gate: { type: 'sections', headings: ['쓸 곳', '정리 방법', '상한과 순서'] } },
  { key: 'write', label: '기록', gate: { type: 'changes', headings: ['바꾼 것'] } },
  { key: 'verify', label: '규칙 대조', gate: { type: 'verify', retryTo: 'write', premiseTo: 'plan', evidenceWithoutRepro: false } },
  { key: 'retro', label: '회고', gate: { type: 'sections', headings: ['기록한 것과 버린 것', '예상과 어긋난 점', 'guppy-stack 개선 제안'], summary: true } },
];

export const PLAYBOOKS = {
  fix: {
    key: 'fix',
    label: '버그 수정',
    aliases: ['버그', '버그수정', '수정', 'bug', 'fix'],
    when: '원인을 모르는 고장을 고친다.',
    owns: '원인. 증상이 드러난 곳이 아니라 처음 잘못된 곳을 고친다.',
    stages: [
      { key: 'goal', label: '목표 정리', gate: { type: 'brief', scope: true, baseline: 'red' } },
      { key: 'hypotheses', label: '가설 수립', gate: { type: 'hypotheses' } },
      { key: 'investigate', label: '가설 검증', gate: { type: 'judged', need: ['adopted'] } },
      { key: 'diagnosis', label: '진단 보고', gate: { type: 'rootCause', headings: ['진단'] } },
      { key: 'solution', label: '해결 방법 탐색', gate: { type: 'sections', headings: DECISION } },
      { key: 'fix', label: '수정', gate: { type: 'changes', headings: ['바꾼 것'] } },
      { key: 'verify', label: '재검증', gate: { type: 'verify', retryTo: 'fix', premiseTo: 'hypotheses', evidenceWithoutRepro: true } },
      retro('맞은 가설과 틀린 가설'),
    ],
  },

  investigate: {
    key: 'investigate',
    label: '조사만',
    aliases: ['조사', '조사만', '분석', '원인파악', 'investigate'],
    when: '원인이나 동작 방식을 알아내서 보고한다. 아무것도 고치지 않는다.',
    owns: '답. 인용이 붙은 결론을 내고, 작업 폴더는 건드리지 않는다.',
    stages: [
      { key: 'goal', label: '질문 정리', gate: { type: 'brief', scope: false, baseline: 'optional' } },
      { key: 'hypotheses', label: '가설·질문 수립', gate: { type: 'hypotheses' } },
      { key: 'investigate', label: '조사', gate: { type: 'judged', need: [] } },
      { key: 'report', label: '결론 보고', gate: { type: 'sections', headings: ['결론', '근거', '확인하지 못한 것'], summary: true, noChanges: true } },
      retro('맞은 가설과 틀린 가설'),
    ],
  },

  verify: {
    key: 'verify',
    label: '검증하기',
    aliases: ['검증', '검증하기', '확인', '확인하기', 'verify', 'check'],
    when: '이미 있는 것(변경, 기능, 주장, PR)이 정말 되는지 판정한다. 아무것도 고치지 않는다.',
    owns: '판정. 된다고 믿을 근거가 아니라 안 되는 경우를 찾고, 본 것만으로 판정한다.',
    stages: [
      { key: 'goal', label: '대상 정리', gate: { type: 'brief', scope: false, baseline: 'optional' } },
      { key: 'hypotheses', label: '검증 항목 수립', gate: { type: 'hypotheses' } },
      { key: 'investigate', label: '검증', gate: { type: 'judged', need: [] } },
      { key: 'report', label: '판정 보고', gate: { type: 'sections', headings: ['판정', '근거', '확인하지 못한 것'], summary: true, noChanges: true, verdict: true } },
      retro('맞은 예상과 틀린 예상'),
    ],
  },

  improve: {
    key: 'improve',
    label: '개선제안',
    aliases: ['개선제안', '개선', '개선하기', '개선점', 'improve'],
    when: '위키에 쌓인 회고를 읽고, 대상(프로젝트나 guppy-stack 자체)에 대해 지금도 의미 있는 개선점을 추려 제안한다. 아무것도 고치지 않는다.',
    owns: '추림. 많이 내는 것이 아니라, 지금도 유효하고 되풀이된 것을 골라 근거와 함께 낸다.',
    stages: [
      { key: 'collect', label: '위키 읽기', gate: { type: 'sections', headings: ['읽은 실행', '후보'] } },
      { key: 'hypotheses', label: '유효성 항목 수립', gate: { type: 'hypotheses' } },
      { key: 'investigate', label: '유효성 확인', gate: { type: 'judged', need: [] } },
      { key: 'report', label: '제안 보고', gate: { type: 'sections', headings: ['제안', '버린 후보', '이미 해결된 것'], summary: true, noChanges: true } },
      retro('맞은 판단과 틀린 판단'),
    ],
  },

  make: {
    key: 'make',
    label: '만들기',
    aliases: ['만들기', '기능', '구현', '추가', 'make', 'feature'],
    when: '없는 것을 새로 만든다. 기능, 화면, 문서, 그림.',
    owns: '설계. 무엇을 왜 이렇게 만드는지 정하고, 완료 기준으로 확인한다.',
    stages: [
      { key: 'goal', label: '요구 정리', gate: { type: 'brief', scope: true, baseline: 'accept' } },
      { key: 'design', label: '설계', gate: { type: 'sections', headings: DECISION } },
      { key: 'build', label: '구현', gate: { type: 'changes', headings: ['바꾼 것'] } },
      { key: 'verify', label: '확인', gate: { type: 'verify', retryTo: 'build', premiseTo: 'design', evidenceWithoutRepro: true } },
      retro('맞은 판단과 틀린 판단'),
    ],
  },

  refactor: {
    key: 'refactor',
    label: '구조 변경',
    aliases: ['구조', '구조변경', '리팩터링', '리팩토링', 'refactor'],
    when: '동작은 그대로 두고 구조만 바꾼다.',
    owns: '계약. 구조는 바뀌고 동작은 바뀌지 않는다.',
    stages: [
      { key: 'goal', label: '목표 정리와 동작 고정', gate: { type: 'brief', scope: true, baseline: 'green' } },
      { key: 'design', label: '목표 구조', gate: { type: 'sections', headings: ['지금 구조의 문제', ...DECISION] } },
      { key: 'change', label: '구조 변경', gate: { type: 'changes', headings: ['바꾼 것'] } },
      { key: 'verify', label: '동작 불변 확인', gate: { type: 'verify', retryTo: 'change', premiseTo: 'design', evidenceWithoutRepro: false } },
      retro('맞은 판단과 틀린 판단'),
    ],
  },

  flush: {
    key: 'flush',
    label: '지식베이스 Flush',
    aliases: ['flush', '플러시', '지식베이스', '지식베이스 flush'],
    when: 'report 들을 읽고 지식베이스를 최신으로 맞춘다. 낡았거나 바뀐 것을 정리하고 새 정보를 넣는다.',
    owns: '기록의 정확성. report 에 실제로 있는 것만, 지식베이스의 규칙대로 쓴다.',
    needsKnowledge: true,
    defaultScope: ['**'],
    allowCommit: true,
    stages: FLUSH_STAGES,
  },

  session: {
    key: 'session',
    label: '이 세션 회고',
    aliases: ['세션', '세션회고', '세션 회고', '이 세션 회고', 'session'],
    when: '지금 대화 전체를 보고 guppy-stack 개선안과 지식베이스에 넣을 것을 report 로 만든 뒤, 이어서 지식베이스 Flush 를 한다.',
    owns: '정직한 기록. 잘 안 된 것을 빼지 않는다.',
    needsKnowledge: true,
    defaultScope: ['**'],
    allowCommit: true,
    stages: [
      { key: 'review', label: '세션 훑기', gate: { type: 'sections', headings: ['한 일', '사용자가 바로잡은 것', '막히거나 되돌아간 곳'] } },
      { key: 'session-report', label: '세션 report', gate: { type: 'sections', headings: ['세션이 남긴 guppy-stack 개선 제안', SESSION_KNOWLEDGE] } },
      ...FLUSH_STAGES,
    ],
  },
};

export const DEFAULT_PLAYBOOK = 'fix';

/** Accepts a key or any alias, ignoring case and spaces. */
export function findPlaybook(name) {
  if (!name) return null;
  const wanted = String(name).toLowerCase().replace(/\s+/g, '');
  return Object.values(PLAYBOOKS).find((playbook) => [playbook.key, ...playbook.aliases].some((alias) => alias.toLowerCase().replace(/\s+/g, '') === wanted)) ?? null;
}

/**
 * The playbook with the sections a run really has. `knowledge` says whether the run has a knowledge base:
 * true keeps the sections as defined, false drops the retrospective's knowledge section, and undefined
 * (a run from before this was a setting) keeps the names those sections had then.
 * An unknown key is a bug-fix run: runs started before playbooks existed were all bug fixes.
 */
export function playbookFor(key, knowledge) {
  const base = PLAYBOOKS[key] ?? PLAYBOOKS[DEFAULT_PLAYBOOK];
  if (knowledge === true) return base;
  const rewrite = knowledge === false ? (heading) => (heading === KNOWLEDGE ? [] : [heading]) : (heading) => [LEGACY_HEADINGS[heading] ?? heading];
  const stages = base.stages.map((stage) => (stage.gate.headings ? { ...stage, gate: { ...stage.gate, headings: stage.gate.headings.flatMap(rewrite) } } : stage));
  return { ...base, stages };
}

export const playbookOf = (state) => playbookFor(state.playbook, state.knowledge);

/** Every `##` heading of a run's document, top to bottom: the summary, then what each stage has to fill in. */
export const headingsOf = (playbook) => [SUMMARY, ...playbook.stages.flatMap((stage) => stage.gate.headings ?? [])];

export const stageSpec = (state, key) => playbookOf(state).stages.find((stage) => stage.key === key) ?? null;

export const stageKeys = (state) => playbookOf(state).stages.map((stage) => stage.key);
export const stageLabel = (state, key) => stageSpec(state, key)?.label ?? key;
/** The stage whose gate is of the given type, e.g. the one that changes files. */
export const stageOfType = (state, type) => playbookOf(state).stages.find((stage) => stage.gate.type === type) ?? null;
