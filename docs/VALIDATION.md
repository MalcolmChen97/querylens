# QueryLens 1.2 validation

November 12, 2026. Windows, Node 24.19.0, npm 12.2.0. The following results were recorded locally before publication. Hosted workflow results are available in the repository Actions tab. These checks are not a user study.

## Checks actually run

| Check                            | Observed result                            | Evidence                                                                                                                                                                                           |
| -------------------------------- | ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Real SQLite engine tests         | **60 passed**                              | Imports, source isolation, stats, input limits, signed INTEGER limits, adjacent unsafe integers, Infinity vs NULL, codecs, binding, workloads, weighted formula, replay bounds and source identity |
| Strict TypeScript + build        | **Passed**                                 | Static production build with bundled worker/WASM; no new runtime dependency                                                                                                                        |
| Production browser tests         | **36 passed (34 full-suite + 2 targeted)** | Seventeen full-suite scenarios on Chromium/WebKit plus a targeted partial-workload cancellation check on both engines; real timeout waits included                                                 |
| INTEGER fidelity                 | Passed in both browser engines             | Adjacent 9007199254740992 / 9007199254740993 and signed limits remain distinct in preview and tagged JSON; actual indexed-file comparison also checked in engine tests                             |
| Workload mode                    | Passed in both engines                     | Three independently verified cases, bound parameters, explicit frequencies, aggregate recomputed from downloaded raw case medians, selected-case detail and 320px layout                           |
| Failure handling                 | Passed                                     | Invalid case JSON disables Run; a broken query yields a case error and no aggregate. Engine tests also verify mixed valid/error cases and mismatches withholding a summary.                        |
| Scenarios                        | Passed in both engines                     | Export preview/download, actual file re-import, review/apply without execution, bound replay, wrong-source rejection, private values absent from local storage                                     |
| Legacy single-query/import flows | Passed                                     | All previous guided examples, SQLite/CSV inputs, conversion failures/retry, append/collision, existing indexes, history, cancellation and actual 30-second timeout/recovery                        |
| Accessibility                    | Passed in exercised flows                  | axe WCAG tags on workload, existing reports, CSV import and imported results; skip link, focus and Ctrl+Enter remain covered                                                                       |
| Static subdirectory              | Passed                                     | Built app, worker and WASM under /querylens/ on a plain local static fixture                                                                                                                       |
| Formatting                       | Passed                                     | Prettier check over source and documentation                                                                                                                                                       |
| Design detector                  | No findings                                | Mechanical interface scan over changed source                                                                                                                                                      |
| Runtime dependency audit         | 0 known vulnerabilities                    | Advisory snapshot, not a guarantee of security                                                                                                                                                     |

## Reproducible evidence

`scripts/case-study.mjs` was actually run against SQLite/WASM in Node. It generated `examples/customer-workload.qlens.json`, `docs/case-study/report.json` and the explanatory case study. All three cases verified equal results. The weights are explicitly illustrative, not measured customer traffic. Raw samples, plans and environment are retained; no fixed speedup is asserted as a product property.

`scripts/capture-workload.mjs` loaded that scenario through the built app's real file input, reviewed/applied it, ran the actual workload and captured the editor, scenario preview, results and mobile view. Desktop screenshots were visually inspected. Browser timings differed from the separately recorded Node run, as expected.

Report v2 preserves large INTEGER values as tagged JSON and reads legacy v1 reports with a warning. Workload reports use their own versioned format. The current strict .qlens.json format contains settings and source identity only; its file-based replay requires the exact loaded SHA-256. No database bytes, result rows or automatic execution accompany scenario loading.

## Limits

No physical phone, Firefox, real macOS Safari, screen-reader user study or public hosting environment was tested. Automated axe checks do not prove complete accessibility conformance. Real developer feedback has not yet been collected.

INTEGER results are lossless; REAL arithmetic is still floating point. Parameter binding supports finite safe numbers, text and null, not native BigInt binding. Use text plus SQL CAST for exact 64-bit inputs. Legacy report precision cannot be repaired without rerunning.

Weighted totals/means are calculated from independent warm case medians and declared frequencies. They are not measured concurrency, production replay time, disk latency or tail latency. Workloads share one 30-second worker budget and have no write probes. Cancellation/timeout yields no completed workload report; ordinary SQL errors appear per case and prevent aggregate claims.

Files and scenario/workload settings stay local/session-only as documented. Hosted CI and deployment results should be checked separately from this local validation record.
