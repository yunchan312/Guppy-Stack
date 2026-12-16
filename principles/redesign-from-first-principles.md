---
name: principle-redesign-from-first-principles
description: "Apply when integrating a new requirement into an existing design."
disable-model-invocation: true
---

# Redesign From First Principles

When integrating a change, don't bolt it onto the existing design. Redesign as if the requirement had been a foundational assumption from the start.

- Read all affected files and understand the current design
- Ask: "if we were writing this from scratch with this new requirement, what would we build?"
- Propagate the change through every reference inside the scope: types, tech specs, examples
- Tech specs (schema, API) change with the code. Planning documents agreed with other people do not. Report the mismatch and follow the document until someone confirms it
- Think about the whole redesign, then deliver only the part inside the ticket. Put the rest in the report as a proposal with its cost. Do not execute it

This is the method for preserving option value when integrating changes into an existing design.
