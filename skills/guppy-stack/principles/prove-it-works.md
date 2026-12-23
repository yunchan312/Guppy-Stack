---
name: principle-prove-it-works
description: "Apply after completing a task, before declaring done. Verify against the real artifact (run the feature, read the actual value, inspect the diff), not a proxy, self-report, or 'it compiles.'"
disable-model-invocation: true
---

# Prove It Works

Verify every output by checking the real thing directly: run the feature, read the actual value, inspect the diff. Proxies (file mtimes, self-reports, cached output, "it compiles") do not count. When a check fails, suspect the observation method before the system.

Script the check when you can. A deterministic script that reruns the comparison beats a one-time look. Keep its output where the human can see it. Committing it is the human's call.

Pick the check by surface:

- **Server.** Run the tests and call the real endpoint.
- **Screen.** Drive the real page with the screen-check tool the run was given (`screenCheck` in the config) and look at it. Do not write new browser tests (Playwright, vitest browser) to prove a screen.
- **Data.** Read the real documents with a read-only query.

Report what you did not run. An unrun check stated plainly beats an implied pass.
