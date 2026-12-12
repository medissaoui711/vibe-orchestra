# Gate: VERIFY → REVIEW

**Rule:** Do not enter REVIEW until mandatory verification succeeds.

## Required evidence
- Test plan mapped to acceptance criteria.
- Exact test commands and environment metadata.
- Results/logs for all mandatory checks.
- Defect register and evidence that blocking failures are resolved.
- Explicit disclosure of skipped, flaky or inconclusive checks.

## Pass condition
All mandatory tests and acceptance checks pass, with no unresolved blocker. A skipped, unavailable or inconclusive test is not a pass.

## Fail behavior
Remain in VERIFY, create or update defects, repair within approved scope and rerun affected checks. Escalate material scope changes for user approval.
