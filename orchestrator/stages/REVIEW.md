# REVIEW

## Purpose
Perform an independent release-readiness review of the verified implementation and its documentation.

## Activities and outputs
- Review requirements traceability, architecture conformance, maintainability and code quality.
- Review security, privacy, permissions, secret handling, dependency risks and data protection.
- Review UI/UX, accessibility, performance and operational readiness as applicable.
- Review Vendor provenance, pinned versions, license obligations and attribution.
- Produce findings with severity, evidence, affected files, remediation and disposition.
- Produce a review decision: `APPROVED`, `CHANGES_REQUIRED` or `BLOCKED`.

## What to read from Vendor
Re-check the canonical Vendor v1 registry entry, source path, provenance, license and relevant compatibility/security notes for every selected asset. Do not treat Vendor inclusion as blanket approval of downstream use.

## Exit condition
A documented review returns `APPROVED`; all blocking findings are closed or explicitly accepted by the authorized user where acceptance is permissible; required documentation and traceability are complete. `gate-ship` requires this successful REVIEW before SHIP or publication.
