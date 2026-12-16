# Notice

`skills/guppy-stack/principles/` holds the 24 principle files from Lauren Tan's pstack.

- Source: https://github.com/cursor/plugins/tree/main/pstack
- Commit: aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb (2026-12-04)
- Upstream path: `pstack/skills/principle-<name>/SKILL.md` → here `skills/guppy-stack/principles/<name>.md`
- License: MIT, © 2026 Lauren Tan. See `LICENSE-pstack`.

The first commit of this repository is the unmodified copy. Later commits change the files.
`git log --follow -p -- skills/guppy-stack/principles/` shows every change made here.

## Changes made here

- `never-block-on-the-human` was renamed to `stay-unblocked-inside-the-scope` and rewritten.
- The `Root cause: <X> because <Y>` line in `fix-root-causes` is adapted from Dylan Gattey's dyl-stack
  (https://github.com/cursor/plugins/tree/main/dyl-stack, MIT).
- `explain-the-number` no longer links to pstack's `benchmark-checklist` skill, which is not shipped here.
- Four files are not from pstack: `tests-first-on-the-server-eyes-on-the-screen`,
  `fit-the-work-to-the-agreement`, `record-what-would-reverse-it`, `one-writer-per-folder`.
