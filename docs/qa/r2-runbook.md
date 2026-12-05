# NC-INFRA-002 R2B

The QA lane targets NutriChef 2.43.3, the verified R1B migrations and the six
R2A browser projects. Each scenario starts a fresh loopback-only process,
in-memory SQLite database and browser context. The app code and production
bindings are outside this harness. E2E cannot establish Site authentication,
physical-device behaviour, production D1 or NC-004C compatibility.

## Reproduce the authorized CI environment

Use Ubuntu 24.04 with Node 24.22.3 and npm 11.19.1. Check out the exact harness
commit printed in the R2B workflow. Preserve LF on Windows checkouts; use
the Ubuntu runner or an isolated Ubuntu VM for equivalent process/network
tests. Native Windows execution was not verified and does not provide the
Linux isolation asserted by this workflow.

Install dependencies and official browsers before isolating the runner:

```sh
npm ci --prefix qa --ignore-scripts --no-audit --no-fund
node qa/node_modules/@playwright/test/cli.js install --with-deps chromium webkit firefox
```

Use the checked-in workflow's loopback-only namespace and unprivileged,
credential-free environment for execution. The workflow checks provenance,
runs the 136 Node tests, the 22 touch contract cases, six foundation
smokes, the reporter gates and 65 E2E cases. The negative Playwright probe
must fail its real assertion and is counted separately. Keep raw output
in disposable private temp files. A missing, malformed, incomplete or
unexpected result blocks acceptance. Publish only bounded report metadata.
