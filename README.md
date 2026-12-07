# qa-agent

A Claude Code plugin marketplace with one plugin, `qa` (`plugins/qa/`): a QA
agent that checks whether a fix or a feature works on the live product, or
reproduces a reported bug. It drives the product (in a browser, over its
HTTP API, or by talking to it), has a separate agent judge the evidence, and
posts a verdict on the ticket: VERIFIED, REOPENED or INCONCLUSIVE. It never
changes product code.

```sh
claude plugin marketplace add weekendgoals/qa-agent
claude plugin install qa@qa-agent
```

Then, in your product's repository, `/qa:setup new` asks about the product
and drafts its profile in `.qa/profiles/<product>.md`. The plugin's own
[README](plugins/qa/README.md) is the manual.

## License

MIT, see [LICENSE](LICENSE).
