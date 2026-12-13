# VERIFY

## Purpose
Establish objective evidence that the built system meets the approved technical and acceptance requirements.

## CLI verification controls
The Orchestra CLI VERIFY gate applies the following bounded checks before it can pass:

- Extract the complete expected file-path set from `PLAN.md` and compare it exactly with `BUILD_LOG.md`; missing, additional or duplicate paths fail verification.
- Validate the SHA-256 digest of the exact `BUILD_LOG.md` contents against the digest recorded in the `Gate BUILD` line of `VIBE.md`. A changed log or absent/invalid digest fails verification.
- Verify every expected PLAN path, not merely the subset listed in BUILD_LOG.
- Resolve each candidate with `fs.realpath` and reject targets outside the real project root. Broken links, missing paths and external symlink targets fail closed; file contents are not read until the resolved path is confirmed to remain inside the project.
- Perform a **Structural Delimiter Check** by comparing counts of `{` with `}` and `(` with `)`. This is not JavaScript/TypeScript Syntax Validation, does not parse grammar or AST, and does not replace a compiler, linter or test runner.
- Keep `Gate VERIFY` CLOSED and the current stage at VERIFY whenever any mandatory check fails. A successful re-run after repair is required to open the gate.

The CLI report is evidence for these structural checks only; it is not evidence that application behavior, runtime correctness, security or acceptance tests pass.

## Activities and outputs
- Run the planned unit, integration, end-to-end, regression, security and performance checks as applicable.
- Validate configuration, migrations, error handling, permissions, data boundaries and critical workflows.
- Check Vendor-derived assets for correct setup, compatibility, license notices and expected behavior.
- Record exact commands, environment (excluding secrets), timestamps, results, logs and linked defects.
- Re-run failed checks after fixes; never convert skipped or inconclusive checks into passes.
- Produce `VERIFY_REPORT.md` with plan/log reconciliation, BUILD_LOG integrity, file existence, safe path resolution, structural delimiter findings and the final gate result.

## What to read from Vendor
Read the selected Vendor asset's verification guidance, compatibility notes, upstream tests or smoke-test scope/results where present. Treat Vendor's test reports as evidence about the Vendor asset only, not proof that the downstream integration passes.

## Exit condition
All mandatory tests and acceptance checks pass with recorded evidence; no unresolved critical/high-severity failure blocks review; skipped tests are justified and explicitly disclosed. `gate-verify` must pass before REVIEW. A failed or inconclusive test keeps the project in VERIFY.
