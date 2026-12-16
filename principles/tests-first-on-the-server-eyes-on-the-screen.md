---
name: principle-tests-first-on-the-server-eyes-on-the-screen
description: "Apply when deciding whether to write a test. Server APIs get the test before the code. Screens get no tests and are checked by looking."
disable-model-invocation: true
---

# Tests First on the Server, Eyes on the Screen

Whether to write a test depends on the surface.

- **Server API.** Document the contract, write the test, then implement. The order matters more when an LLM writes the code, because the test is the contract the implementer cannot talk its way around.
- **Screen.** Do not write tests. The contract is loose, tests chase edge cases nobody needs, and they break on every design change. Looking at the screen costs less than any test.
- For a screen, run the static checks (types, lint) and look at the real page. Say which of those you did.
- Do not add a frontend test harness to a repo that has none.
