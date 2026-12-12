# Gate: DEFINE → PLAN

**Rule:** Do not enter PLAN until the user explicitly approves the Spec.

## Required evidence
- Complete Spec with scope, requirements, roles, assumptions, risks and acceptance criteria.
- Traceability for material requirements.
- Open decisions clearly separated from confirmed facts.
- A recorded approval event identifying the approved Spec revision.

## Pass condition
The authorized user explicitly approves the exact Spec revision. Approval of a summary, silence or generated content is insufficient.

## Fail behavior
Keep the project in DEFINE, record missing items or requested changes, and ask the user for a decision. No implementation code may be written.
