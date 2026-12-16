---
name: principle-one-writer-per-folder
description: "Apply when you start more than one agent on the same working folder. Any number may read. One may write."
disable-model-invocation: true
---

# One Writer per Folder

The work happens in one folder without worktrees. That makes the folder a single shared write target, so the writer is serialized by structure, not by instruction.

- Start as many readers as the work needs. Investigators and verifiers read.
- Start one writer at a time. A second fixer waits until the first has reported and stopped.
- A reader that wants a change reports it. It does not edit.
- Each agent writes its own report file. No two agents write the same file.
- Use a worktree only when the human asks for one.
