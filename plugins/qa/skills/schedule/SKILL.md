---
name: schedule
description: Create or update the scheduled cloud QA run for a product from the instructions kept in the product's repository (.qa/schedule/<product>.md), so the run's prompt lives in the repository and is reviewed like code. Asks only who the verdicts are for and which cloud environment to use, and lists exactly what to set in that environment by hand. Use when the user runs /qa:schedule, or asks to schedule, automate or update the cloud QA run.
---

# Schedule: $ARGUMENTS

`$ARGUMENTS` is a product (`acme-shop`), then optionally `--run` to start
the run once when done. `ROOT` is the plugin's folder
(`echo "${CLAUDE_PLUGIN_ROOT}"`).

The scheduled task is created through the `RemoteTrigger` tool (search
deferred tools for it). Its prompt comes **only** from
`.qa/schedule/<product>.md` in the product's repository: never write or
edit the prompt by hand here. A product without that file has no scheduled
run yet: say so, and offer to draft one from
`ROOT/reference/schedule-template.md` for the person to review in a pull
request.

1. **Read the file.** The `qa-schedule` block gives the task's name,
   schedule, model, repository, tools, the claude.ai connectors the run
   needs (`connectors`), the environment variables, and the placeholders to
   fill; the prompt is the `~~~~text` block
   under "## Prompt".
2. **Fill the placeholders** the block lists. Take what a tool can tell you
   (a tracker's `whoami`; `git config user.name`)
   and confirm it with the person in one question. For `authorizedOn`, show
   the prompt's authorization sentence with their name and today's date and
   ask them to confirm it: the run signs in to a live product on their
   word. No yes, no task. Any `{{…}}` left after filling: stop and say
   which.
3. **Check the connectors.** Each name in `connectors` must be one of the
   person's claude.ai connectors (the built-in `/schedule` lists them, with
   their uuid and url). A local MCP server of the same name does not count:
   a cloud run cannot reach it. If one is missing, stop and say: connect it
   at claude.ai/customize/connectors under exactly that name, then run this
   skill again. Attach each as `mcp_connections` (`connector_uuid`, `name`,
   `url`) on `create` and `update`.
4. **Find the task.** `RemoteTrigger` `list`, matched by name.
   - **It exists**: say in a few lines what changes (schedule, model,
     tools, and a short summary of the prompt's differences), then `update`
     with the file's cron, prompt, tools, connectors and model. Keep its environment
     unless the person asks for another. Each event needs a fresh lowercase v4 uuid.
   - **It does not**: it needs a cloud environment, which only the
     claude.ai web page can create. Ask for the environment's id or name
     (an existing task's `get` shows the id; so does the built-in
     `/schedule`). If there is none yet, tell the person exactly what to
     set, and wait:
     - claude.ai/code, new environment, a name such as `qa-agent`;
     - network access: on (it needs the product, GitHub, npm and the
       Playwright download host);
     - environment variables, one per line: each name in
       `environmentVariables` with its value. Anyone who can use the
       environment can read them, so keep it to yourself;
     - no setup script: the run's first step, `cloud-setup.sh` from the plugin,
       installs what it needs.
     Then `create` it with the block's name, cron, model, repository,
     tools and connectors, enabled.
5. Report the task's link (`https://claude.ai/code/routines/<id>`), its
   next run time in the person's time zone, and the environment it uses. With `--run`,
   start it once (`RemoteTrigger` `run`) and give the session's link. A
   task that is paused stays paused unless the person asks to resume it.
6. Changing the run later: edit `.qa/schedule/<product>.md` in a pull
   request, then run this skill again.
