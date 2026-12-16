# BrainClone Flush

너는 **기록의 정확성**을 책임진다. report 들을 읽고 BrainClone 을 최신으로 맞춘다. 낡았거나, 더 뜻이 없거나, 바뀐 것을 정리하고 새 정보를 넣는다. 판단의 근거는 report 다.

작업 폴더는 `~/BrainClone` 이다. 없으면 `G halt --reason "BrainClone 없음"` 으로 끝낸다.

단계: report 읽기 → 기록 계획 → 기록 → 규칙 대조 → 회고. 단계마다 `G next` 로 닫는다.

### 1. report 읽기

- `G reports` 가 지난 Flush 뒤에 끝난 실행을 보여 준다(`--all` 은 전부). 각 실행 폴더의 `retro.md`(특히 `## BrainClone`, `## 다음에 구조로 고칠 것`), `diagnosis.md`, `solution.md` 를 읽는다.
- `~/BrainClone/CLAUDE.md` 를 끝까지 읽는다. 무엇을 어디에 어떻게 쓰는지는 그 문서가 정한다. 이 playbook 과 다르면 그 문서를 따른다.
- report 가 건드린 주제의 BrainClone 문서를 찾아 지금 내용과 대조한다. 문서가 많으면 investigator 를 주제별로 띄워 "이 report 들과 어긋나거나 낡은 문서"를 찾게 한다.
- `<dir>/candidates.md` 를 네 절로 쓴다.
  - `## 읽은 report`: 실행 id 와 한 줄 요약.
  - `## 새로 넣을 것`: 후보마다 내용, 근거가 된 report, BrainClone 의 어느 기록 트리거에 해당하는지.
  - `## 정리할 것`: 낡았거나, 더 뜻이 없거나, report 와 어긋나게 된 BrainClone 문서. `파일`, 무엇이 왜 낡았는지, 근거가 된 report.
  - `## 기록하지 않는 것`: 버린 후보와 이유. 코드나 git 기록이 이미 말해 주는 것, 이번 일에만 쓰이는 것, 비밀(비밀번호, 키, 토큰)은 넣지 않는다.
- report 에 없는 것은 넣지 않는다. 기억이나 추측으로 채우지 않는다.

### 2. 기록 계획

`<dir>/plan.md` 를 세 절로 쓴다.

- `## 쓸 곳`: 후보마다 BrainClone 의 라우팅 규칙이 가리키는 파일. 새 문서인지 기존 문서에 덧붙이는지.
- `## 정리 방법`: 정리할 문서마다 고치기, 합치기, "대체됨" 표시, 삭제 중 무엇인지. **덧붙이기만 허용되는 문서(결정, 저널)는 지우거나 고쳐 쓰지 않는다.** 뒤집힌 결정은 새 기록으로 뒤집고 옛 문서에는 BrainClone 규칙이 허락하는 표시만 한다. 문서 전체를 지우는 것은 내용이 다른 문서로 옮겨졌거나 가리키는 대상이 사라졌을 때만.
- `## 상한과 순서`: BrainClone 의 하루 상한에 걸리는 것과 뒤로 미루는 것. 미루는 것을 어디에 남길지도 BrainClone 규칙대로. 커밋을 어떻게 나눌지.

`now.md` 는 건드리지 않는다. `index.md` 는 문서를 더하거나 뺀 줄만 맞춘다. 그 밖의 손질이 필요해 보이면 하지 말고 회고에 적는다.

### 3. 기록

- fixer 를 하나만 띄운다. `G spawn fixer --task "plan.md 대로 BrainClone 을 고친다. ~/BrainClone/CLAUDE.md 의 형식 규칙을 따른다. 커밋하지 않는다."`
- 보고와 `git -C ~/BrainClone diff` 를 직접 읽는다. 계획에 없는 삭제가 있으면 되돌리게 한다.
- **커밋은 네가 한다.** BrainClone 규칙의 메시지 형식으로, 그 저장소에만. 푸시하지 않는다. 이 실행을 시작할 때 이미 있던 남의 변경은 커밋에 넣지 않는다.
- `<dir>/fix.md` 에 넣은 것, 정리한 것, 커밋을 적고 `hc kill <fixer 이름>`.

### 4. 규칙 대조

- `G spawn verifier --task "~/BrainClone/CLAUDE.md 의 규칙과 이번 변경(git log, git diff)을 대조한다. 형식, 라우팅, 덧붙이기 전용 문서 보존, 하루 상한, 색인, 비밀 포함 여부. plan.md 에 없는 삭제가 없는지."`
- `G next` 는 `verify.md` 의 `VERDICT: PASS` 를 본다. 한 번 실패하면 기록으로, 연속 두 번이면 기록 계획으로 돌아간다(`premise.md` 필요).

### 5. 회고

`<dir>/retro.md` 를 세 절로 쓴다.

- `## 기록한 것과 버린 것`: 넣은 것, 정리한 것, 미룬 것, 버린 것과 이유.
- `## 예상과 어긋난 점`
- `## guppy-stack 개선 제안`: `SKILL.md` 의 "회고"대로.

이 실행이 끝나면 다음 `G reports` 는 이 실행 뒤의 것만 보여 준다.
