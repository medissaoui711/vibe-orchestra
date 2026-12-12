# SHIP

## Purpose
Prepare a controlled handoff or release of the reviewed project. Distinguish release preparation from actual production deployment.

## Activities and outputs
- Assemble release notes, version information, artifact inventory and final documentation.
- Prepare deployment/runbook, environment and secret configuration guidance, migrations, health checks, monitoring, rollback and incident procedures.
- Confirm release scope, licensing notices and Vendor asset/version manifest.
- Present the release checklist and obtain explicit authorization before production deployment, publication or irreversible release actions.
- Record release identifiers, destination, operator, timestamp and verifiable outcome.

## What to read from Vendor
Read only the release, installation, configuration, license and compatibility instructions for the selected Vendor assets. Keep their canonical Vendor URLs and pinned versions in the release manifest. Never publish Vendor modifications or embed an unapproved Vendor copy in Orchestra.

## Exit condition
`gate-ship` passes only after REVIEW is `APPROVED`. The handoff package and release checklist are complete. Actual production deployment additionally requires explicit user authorization and recorded deployment evidence; otherwise mark the outcome `READY_FOR_DEPLOYMENT`, not `DEPLOYED`.
