# guppy-stack

guppy의 개인 하네스다. Claude Code에서 `/guppy-stack <시킬 일>` 을 입력하면 그 세션이 오케스트레이터가 되어 시킬 일에 맞는 playbook을 고르고, Herdr에 하위 에이전트를 띄워 그 playbook의 단계를 끝까지 밟은 뒤 멈춘다. 단계가 끝날 때마다 HTML 보고서 하나가 갱신된다. 모든 playbook은 회고로 끝난다.

## playbook

| playbook | 고르는 때 | 단계 |
| --- | --- | --- |
| `investigate` 조사만 | 원인이나 동작 방식을 알아내 보고한다. 고치지 않는다 | 질문 정리 → 가설·질문 수립 → 조사 → 결론 보고 → 회고 |
| `verify` 검증하기 | 이미 있는 것이 정말 되는지 판정한다. 고치지 않는다 | 대상 정리 → 검증 항목 수립 → 검증 → 판정 보고 → 회고 |
| `improve` 개선제안 | 위키에 쌓인 회고를 읽고 프로젝트나 guppy-stack 자체의 개선점을 추려 제안한다. 고치지 않는다 | 위키 읽기 → 유효성 항목 수립 → 유효성 확인 → 제안 보고 → 회고 |
| `make` 만들기 | 없는 것을 새로 만든다 | 요구 정리 → 설계 → 구현 → 확인 → 회고 |
| `fix` 버그 수정 | 원인을 모르는 고장을 고친다 | 목표 정리 → 가설 수립 → 가설 검증 → 진단 보고 → 해결 방법 탐색 → 수정 → 재검증 → 회고 |
| `refactor` 구조 변경 | 동작은 그대로 두고 구조만 바꾼다 | 목표 정리와 동작 고정 → 목표 구조 → 구조 변경 → 동작 불변 확인 → 회고 |
| `flush` BrainClone Flush | report들을 읽고 BrainClone에서 낡은 것을 정리하고 새 정보를 넣는다 | report 읽기 → 기록 계획 → 기록 → 규칙 대조 → 회고 |
| `session` 이 세션 회고 | 지금 대화를 보고 guppy-stack 개선안과 BrainClone에 넣을 것을 report로 만든 뒤 Flush까지 한다 | 세션 훑기 → 세션 report → (Flush의 다섯 단계) |

오케스트레이터가 시킬 일을 보고 고르고, 고른 것과 이유를 한 줄로 알린 뒤 진행한다. 앞에 종류를 적으면 그대로 따른다(`/guppy-stack 조사: …`, `/guppy-stack 검증: …`, `/guppy-stack 개선제안: INOS`, `/guppy-stack flush`, `/guppy-stack 세션 회고`). 망설여지면 좁은 쪽을 고른다. 첫 단계를 닫기 전에는 바꿀 수 있다.

단계와 통과 조건은 `scripts/lib/playbooks.mjs` 에, 오케스트레이터가 따르는 절차는 `playbooks/<이름>.md` 에 있다. playbook을 더하려면 두 곳에 하나씩 더한다.

통과 조건은 스크립트가 검사한다. 예를 들어 버그 수정은 재현 검사가 수정 전에 실패해야 하고, 구조 변경은 고정한 검사가 바꾸기 전과 뒤에 모두 통과해야 하고, 조사와 검증은 작업 폴더가 바뀌면 닫히지 않고, 검증은 `VERDICT: PASS|FAIL` 줄이 있어야 닫힌다. 확인이 한 번 실패하면 바꾸는 단계로 돌아가고, 연속 두 번 실패하면 그 앞의 판단 단계(가설, 설계, 계획)로 돌아가 전제부터 다시 검증한다. 네 번 실패하면 중단한다.

커밋, 푸시, PR은 하지 않는다. 예외로 `flush` 와 `session` 은 BrainClone의 규칙대로 BrainClone 저장소에만 커밋한다. 푸시는 하지 않는다.

회고는 쌓여서 다시 읽힌다. `## 다음에 구조로 고칠 것` 과 `## guppy-stack 개선 제안` 은 `improve` 가 위키에서 모아 읽고, 지금도 유효한지 확인한 뒤 순위를 매겨 제안한다. 반영은 `fix`, `make`, `refactor` 로 따로 돌린다.

회고의 `## BrainClone` 절에는 기록할 후보만 적는다. 실제 기록은 `flush` 가 끝난 실행들의 report를 읽고 한꺼번에 한다(`guppy.mjs reports` 가 아직 읽지 않은 실행을 보여 준다).

## 실행 문서와 보고서

오케스트레이터가 쓰는 문서는 실행마다 `~/.guppy/runs/<id>/run.md` 하나다. `init` 이 playbook의 절 제목을 넣어 만들고, 단계마다 해당하는 절을 채운다. 통과 조건은 이 파일의 절을 검사한다. 맨 위 `## 요약` 은 5줄 이하, 한 줄 140자 이하여야 닫힌다.

`report.html` 은 요약을 맨 위에 보여 주고 나머지는 접어 둔다. 실행 중에는 지금 단계에 해당하는 구역만 열려 있다.

`run.md` 가 생기기 전(0.3.0 이하)의 실행도 보고서와 위키는 그대로 만들어진다. 진행 중이던 것은 이어서 닫을 수 없으니 `halt` 하고 새로 시작한다.

## 위키

실행 기록은 HTML 보고서와 함께 마크다운 위키로도 남는다. 사람은 보고서를 보고, 나중의 에이전트는 위키를 읽는다.

```
~/.guppy/wiki/
  index.md         모든 실행. 최신순, 한 줄씩 (시작, playbook, 상태, 판정, 목표, 요약, 작업 폴더)
  runs/<id>.md     실행 하나가 한 쪽. front matter(요약 한 줄, 찾을 낱말) + run.md 그대로 + 가설, 검사, 원본 경로
  proposals.md     위키 전체에서 모은 "guppy-stack 개선 제안" 절 모음 + 지난 개선제안의 판단
  targets/<폴더>.md 작업 폴더별로 회고가 남긴 개선점 + 지난 개선제안의 판단
```

- 명령마다 스크립트가 실행 폴더에서 다시 만든다. 손으로 고치면 덮어쓰인다. `guppy.mjs wiki` 는 전부 다시 만든다.
- 새 실행을 시작하면 `init` 이 같은 작업 폴더의 과거 실행 쪽을 `related` 로 알려 주고, 오케스트레이터가 먼저 읽는다.

## 구성

```
.claude-plugin/        플러그인과 마켓플레이스 선언
hooks/hooks.json       Stop hook: 실행이 끝나지 않았으면 정지를 한 번 막는다
skills/guppy-stack/
  SKILL.md             진입 스킬. playbook 고르기와 모든 playbook 에 공통인 규칙
  playbooks/           playbook 별 절차 문서 여덟 개
  roles/               하위 에이전트가 읽는 역할 문서 (common, investigator, fixer, verifier)
  principles/          원칙 28개. 24개는 pstack에서 가져와 10개를 고쳤고 4개는 직접 추가
  scripts/guppy.mjs    실행 상태, 단계 통과 판정, 보고서 생성, 하위 에이전트 시작
  config.json          역할별 실행 명령과 모델
tests/                 node --test
evals/                 평가 과제와 측정 기록
```

지휘는 모델이 하고 판정은 스크립트가 한다. 가설을 몇 개 세울지, 에이전트를 몇 개 띄울지는 오케스트레이터가 정하고, 단계를 닫아도 되는지는 `guppy.mjs next`의 결과가 정한다.

## 설치

```sh
claude plugin marketplace add /Users/goorm/Private/herdr-playground/guppy-stack
claude plugin install guppy-stack@guppy-stack
```

설치하면 플러그인 사본이 `~/.claude/plugins/cache/`에 생긴다. 이 저장소를 고친 뒤에는 `.claude-plugin/plugin.json` 의 `version` 을 올리고 `claude plugin marketplace update guppy-stack` 과 `claude plugin update guppy-stack@guppy-stack` 을 실행해야 반영된다. 버전이 같으면 갱신하지 않는다. 고치면서 시험할 때는 설치하지 않고 `claude --plugin-dir <이 폴더>` 로 띄우면 된다.

### Codex

같은 저장소를 Codex 플러그인으로도 설치한다.

```sh
codex plugin marketplace add /Users/goorm/Private/herdr-playground/guppy-stack
codex plugin add guppy-stack@guppy-stack
```

- 부를 때는 `/guppy-stack` 대신 `$guppy-stack <시킬 일>` 을 쓴다.
- Stop hook 은 Codex 에서 `/hooks` 로 한 번 검토하고 신뢰해야 작동한다. hook 이 바뀌면 다시 신뢰해야 한다.
- 하위 에이전트는 Codex 에서 불러도 `config.json` 의 명령(기본값 `claude`)으로 뜬다.

필요한 것: Node 20 이상, Herdr(`hc`), Claude Code. 화면 확인에는 ego lite.

## 쓰는 법

Herdr 안의 Claude Code 세션에서, 작업할 저장소 폴더를 연 상태로:

```
/guppy-stack 쿠폰을 쓰면 합계가 0원으로 나온다. EDU-1234 범위 안에서 고쳐줘
/guppy-stack 조사: 결제 요청이 왜 두 번 나가는지
/guppy-stack flush
/guppy-stack 세션 회고
```

- 보고서는 `~/.guppy/runs/<id>/report.html` 에 생기고 브라우저에 열린다. 실행 중에는 5초마다 스스로 새로 고친다.
- 하위 에이전트는 Herdr 터미널로 뜬다. 이름은 `gs-<시각>-inv1`, `-fix1`, `-ver1` 꼴이다.
- **처음 쓰는 저장소는 먼저 Claude Code로 한 번 열어 신뢰해 둔다.** 그러지 않으면 하위 에이전트가 "이 폴더를 신뢰하느냐"는 창에서 멈춘다. 하위 폴더도 따로 묻는다.
- Herdr 밖에서 실행하면 하위 에이전트 대신 Claude Code의 내장 subagent를 쓴다. 단계와 통과 조건은 같다.

## 설정

역할별 실행 명령은 `skills/guppy-stack/config.json` 에 있고, `~/.guppy/config.json` 에 같은 모양으로 적으면 덮어쓴다.

```json
{
  "roles": {
    "verifier": { "argv": ["claude", "--permission-mode", "auto", "--model", "opus"] }
  }
}
```

기본값은 investigator와 verifier가 sonnet, fixer가 opus이고 권한 모드는 `auto`다.

## 멈춤과 재개

| 명령 | 뜻 |
| --- | --- |
| `guppy.mjs pause --reason "…"` | 사람의 답을 기다린다. 정지가 허용된다 |
| `guppy.mjs resume` | 다시 진행한다 |
| `guppy.mjs halt --reason "…"` | 더 갈 수 없어 중단한다. 회고는 쓰지 않는다 |
| `guppy.mjs status` | 지금 단계와 상태 |
| `guppy.mjs reports` | 아직 Flush 가 읽지 않은 끝난 실행 |
| `guppy.mjs wiki` | 위키를 실행 폴더에서 전부 다시 만든다 |

Stop hook은 실행을 시작한 그 세션에만 작동하고, 한 번만 막는다. 스크립트에 오류가 나면 막지 않는다.

## 시험

```sh
npm test
```

## 원칙의 출처

`skills/guppy-stack/principles/` 의 24개는 Lauren Tan의 pstack에서 가져왔다(MIT). 첫 커밋이 고치지 않은 사본이고 그 뒤 커밋이 수정이다. `NOTICE.md` 참고.
