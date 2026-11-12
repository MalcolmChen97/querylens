# QueryLens

[![Checks](https://github.com/emreedonmez/querylens/actions/workflows/checks.yml/badge.svg)](https://github.com/emreedonmez/querylens/actions/workflows/checks.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

A browser-based SQLite workbench for comparing query plans, result correctness and index trade-offs on your own data. SQLite runs locally in WebAssembly; imported files stay in your browser session.

**[Open QueryLens](https://emreedonmez.github.io/querylens/)** · [Reproducible case study](docs/case-study/README.md) · [Measurement protocol](docs/MEASUREMENT.md)

![Workload results with verified cases and query plans](docs/screenshots/workload-results.png)

## What it does

- **Use your own data.** Import SQLite databases or preview and convert CSV/TSV files. Add multiple datasets as tables and download a database copy.
- **Compare index changes.** Keep the baseline intact, build candidate indexes on an independent copy and inspect both actual SQLite query plans.
- **Check correctness before speed.** Compare complete bounded result multisets, preserving duplicates, blobs and exact 64-bit INTEGER values.
- **Measure a workload.** Run parameterized queries with explicit case frequencies. Inspect each case and a weighted summary; failed or mismatched cases prevent an aggregate claim.
- **Keep experiments reproducible.** Export versioned scenarios, source fingerprints, raw samples and JSON/Markdown reports. Loading a scenario requires review and never starts execution automatically.

No backend, account, API key, telemetry or runtime CDN is required. Uploaded files are never overwritten. File-based queries, reports and scenario settings remain session-only; reload clears them. Only sample-only single-query drafts and report previews may persist in local storage. See [Security and privacy](SECURITY.md).

## Quick start

Use Node.js **24 LTS** (minimum 22.12), npm and a current WebAssembly-capable browser.

```sh
git clone https://github.com/emreedonmez/querylens.git
cd querylens
npm ci
npm run dev
```

Open the local URL printed by Vite. To inspect the production build:

```sh
npm run build
npm run preview
```

Windows users can also run `OPEN-QUERYLENS.cmd` to install dependencies if needed and open a local production build. Close its terminal to stop the server.

## First experiment

1. Open **Load scenario** and select [customer-workload.qlens.json](examples/customer-workload.qlens.json).
2. Review and apply the scenario. It generates 50,000 deterministic sample orders; no database download is required.
3. Run the comparison, then inspect the verified cases, weighted measurements and selected case's plans.
4. Read the [case study](docs/case-study/README.md) to see why a customer index helps one access pattern while leaving another largely unchanged.

For your own files, select **Import data**. Review CSV types and empty-field handling before importing, select a table in the schema browser and edit the generated query. Add indexes manually or use **Build index**. Ctrl/Cmd+Enter runs a comparison; Escape cancels it.

| Input                               | Limit                                                       | Notes                                                                                                                 |
| ----------------------------------- | ----------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| SQLite `.db`, `.sqlite`, `.sqlite3` | 25 MiB; 100 tables/views                                    | Standalone, checkpointed files. Existing indexes remain on both copies.                                               |
| UTF-8 CSV / TSV                     | 10 MiB; 100,000 records; 128 columns; 2 million cells       | Preview delimiter, names, types and NULL handling. Leading-zero identifiers and unsafe-size integers default to TEXT. |
| Queries and indexes                 | One read-only `SELECT`/`WITH`; up to four candidate indexes | Simple column indexes and restricted partial predicates; no schema-changing queries.                                  |
| Workload                            | Eight queries; eight cases per query; 24 total cases        | Named `:parameters`, positive integer frequencies and one 30-second operation budget.                                 |

Parameters accept text, null and finite safe numbers. For an exact 64-bit input, bind a decimal string and use `CAST(:id AS INTEGER)`. Result verification is bounded to 100,000 rows and 12 million serialized characters; reports retain up to 50 preview rows. Encrypted databases, WAL sidecars, SQL dumps, remote connections and unavailable SQLite extensions are unsupported.

## How comparisons work

```mermaid
flowchart LR
    F[SQLite or CSV] --> I[Validate and import]
    I --> S[Session database snapshot]
    S --> A[Baseline copy]
    S --> B[Candidate copy and indexes]
    A --> V[Verify result multisets]
    B --> V
    V --> M[Alternate baseline and candidate measurements]
    M --> R[Plans, samples and reports]
```

React and TypeScript provide the interface; independent engine modules handle imports, SQL validation, execution and statistics. Disposable workers isolate synchronous SQLite/WASM execution and allow cancellation by termination. Each comparison uses fresh database copies, refreshes planner statistics and alternates measurement order after warm-up and calibration.

Measurements include query preparation, binding, stepping and finalization. They describe **warm, in-memory SQLite/WASM**, with no claim about production disk I/O, concurrency, network latency or durable commits. Workload summaries use declared frequencies and independent case medians. See the [full protocol](docs/MEASUREMENT.md) before interpreting results.

## Development and validation

```sh
npm run check
npx playwright install chromium webkit
npm run test:e2e
node scripts/check-subpath.mjs
npm run format:check
```

The test suite exercises real SQLite execution, import boundaries, exact integers, parameter binding, result verification, workload aggregation, scenario replay, cancellation and timeouts. Playwright runs the production build in Chromium and WebKit, including file inputs, downloads, keyboard access, accessibility checks and responsive layouts down to 320px. See the [validation record](docs/VALIDATION.md) for the observed coverage and its limits.

GitHub Actions runs the checks on pushes and pull requests. Successful pushes to `main` publish the tested static build to GitHub Pages. For another static host, serve `dist/` over HTTPS, including bundled workers and the `.wasm` asset with `application/wasm`. A `file://` page cannot run the application.

To regenerate the documented Node/WASM experiment, run `node scripts/case-study.mjs`. This replaces the example scenario, raw report and case-study document with a new measured run; timings will vary.

## License

[MIT](LICENSE). Runtime attributions are included in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) and `public/legal/`. Contributions follow [CONTRIBUTING.md](CONTRIBUTING.md); security and data-handling details are in [SECURITY.md](SECURITY.md).
