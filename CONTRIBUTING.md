# Contributing

Use Node 22.12+ or 24+ and install with `npm ci`. Run `npm run check` and `npm run test:e2e` before proposing a change. Browser tests require `npx playwright install chromium webkit` once per environment.

Keep engine logic independent of React. A new experiment must use real SQLite plans and actual timings, verify equal result multisets, have deterministic data and explain its measurement limits. Do not add universal speedup claims or tests that require one query to be faster on every machine.

Changes to data generation require a generator-version bump and updated documentation. Changes to report structure or persistence require a format-version change or a tested migration. Keep queries and index definitions separate; the query path must remain read-only. Handle cancellation by terminating the worker rather than waiting for synchronous WASM to yield.

For UI changes, check keyboard access, error/loading/empty states, reduced motion and 320px through desktop layouts. Charts need an equivalent textual interpretation. Timing results must remain readable without color.

Run `npm run format:check` and `node scripts/check-subpath.mjs` after the production build as well. The Checks workflow runs validation for pushes and pull requests; only a successful push to `main` deploys the tested static assets to GitHub Pages.
