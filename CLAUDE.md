# qa-agent

A Claude Code plugin marketplace with one plugin, `qa` (`plugins/qa/`).
`plugins/qa/README.md` is the user manual; `plugins/qa/reference/pipeline.md`
is the one place the steps of a run are stated.

## Layout

- `skills/` — `/qa:queue`, `/qa:verify`, `/qa:reproduce`, `/qa:setup`,
  `/qa:schedule`.
- `agents/qa-driver.md` drives the product and saves evidence;
  `agents/qa-judge.md` reads only the checks and the evidence.
- `scripts/` — `doctor.mjs` (profiles and machine checks), `plan-check.mjs`
  (refuses malformed requests), `verdict.mjs` (the comment and the move),
  `browse.mjs` (headless browser for sessions without one), `totp.mjs`,
  `cloud-setup.sh`.
- `reference/` — the pipeline, the setup-adapter contract, the profile and
  schedule templates. `examples/profiles/` holds a made-up profile.

## Rules

- The plugin names no product, company, tracker instance or address.
  Everything about a product lives in that product's repository
  (`.qa/profiles/`, `.qa/schedule/`).
- Tests: `node --test plugins/qa/scripts/*.test.mjs` (CI runs the same).
  Raise `version` in `plugins/qa/.claude-plugin/plugin.json` with every
  change users will see.
