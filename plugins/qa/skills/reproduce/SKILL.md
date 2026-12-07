---
name: reproduce
description: Try to reproduce a reported bug in a product that has a profile — drive the product to where the report says it breaks, have a separate agent judge the evidence, and post the confirmed steps and evidence on the ticket (REPRODUCED, NOT REPRODUCED or INCONCLUSIVE). Changes no product code and moves no ticket. Use when the user runs /qa:reproduce <ticket>, or asks to reproduce or confirm a new bug, card or finding.
---

# Reproduce: $ARGUMENTS

`$ARGUMENTS` is one ticket (`#123`, `PROJ-123`, as a profile's `tickets` pattern matches it), then optionally
`--target <name>`, `--unattended` and `--no-setup` (never build test data
in this run; `reference/setup.md`).

Read `${CLAUDE_PLUGIN_ROOT}/reference/pipeline.md` now
(`echo "${CLAUDE_PLUGIN_ROOT}"` gives the folder) and run its ten steps in
order, in `reproduce` mode.

What is particular to reproducing:

- No fix is needed, so step 2 skips the fix evidence and step 5 only records
  which commit the target runs.
- The plan's checks state the **problem** as reported ("the cart total
  ignores the discount code"), and the judge says whether
  it showed.
- There is no regression check.
- The comment lists the steps that reached the problem, exactly as driven,
  so the person fixing it can follow them.
- **The ticket is never moved**, attended or not. The comment is the result.
- A report too thin to drive (no page, no steps, no expected result) is
  INCONCLUSIVE, with the two questions whose answers would make it testable.
