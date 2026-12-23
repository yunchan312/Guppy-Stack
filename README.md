# guppy-stack

An agent harness that runs on Herdr. Type `/guppy-stack <task>` in Claude Code and that session becomes the orchestrator: it picks the playbook that fits the task, starts sub-agents as Herdr terminals, follows the playbook's stages to the end, and stops. One HTML report is updated as each stage closes. Every playbook ends with a retrospective.

The model directs and a script judges. The orchestrator decides how many hypotheses to raise and how many agents to start. Whether a stage may close is decided by the exit of `guppy.mjs next`.

> The skill, the playbooks, and the role documents are written in Korean, and the agents write their run documents and reports in Korean. The section headings the gates look for are Korean too.

## Requirements

- Node 20 or later
- herdr-core (`hc`). **Herdr is required.** A run does not start outside a Herdr terminal.
- Claude Code
- A config file at `~/.guppy/config.json` (see [Configuration](#configuration))

## Install

Clone the repository, then register the folder as a plugin marketplace.

```sh
git clone https://github.com/guppyKoo/Guppy-Stack.git
claude plugin marketplace add ./Guppy-Stack
claude plugin install guppy-stack@guppy-stack
node Guppy-Stack/skills/guppy-stack/scripts/guppy.mjs setup
```

`setup` writes `~/.guppy/config.json` from the example. Edit it before the first run.

To pick up later changes, raise `version` in `.claude-plugin/plugin.json`, then run `claude plugin marketplace update guppy-stack` and `claude plugin update guppy-stack@guppy-stack`. Nothing is updated while the version is the same. While you are changing the harness itself, skip the install and start Claude Code with `claude --plugin-dir <this folder>`.

### Codex

The same repository installs as a Codex plugin.

```sh
codex plugin marketplace add ./Guppy-Stack
codex plugin add guppy-stack@guppy-stack
```

- Call it with `$guppy-stack <task>` instead of `/guppy-stack`.
- The Stop hook works in Codex only after you review and trust it once with `/hooks`. Trust it again whenever the hook changes.
- Sub-agents are started with the commands in the `roles` of the config file, also when the run is started from Codex.

## Configuration

A run starts only when `~/.guppy/config.json` exists and decides every setting. There are no defaults. When the file is missing or incomplete, `init` says what to fix and refuses.

```sh
node skills/guppy-stack/scripts/guppy.mjs setup
```

`setup` copies `skills/guppy-stack/config.example.json` when there is no config. When there is one, it leaves the file alone and reports what still has to be fixed and whether Herdr can be used.

```json
{
  "roles": {
    "investigator": { "argv": ["claude", "--permission-mode", "auto", "--model", "sonnet"] },
    "fixer": { "argv": ["claude", "--permission-mode", "auto", "--model", "opus"] },
    "verifier": { "argv": ["claude", "--permission-mode", "auto", "--model", "sonnet"] }
  },
  "checkTimeoutSeconds": 600,
  "knowledgeBase": { "path": "~/notes", "rules": "CLAUDE.md", "styleDocs": "developer" },
  "screenCheck": { "tool": "ego lite", "skill": "ego-browser" }
}
```

| Key | Meaning | When you have none |
| --- | --- | --- |
| `roles.<role>.argv` | The command that starts a sub-agent. All three roles are needed | Required |
| `checkTimeoutSeconds` | Time limit of one check command | Leave it out for 600 |
| `knowledgeBase` | The repository that takes in what retrospectives produce. `path` is the folder, `rules` is the document that says what is written where, `styleDocs` (optional) is the folder with your working-style documents. The last two are relative to `path` | Write `null`. The `flush` and `session` playbooks and the retrospective's `## 지식베이스` section are left out |
| `screenCheck` | The tool that looks at a real screen. `tool` is its name, `skill` (optional) is the skill that drives it | Write `null`. Screens are reported as not checked |

`knowledgeBase` and `screenCheck` have to be written even when you have none: write `null`. A missing key is refused, so that not having one is a decision.

The config file belongs to your machine. Only `config.example.json` is in the repository, and `config.json` is ignored by git.

## Playbooks

| Playbook | Pick it when | Stages |
| --- | --- | --- |
| `investigate` | You want a cause or a behavior explained. Nothing is changed | State the question → raise hypotheses and questions → investigate → report the conclusion → retrospective |
| `verify` | You want to know whether something that exists really works. Nothing is changed | State the target → list what to verify → verify → report the verdict → retrospective |
| `improve` | You want improvements proposed, for a project or for guppy-stack itself, from the retrospectives in the wiki. Nothing is changed | Read the wiki → list what to validate → validate → report the proposals → retrospective |
| `make` | Something new has to be built | State the requirement → design → build → check → retrospective |
| `fix` | Something is broken and the cause is unknown | State the goal → raise hypotheses → test them → report the diagnosis → explore solutions → fix → verify again → retrospective |
| `refactor` | The structure changes and the behavior does not | State the goal and pin the behavior → target structure → change → confirm the behavior is unchanged → retrospective |
| `flush` | Finished runs should be written into the knowledge base: stale entries cleaned up, new ones added | Read the reports → plan the writing → write → check against the rules → retrospective |
| `session` | This conversation should be turned into a report of guppy-stack improvements and knowledge-base entries, followed by a flush | Review the session → session report → (the five flush stages) |

`flush` and `session` exist only when the config has a `knowledgeBase`. A knowledge base is a markdown repository that collects what retrospectives produce. What goes where is decided by its own rules document.

The orchestrator picks a playbook from the task, says which one and why in one line, and goes on. Name the kind in front to choose it yourself (`/guppy-stack 조사: …`, `/guppy-stack 검증: …`, `/guppy-stack flush`). When in doubt it picks the narrower one. The playbook can be changed until the first stage closes.

Stages and their gates are in `scripts/lib/playbooks.mjs`. The procedure the orchestrator follows is in `playbooks/<name>.md`. Adding a playbook means adding one entry to each.

### Gates

The script checks every gate. Some examples:

- A bug fix needs a reproducing check that fails before the fix.
- A refactor needs its pinned checks to pass both before and after.
- `investigate` and `verify` do not close when the work folder changed.
- `verify` closes only on a `VERDICT: PASS|FAIL` line.

One failed verification sends the run back to the changing stage. Two in a row send it back to the stage where the premise was set (hypotheses, design, or plan). Four failures halt the run.

A verdict is about the file contents at the moment the changing stage closed. When a file in the scope changes afterwards, neither the verification nor the retrospective closes: go `back` and verify again. A commit of the same contents by a person is not a change. `back` moves the old `verify.md` aside under another name. A verifier that cannot check because of the environment writes `VERDICT: BLOCKED`, which is neither a pass nor a failure. Contents are not compared in `flush`, in `session`, or in a folder that is not a git repository.

### Commits

A run does not commit, push, or open a pull request. The one exception: `flush` and `session` commit to the knowledge-base repository, following its rules. They do not push.

### Retrospectives

Retrospectives are kept and read again. `improve` gathers the `## 다음에 구조로 고칠 것` and `## guppy-stack 개선 제안` sections from the wiki, checks which still hold, ranks them, and proposes. Applying a proposal is a separate `fix`, `make`, or `refactor` run.

The `## 지식베이스` section of a retrospective only lists candidates. The writing is done by `flush`, which reads the reports of finished runs in one pass (`guppy.mjs reports` lists the runs it has not read yet). A run without a knowledge base has no such section.

## Run document and report

The orchestrator writes one document per run: `~/.guppy/runs/<id>/run.md`. `init` creates it with the section headings of the playbook, and each stage fills in its sections. The gates check the sections of this file. The `## 요약` section at the top closes only at five lines or fewer, each 140 characters or fewer.

`report.html` shows the summary at the top and folds the rest. During a run only the part of the current stage is open.

Runs from before `run.md` existed (0.3.0 and earlier) still get a report and a wiki page. One that was in progress cannot be closed: `halt` it and start again.

## Wiki

Besides the HTML report, each run is written to a markdown wiki. People read the report. Later agents read the wiki.

```
~/.guppy/wiki/
  index.md           every run, newest first, one line each
  runs/<id>.md       one page per run: front matter, run.md as written, hypotheses, checks, source paths
  proposals.md       every "guppy-stack 개선 제안" section across the wiki, with past decisions
  targets/<folder>.md  improvements left by retrospectives, per work folder, with past decisions
```

- The script rebuilds the wiki from the run folders on every command. Edits by hand are overwritten. `guppy.mjs wiki` rebuilds all of it.
- When a run starts, `init` lists the earlier runs in the same work folder as `related`, and the orchestrator reads them first.

## Layout

```
.claude-plugin/        plugin and marketplace manifests
hooks/hooks.json       Stop hook: blocks one stop while a run is unfinished
skills/guppy-stack/
  SKILL.md             entry skill: choosing a playbook and the rules every playbook shares
  playbooks/           the procedure of each playbook
  roles/               what sub-agents read (common, investigator, fixer, verifier)
  principles/          28 principles: 24 from pstack, 10 of them changed, and 4 added here
  scripts/guppy.mjs    run state, stage gates, report, starting sub-agents
  config.example.json  example of the config file. The real one is ~/.guppy/config.json
tests/                 node --test
evals/                 evaluation tasks and measurements
```

## Usage

In a Claude Code session inside Herdr, with the repository you want to work on open:

```
/guppy-stack 쿠폰을 쓰면 합계가 0원으로 나온다. 고쳐줘
/guppy-stack 조사: 결제 요청이 왜 두 번 나가는지
/guppy-stack flush
/guppy-stack 세션 회고
```

- The report is written to `~/.guppy/runs/<id>/report.html` and opens in the browser. It reloads itself every five seconds during a run.
- Sub-agents appear as Herdr terminals named `gs-<time>-inv1`, `-fix1`, `-ver1`.
- **Open a repository in Claude Code once and trust it before the first run there.** Otherwise a sub-agent stops at the "do you trust this folder" prompt. Trusting a folder covers the folders below it (checked on Claude Code 2.1.357, 2026-12-23). `init` reports this as `trusted`: `true`, `false`, or `null` when it cannot tell.

## Pausing and resuming

| Command | Meaning |
| --- | --- |
| `guppy.mjs setup` | Write the config file if there is none, and report what still has to be fixed |
| `guppy.mjs pause --reason "…"` | Wait for a person's answer. Stopping is allowed |
| `guppy.mjs resume` | Go on |
| `guppy.mjs halt --reason "…"` | Give up the run. No retrospective is written |
| `guppy.mjs status` | The current stage and status |
| `guppy.mjs reports` | Finished runs that a flush has not read yet |
| `guppy.mjs wiki` | Rebuild the whole wiki from the run folders |

The Stop hook acts only on the session that started the run, and blocks only once. When sub-agents are still working it names them and says how to wait with `hc wait`. When the script fails, the hook does not block.

## Tests

```sh
npm test
```

## Where the principles come from

24 of the files in `skills/guppy-stack/principles/` are from Lauren Tan's pstack (MIT). The first commit is the unmodified copy and later commits are the changes. See `NOTICE.md`.
