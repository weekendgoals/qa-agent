---
name: verify
description: Verify that a fix or a feature works — drive the product the way the ticket describes, have a separate agent judge the evidence, and post a verdict (VERIFIED, REOPENED or INCONCLUSIVE) on the ticket. Works on any ticket a product profile answers for (a GitHub issue #123, a Jira or Linear key, a task in an MCP-backed tracker). Changes no product code. Use when the user runs /qa:verify <ticket>, or asks to verify, retest or QA a ticket, a fix or a card that is ready to test.
---

# Verify: $ARGUMENTS

`$ARGUMENTS` is one ticket (`#123`, `PROJ-123`, as a profile's `tickets` pattern matches it), then optionally
`--target <name>` to pick one of the profile's targets, `--unattended`, and
`--no-setup` (never build test data in this run; `reference/setup.md`).

Read `${CLAUDE_PLUGIN_ROOT}/reference/pipeline.md` now
(`echo "${CLAUDE_PLUGIN_ROOT}"` gives the folder) and run its ten steps in
order, in `verify` mode.

What is particular to verifying:

- The ticket must be **ready to test**, as its profile defines it, and must
  name a merged fix. If it is not, say which of the two is missing and stop.
- For a feature ticket with acceptance criteria, each criterion becomes one
  check. Criteria that are checked by the repository's own tests (a unit
  rule, a contract shape) are left to those tests: say so in the report and
  check only what a running product can show.
- VERIFIED needs every check and the regression check to pass. One failing
  check on evidence is REOPENED. Everything else is INCONCLUSIVE.
- Never mark your own work: if this session wrote or reviewed the fix, stop
  and say a fresh session must verify it.
