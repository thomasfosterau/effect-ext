---
"@thomasfosterau/effect-ext": minor
---

The evals toolkit reports tokens and cost, compares runs, and writes CI reports.

- `usage` on every metric, case and suite result totals the tokens of its `LanguageModel` calls by model, in the terminal and JSON reports too. Provide `Usage.Pricing` for a cost. `usage` is a required field of `Result.MetricAggregate`, `CaseResult` and `SuiteResult`: code that builds these by hand adds `Usage.empty`.
- `Baseline.compare` finds the metrics that improved or regressed since a stored JSON report. The CLI takes `--baseline <file>`, `--tolerance <n>` and `--fail-on-regression`.
- `Reporter.junit` and `Reporter.githubSummary`, and the CLI's `--reporter junit` and `--reporter github`.
