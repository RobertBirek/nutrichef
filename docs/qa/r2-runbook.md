# R2A Browser Foundation — test-only
Scope: accepted 2.43.3 application and R1B QA variant. No production credentials, real records, Sites checkout, deployment or merge. R2A smoke only (six projects); full R1B re-run and 65 functional E2E cases belong to R2B.

## Reproducible environment
Ubuntu 24.04 hosted runner; Node 24.22.3; npm 11.19.1 from accepted R1B. Exact @playwright/test 1.65.2, npm-generated qa/package-lock.json from bootstrap run 47544360663; SHA-256 2423bb463dd38ca5865b33cac7b25d4e6f48d509ce5092b03df0cc66c3da87be. Install only in qa:
```sh
npm ci --prefix qa --ignore-scripts --no-audit --no-fund
node qa/node_modules/@playwright/test/cli.js install --with-deps chromium webkit firefox
node qa/scripts/verify-source.mjs
npm run build
```
Build requires Git HEAD; use the exact approved harness commit, not arbitrary HEAD or main. CI installs dependencies first, then runs build and browsers in a fresh Linux network namespace containing only loopback, as the ordinary runner user, with an explicit sanitized environment. Do not remove isolation to retry a blocked run. Playwright requests are further limited to the exact preview origin and service workers blocked. Each test starts a new process and SQLite in-memory database. Preview binds only 127.0.0.1 with dynamic OS-assigned port; closes in finally; no auth claims for Sites.

## Local development (not independently tested)
Ubuntu: use a disposable isolated test environment with loopback only during build/tests, no credentials. Windows: Git checkout core.autocrlf=false, Node 24.22.3, npm ci --prefix qa --ignore-scripts, local CLI install chromium webkit firefox (no Linux --with-deps), then use an isolated approved VM/network configuration. Do not claim Windows parity or OS isolation based on this documentation. Never expose the preview externally. Set QA_REPORT_PATH to a fresh temporary JSON file and QA_OUTPUT_DIR to a fresh temporary directory. From repo root, after build: node qa/node_modules/@playwright/test/cli.js test --config qa/playwright.config.mjs. Only on the exact authorized test variant. The CLI writes allowlisted metrics and result status, not raw test errors; no public screenshots/traces/video. Delete temporary files. In CI never pass secrets to child processes. Browser emulation is not a physical iPhone test.

## Interpretation
Six projects: chromium-mobile and webkit-mobile 390x844 DPR3; chromium-tablet 768x1024 DPR2; chromium-desktop, webkit-desktop, firefox-desktop 1440x900 DPR1. A failure is not a skip or success. Preserve run history, record exact SHA/tree and actual browser versions, no automatic retry. R2A is not the full R2 acceptance and does not resolve NC-004C/Sites access blockers.
