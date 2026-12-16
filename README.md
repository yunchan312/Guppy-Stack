# guppy-stack

guppy의 개인 하네스다. Claude Code에서 `/guppy-stack <시킬 일>` 을 입력하면 그 세션이 오케스트레이터가 되어 Herdr에 하위 에이전트를 띄우고, 가설 수립부터 수정, 재검증, 회고까지 간 뒤 멈춘다. 단계가 끝날 때마다 HTML 보고서 하나가 갱신된다.

## 흐름

| 단계 | 하는 일 | 통과 조건 (스크립트가 검사) |
| --- | --- | --- |
| 1. 목표 정리 | 증상, 재현 방법, 범위, 완료 기준 | 네 항목이 채워짐. 재현 검사가 수정 전에 실패함 |
| 2. 가설 수립 | 가설마다 "맞다면 보일 것"을 먼저 적음 | 주장, 예측, 확인 방법이 모두 있는 가설이 하나 이상 |
| 3. 가설 검증 | investigator가 가설별로 증거를 모음 | 모든 가설에 판정과 증거. 채택이 하나 이상 |
| 4. 진단 보고 | 원인을 적고 사용자에게 보고. 멈추지 않음 | `Root cause: X because Y` 한 줄 |
| 5. 해결 방법 탐색 | 고른 안, 기각한 안, 되돌릴 조건 | 세 절이 모두 채워짐 |
| 6. 수정 | fixer 하나가 범위 안에서 고침 | 바뀐 파일이 전부 범위 안. 커밋이 생기지 않음 |
| 7. 재검증 | verifier가 fixer의 설명 없이 다시 확인 | 검사가 전부 종료 코드 0. `VERDICT: PASS` |
| 8. 회고 | 맞은 가설, 어긋난 점, 구조로 고칠 것, guppy-stack 개선 제안, BrainClone | 다섯 절이 모두 채워짐 |

재검증이 한 번 실패하면 수정으로 돌아간다. 같은 전제로 두 번 실패하면 가설 단계로 돌아가 전제부터 다시 검증한다. 네 번 실패하면 중단한다.

커밋, 푸시, PR은 하지 않는다. 회고 뒤 멈춘 상태에서 따로 명령한다.

## 구성

```
.claude-plugin/        플러그인과 마켓플레이스 선언
hooks/hooks.json       Stop hook: 실행이 끝나지 않았으면 정지를 한 번 막는다
skills/guppy-stack/
  SKILL.md             진입 스킬. 오케스트레이터가 따르는 절차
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

필요한 것: Node 20 이상, Herdr(`hc`), Claude Code. 화면 확인에는 ego lite.

## 쓰는 법

Herdr 안의 Claude Code 세션에서, 작업할 저장소 폴더를 연 상태로:

```
/guppy-stack 쿠폰을 쓰면 합계가 0원으로 나온다. EDU-1234 범위 안에서 고쳐줘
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

Stop hook은 실행을 시작한 그 세션에만 작동하고, 한 번만 막는다. 스크립트에 오류가 나면 막지 않는다.

## 시험

```sh
npm test
```

## 원칙의 출처

`skills/guppy-stack/principles/` 의 24개는 Lauren Tan의 pstack에서 가져왔다(MIT). 첫 커밋이 고치지 않은 사본이고 그 뒤 커밋이 수정이다. `NOTICE.md` 참고.
