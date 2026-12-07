---
name: setup
description: Get ready to use the QA agent, or add a new product to it, with as little by hand as possible. Checks this machine (Node, gh, browser, settings), prepares the private test-login file and checks the login works; for a new product, asks about it (its address, how the test account signs in, two-step sign-in, passphrases, VPN, what it must never touch) and drafts its profile. Use when the user runs /qa:setup, or asks to set up, install or configure the QA agent, or to add a product or project to it.
---

# Setup: $ARGUMENTS

`$ARGUMENTS` is empty (this machine, every product), a product name such as
`acme-shop` (this machine, that product), or `new` (add a product).

`ROOT` is the plugin's folder (`echo "${CLAUDE_PLUGIN_ROOT}"`). What each
product needs comes from the `qa-setup` block at the top of its profile, in
`.qa/profiles/<product>.md` of the product's repository (or the folder
`QA_AGENT_PROFILES` names); `ROOT/scripts/doctor.mjs` reads it.

Rules:

- **Never ask for a secret in chat**, and never print one: no password,
  code, authenticator key, passphrase or token. Secrets go into the login
  file, which the person fills in their own editor, or into the cloud
  environment's variables. If one is pasted into the chat anyway, do not
  repeat it or write it anywhere, and suggest changing it.
- Change nothing outside `~/.config/qa-agent/`, the person's MCP list
  (only with a yes), and, for `new`, files under `.qa/` in the product's
  repository.
  No commit or pull request unless the person asks.
- Ask with the question tool, a few questions at a time, the recommended
  answer first. Do not ask what a file or a command can tell you.

## This machine

1. Run `node "$ROOT/scripts/doctor.mjs" check [product]` and show one short
   table: product, check, ok, detail. Checks marked `needed: false` are
   information.
2. Fix what failed, in this order:
   - **Login file missing or empty**: `node "$ROOT/scripts/doctor.mjs" init <product>`.
     Tell the person the file's path and, one line each, what every empty
     key is (the profile's Targets section says where the values come
     from), then wait for them to say it is filled.
   - **Not private**: `chmod 600 <file>`.
   - **gh signed out**: ask them to run `! gh auth login`.
   - **No browser**: if the session has no `mcp__playwright__…` tools
     (search deferred tools first), offer to run
     `claude mcp add playwright npx @playwright/mcp@latest` and say a new
     session is needed afterwards.
   - **A target that does not answer**: say so; on a VPN-only target, ask
     whether they are on the VPN.
3. Ask once whether verdicts may be posted without asking (`Ask before
   posting (Recommended at first)` / `Post without asking`) and write
   `~/.config/qa-agent/settings.json` (`{"askBeforeWriting": false}` for
   the second). Skip if the file already says.
4. Run the check again until every needed check passes.
5. **Sign-in check**, read only, signed out afterwards:
   - a product whose block names a `setupAdapter` in this checkout: run its
     `list` (`node <setupAdapter> list`) and report how many fixtures it
     sees;
   - otherwise: follow the profile's Signing in once, read one page or one
     request that needs the session, and sign out;
   - `secondFactor` `totp`: the code comes from `ROOT/scripts/totp.mjs`;
     `person`: skip, and say the product can only be tested attended.
6. End with the table and the next command: `/qa:queue`.

## A new product (`new`)

### The questions

**Round 1, the product.**

- Name and repository (`owner/repo`).
- Where its tickets live (GitHub Issues, Jira, Linear, a tracker reached
  through an MCP server, other), and what its ticket ids look like.
- The address to test on (the domain, such as `https://staging.example.com`);
  if more than one, which is the default. It must be a test or staging
  place, or a test customer on production; never a real customer's site.
- How to tell which version runs there: a version or health page, a deploy
  workflow, nobody knows yet.

**Round 2, signing in.**

- How the test account signs in: email and password, single sign-on
  (Google, Microsoft), a link by e-mail, an API key or token, no sign-in.
- Two-step sign-in: none, an authenticator app, a code by SMS or e-mail, a
  push or a hardware key.
- Anything else in the way: a passphrase or password on the whole site, a
  VPN or an IP allow-list, a CAPTCHA, nothing.
- The test customer, account or workspace the agent may act in, and who
  hands out the account.

**Round 3, what is special** (one open question): what must it never do
(it sends e-mail or SMS, takes payments, writes to another system, costs
money per call), limits (rate limits, lockout after wrong passwords), what
data is real, and anything a new tester should know.

### What the answers mean

| Answer | In the profile |
|---|---|
| Repository (`owner/repo`) | `repository`; the check reads it with `gh api` |
| Ticket ids | `tickets`, a regular expression: `^#\\d+$` for GitHub issues, `^PROJ-\\d+$` for a Jira project |
| Email and password | login keys `<PREFIX>_EMAIL`, `<PREFIX>_PASSWORD` |
| Authenticator app | `secondFactor` `{"kind": "totp", "key": "<PREFIX>_TOTP_SECRET"}`, **and** the same key added to `login.keys` (the check refuses one without the other). Its value is the setup key shown under the QR code, as secret as the password |
| Single sign-on, a link by e-mail, SMS or e-mail code, push, hardware key | `secondFactor` `person`: only attended runs can sign in. Say so, and suggest asking for a test account with email, password and an authenticator app (or none) |
| API key or token | login key `<PREFIX>_TOKEN` |
| Site passphrase | login key `<PREFIX>_SITE_PASSPHRASE`, and how it is entered |
| VPN or allow-list | the target is attended only, from a machine that can reach it; a cloud run cannot |
| CAPTCHA | signing in is out of reach unless the product has a test bypass; ask |
| Lockout after wrong passwords | Off limits: no lockout checks |
| Sends e-mail, payments, other systems | Out of reach and Off limits |

`<PREFIX>` is the product's short name in capitals, such as `ACME_`.

### Then

1. Write `.qa/profiles/<product>.md` in the product's repository from
   `ROOT/reference/profile-template.md` (`ROOT/examples/profiles/acme-shop.md`
   is a filled-in example)
   with what the answers say. Anything not known is a line
   `TODO(person): …`; never fill a gap with a guess.
2. **Request shapes**: if the product's code is in this checkout or another
   the person names, find the patterns it checks keys, ids and tokens
   against (search for `PATTERN`, regular expressions, `zod`, `uuid`) and
   fill the table with `<file>:<line>`. Otherwise leave a TODO.
3. `node "$ROOT/scripts/doctor.mjs" init <product>`, then run **This
   machine** for the product.
4. Show what changed (`git diff --stat`) and the TODOs left. Offer to open
   a pull request on the product's repository with the profile, and, for
   scheduled runs,
   `/qa:schedule <product>` once an attended run looks right.
