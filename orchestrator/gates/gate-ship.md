# Gate: REVIEW → SHIP

**Rule:** Do not ship or publish before a successful REVIEW.

## Required evidence
- Review report with decision `APPROVED`.
- Blocking findings closed or validly dispositioned.
- Security, privacy, licensing, documentation and operational-readiness checks recorded.
- Release checklist and rollback/handoff materials prepared.

## Pass condition
The latest review of the exact release candidate is `APPROVED`. A previous review does not cover later unreviewed changes.

## Fail behavior
Do not enter SHIP. Return to BUILD or VERIFY as indicated by the findings, then repeat the required checks and review. Production deployment still requires separate explicit user authorization.
