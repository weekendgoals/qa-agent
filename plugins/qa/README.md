# QA agent

A Claude Code plugin that checks whether fixes and features work on a live
product, and reproduces reported bugs. It drives the product, has a separate
agent judge the evidence, and posts a verdict on the ticket. It never
changes product code.

## Commands

| Command | What it does |
|---|---|
| `/qa:queue` | Lists what is waiting for QA and which of it the agent can test. Reads only. |
| `/qa:verify #178` | Verifies a fix or a feature: VERIFIED, REOPENED or INCONCLUSIVE. |
| `/qa:reproduce #190` | Tries to reproduce a reported bug: REPRODUCED, NOT REPRODUCED or INCONCLUSIVE. |
| `/qa:setup` | Gets this machine ready (browser, gh, the private test-login file, a sign-in check). `/qa:setup new` adds a product: it asks about its address, sign-in, two-step sign-in and limits, and drafts its profile. |
| `/qa:schedule <product>` | Creates or updates a scheduled cloud run from `.qa/schedule/<product>.md`. |

A ticket is whatever a product's tracker calls one: a GitHub issue (`#123`),
a Jira or Linear key (`PROJ-123`), a task in a tracker reached through an
MCP server. Each product's profile says which ids it answers for.

## Profiles

Everything about one product lives in its own repository, in
`.qa/profiles/<product>.md`: where its tickets are and how to write to them,
where it runs and how to tell which commit runs there, the test account and
how it signs in, the test data, and what is out of reach or off limits.
The plugin itself names no product. Start from
`reference/profile-template.md`, or let `/qa:setup new` ask the questions
and draft it; `examples/profiles/acme-shop.md` is a filled-in example. Set
`QA_AGENT_PROFILES` to read profiles from another folder.

## Install

```sh
claude plugin marketplace add weekendgoals/qa-agent
claude plugin install qa@qa-agent
```

Then, in the product's repository, run `/qa:setup` once: it checks
everything below and prepares the test-login file for you to fill in.

It needs, in the session:

- a browser: the session's browser tool (`claude mcp add playwright npx @playwright/mcp@latest`),
  or, without one, `scripts/browse.mjs`, which drives a headless Chromium
  from a JSON journey. It loads Playwright from `QA_BROWSER_DIR` (default
  `/opt/qa-browser`); `scripts/cloud-setup.sh` installs it there:

  ```sh
  mkdir -p /opt/qa-browser && cd /opt/qa-browser
  [ -f package.json ] || npm init -y >/dev/null
  npm install --no-audit --no-fund playwright@1 >/dev/null
  npx playwright install --with-deps chromium
  ```
- `gh`, signed in, to read the merged fixes;
- whatever the product's tracker needs (`gh` for GitHub Issues, an MCP
  server for the rest).

## A scheduled run in the cloud

Only the cloud environment is made by hand, once, on claude.ai/code (no API
creates one): network access on, and the product's test-login keys as
environment variables (`environmentVariables` in
`.qa/schedule/<product>.md`). No setup script: the run clones this plugin
and starts with `scripts/cloud-setup.sh`, which installs the browser, writes
the login file and checks the rest. A tracker behind an MCP server must be
a claude.ai connector, since a cloud run cannot use servers configured on
your machine. `/qa:schedule <product>` does everything else, from
`reference/schedule-template.md` copied into the product's repository.

## How a run goes

1. Read the ticket and the merged fix it names.
2. Write a plan: the checks, each a claim a page or a response can show.
3. Stop with INCONCLUSIVE if something the plan needs is out of reach.
4. Pick the live environment the profile names (a staging site, or a test
   customer on production) and confirm it runs code that contains the fix.
   A local stack only when you name it with `--target`. Every made-up value
   is checked against the product's own pattern, one harmless request goes
   to each endpoint, and `scripts/plan-check.mjs` refuses a plan whose
   requests the product would drop as malformed. When a check needs test
   data the standing setup lacks, a product that has a **setup adapter**
   lists its fixtures, and the run reuses one or builds one
   (`reference/setup.md`). Without an adapter the ticket is "needs setup".
5. A **driver** agent reaches the places the plan names and saves evidence.
6. A **judge** agent, which sees only the checks and the evidence, says
   what each shows.
7. `scripts/verdict.mjs` composes the comment and refuses a verdict the
   results do not support.
8. The comment is posted. Where the profile says tickets are moved, the
   ticket is moved only after a person says yes, unless they have turned
   asking off (below).

### Not asking before each write

To have your own runs post the verdict and move the ticket without asking:

```
mkdir -p ~/.config/qa-agent && echo '{"askBeforeWriting": false}' > ~/.config/qa-agent/settings.json
```

The run then tells you what it posted and the ticket's previous status. Pass
`--ask` to be asked on one run. New tickets are still filed only when you
ask.

The steps are in `reference/pipeline.md`.

## What this version does not do

- Create the cloud environment for a scheduled run: claude.ai offers no way
  to do that but its web page (see "A scheduled run in the cloud").
- Sign in where a person must (single sign-on, a code by SMS or e-mail, a
  push): those products are tested attended only. An authenticator-app
  code it can make itself (`scripts/totp.mjs`).
- Attach screenshots to a ticket. They stay in the run's folder, and the
  comment quotes the text evidence.

## Tests

```sh
node --test scripts/*.test.mjs
```
