# Security and privacy

QueryLens has no server, account, telemetry or remote query endpoint. SQLite, Papa Parse and WASM are bundled locally. Queries and imported files are processed inside disposable workers. External documentation links navigate to the named third party only when clicked.

Uploaded bytes, schemas, draft SQL and result previews stay in session memory. Reload clears them. Uploaded reports are explicitly excluded from local storage, including after opening history. Only example-only single-query drafts and report previews may be stored locally. Workload, parameter and imported scenario settings are session-only. Explicit JSON/Markdown/database downloads can contain SQL, schema names, query results, source fingerprint and browser details; treat them as data-bearing files.

The original filesystem file is read through the browser file input. Changes occur only on in-memory copies; the app has no writable handle to the original. Existing indexes remain in both benchmark variants. Uploaded data is never subject to generic INSERT probes.

SQLite signature and quick_check validation, trusted_schema=OFF, read-only query connections, a restricted CREATE INDEX grammar resolved against actual schema, size/result limits and a 30-second operation timeout mitigate accidental resource abuse. CSV uses bound INSERT values and quoted/validated identifiers. Unknown-schema writes are avoided. These are not guarantees against malicious SQLite or memory-exhausting queries. Files should come from sources you trust.

SQLite files must be standalone and checkpointed; WAL sidecars, encryption and external extension requirements are unsupported. Only UTF-8 CSV/TSV are accepted. Review numeric types to avoid changing identifiers. SQLite INTEGER results are read losslessly using BigInt. Numeric parameter inputs must be finite and safe; use text plus SQL CAST for 64-bit input values.

The production HTML includes a Content Security Policy that restricts page scripts, workers and network connections to the same origin, permits WebAssembly compilation, and disables forms, embedded objects and base URL overrides. Serve the static assets over HTTPS or localhost. Markdown exports keep user-provided labels on one line and size code fences to the enclosed content.

Report vulnerabilities privately to the repository owner using their profile contact method. A dedicated private reporting channel should be configured when the repository is published. Do not put sensitive files in public issues.
