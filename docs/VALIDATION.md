# Validation

The release workflow installs from the lockfile, checks formatting, runs the engine tests, builds the application, runs Playwright against the production assets and exercises the bundle beneath `/querylens/` on a plain static server. The Pages deployment depends on that verification job. [GitHub Actions runs](https://github.com/emreedonmez/querylens/actions/workflows/checks.yml)

## Release 1.3 coverage

| Area                  | Checks                                                                                                                                                                                                |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| SQLite correctness    | Existing indexes and source isolation, exact signed 64-bit results, blobs, duplicate rows, result budgets and deterministic sample generation                                                         |
| Index decisions       | Plan renumbering, repeated operations, ordering and parent changes, signed case contributions, frequency weighting, rounded build payback, missing measurements and withheld estimates                |
| Imports and scenarios | CSV delimiters, UTF-8, quoted multiline fields, type conversion, shape limits, SQLite schema names, file fingerprints, inactive bindings and scenario byte limits                                     |
| Reports and storage   | JSON fidelity, Markdown fences and inline labels, source privacy, history recovery, partial workload errors and cancellation                                                                          |
| Browser workflows     | Chromium and WebKit exercise the sample link, user review before execution, case selection, exports, real file inputs, keyboard navigation, accessibility checks, narrow layouts and timeout recovery |

The reference case study includes a replayable scenario, raw samples, environment metadata and the actual query plans. Browser measurements and the recorded Node measurement can differ. [Recorded case study](case-study/README.md)

## Reproduce locally

```sh
npm ci
npm run format:check
npm run check
npx playwright install chromium webkit
npm run test:e2e
node scripts/check-subpath.mjs
npm audit
```

The browser suite uses desktop browser engines and simulated viewport sizes. Physical-device testing and screen-reader user studies are outside its coverage. Automated accessibility checks cover the exercised screens. Dependency audit results reflect the advisories available when the command runs.
