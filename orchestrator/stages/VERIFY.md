# VERIFY

## Purpose
Establish objective evidence that the built system meets the approved technical and acceptance requirements.

## Activities and outputs
- Run the planned unit, integration, end-to-end, regression, security and performance checks as applicable.
- Validate configuration, migrations, error handling, permissions, data boundaries and critical workflows.
- Check Vendor-derived assets for correct setup, compatibility, license notices and expected behavior.
- Record exact commands, environment (excluding secrets), timestamps, results, logs and linked defects.
- Re-run failed checks after fixes; never convert skipped or inconclusive checks into passes.

## What to read from Vendor
Read the selected Vendor asset's verification guidance, compatibility notes, upstream tests or smoke-test scope/results where present. Treat Vendor's test reports as evidence about the Vendor asset only, not proof that the downstream integration passes.

## Exit condition
All mandatory tests and acceptance checks pass with recorded evidence; no unresolved critical/high-severity failure blocks review; skipped tests are justified and explicitly disclosed. `gate-verify` must pass before REVIEW. A failed or inconclusive test keeps the project in VERIFY.
