# Measurement protocol

**Isolation.** Fresh independent connections start from identical source bytes. Original indexes remain on both; only candidate definitions are added to B. `ANALYZE` refreshes statistics on both connections. Automatic indexes are disabled on both; page-cache target is 16 MiB. No index is left behind for the next run.

**Correctness.** Complete bounded results are collected before timing. Column names and canonical sorted row multisets are compared, preserving duplicates and blobs and ignoring order. Limit: 100k returned rows and 12 million serialized characters. Reports retain only 50 preview rows. A nondeterministic query can produce a mismatch; no valid speedup is then claimed. Add a unique tie-breaker to ORDER BY with LIMIT. SQLite INTEGER results use sql.js BigInt mode. Safe integers normalize to numbers; larger integers retain exact BigInt values. JSON v2 reports encode them as {"$integer":"decimal"}; blobs and non-finite REAL values also use explicit tags. REAL values retain floating-point semantics. Legacy v1 reports remain readable with a precision warning.

**Timing.** Two warm-ups precede adaptive calibration targeting 5 ms, capped at 128 queries per sample. Seven, fifteen or twenty-five AB/BA sample pairs alternate execution order. The clock includes preparation, parameter binding, full stepping and finalization; it excludes value extraction, verification, source import/generation, worker messaging and index creation. Times are per-query batch averages. Median, quartiles and p95 use linear interpolation; they are not confidence intervals or individual-query tail latency.

**Costs.** Index build time excludes ANALYZE. Storage is allocated `page_count × page_size`, including overhead. The commerce example additionally measures five paired samples of 200-row insert transactions, always rolled back; calibration targets 5 ms up to 32 transactions, including BEGIN and ROLLBACK. Uploaded schemas get **no invented write probe**: the report records `writes: null` and the UI says “Not measured.”

Reports include actual engine/library version, browser, SQL, indexes, samples and source identity. Uploaded sources carry their name, kind, byte size, schema and SHA-256. SQLite fingerprints use the original file bytes; CSV fingerprints use the generated database snapshot. Database contents and query results are only included in explicit downloads where applicable.

## Workload aggregation

Candidate indexes are built once on a shared pair of database copies. Every case is verified and measured independently. The weighted mean is `sum(case median × declared frequency) / sum(frequencies)`. The overall ratio compares those weighted totals; it is not an average of speedup ratios. A failed or mismatched case suppresses the aggregate.

Case frequencies describe a chosen workload mix. They are not observed traffic unless the person preparing the scenario supplies measured frequencies. Cases run independently, without concurrency. Workloads have no write probe and share the worker's 30-second total budget. Cancellation or timeout produces no completed report.

## Interpretation

**Plan changes.** Compare each raw SQLite operation description and its occurrence count across variants. If the counts agree, compare the ordered descriptions and parent positions to detect reordering or nesting changes. The original trees retain their SQLite node IDs. The comparison describes the plans returned by the same engine in one experiment.

**Case contributions.** For a verified case, estimated milliseconds saved per workload mix are `(baseline median − candidate median) × frequency`. Negative values indicate added time. The panel ranks cases by absolute contribution so that a costly regression remains visible. The sum is the net estimated saving for one declared mix.

**Build cost recovery.** Divide net saving by total frequency for estimated saving per read. The estimated number of reads to recover the measured build cost is `ceil(build milliseconds / saving per read)`. The estimate requires candidate index definitions, positive build time, positive case medians and positive net saving. It assumes the declared mix continues. Write maintenance, changes in data distribution and ANALYZE time are outside this calculation.

Measurements describe warm, in-memory SQLite/WASM execution. They do not represent production disk I/O, network latency, concurrency or durable commits. Browser timer precision, scheduling, CPU load and background throttling affect results. Query plans describe optimizer strategy, not node timing or visited-row counts. Do not interpret a single run as a universal speedup or a reliable regression threshold.

See the [case study](case-study/README.md) for a complete, rerunnable example with raw measurements and the [validation record](VALIDATION.md) for test coverage and limits.
