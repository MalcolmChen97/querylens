# Case study: an index helps one access pattern

Generated 2026-11-12T17:51:01.852Z with SQLite 3.54.1, sql.js 1.16.0, Node v24.19.0 on win32. This is an actual local WASM experiment, not a production benchmark or user study.

## Question

Does a customer index help a declared mix of customer lookups and recent-order queries? The recent-order query uses a different access pattern, so a large lookup gain alone cannot stand for the complete workload.

## Reproduce

Open **Load scenario** and select [customer-workload.qlens.json](../../examples/customer-workload.qlens.json). Review and apply, then run. No database is bundled: the scenario pins sample generator orders-v1, seed 5042 and 50,000 orders. Or run `node scripts/case-study.mjs` from the repository root to regenerate the Node/WASM measurements and this document. Browser and Node times will differ.

## Observation

Every case returned an equal row multiset. Candidate indexes were built once on an independent copy.

| Case                           | Declared frequency | Baseline median ms | Candidate median ms |
| ------------------------------ | -----------------: | -----------------: | ------------------: |
| Customer lookup / Customer 42  |                 60 |             2.1724 |              0.0674 |
| Customer lookup / Customer 999 |                 20 |             2.0736 |              0.0434 |
| Recent orders / Latest 100     |                 20 |             4.5710 |              4.5569 |

Weighted mean: 2.6324 → 0.9605 ms per declared execution. Formula: sum(case median × frequency) / sum(frequencies). The weights (60/20/20) are an explicitly chosen illustration, not measured customer traffic. Full samples, actual plans and environment are in [report.json](report.json).

## Interpretation

Inspect each plan to see which access path changed. The customer index can narrow customer lookups; it does not encode the requested created_at ordering for the recent-order query. Timing differences in the unaffected case may be scheduling or cache noise. Do not claim a regression or a universal speedup from this one run.

This aggregate estimates isolated warm reads at the supplied frequencies. It does not measure a concurrent replay, disk access, commits, production tail latency or total database operating cost. Uploaded database writes and workload writes are intentionally unmeasured.

## Engineering evidence

The implementation binds parameters instead of substituting strings, validates every case, preserves 64-bit INTEGER results, suppresses aggregate claims when a case fails or mismatches, and lets another reviewer rerun the same versioned scenario. No external user feedback has been collected yet.
