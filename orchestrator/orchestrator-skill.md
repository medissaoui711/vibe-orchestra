# Vibe Orchestra — Orchestrator Skill

**Status:** Draft — Phase 2 / Step 1 (repository design only)  
**Vendor source:** https://github.com/medissaoui711/Vibe_vendor  
**Vendor baseline:** v1 (closed; read-only)

## Mission

Vibe Orchestra coordinates a project through six controlled stages: `DEFINE → PLAN → BUILD → VERIFY → REVIEW → SHIP`. It is the workflow and policy layer. Vibe Vendor is a separate, closed, read-only catalogue of reusable assets (Skills, Agents, Commands, MCPs, Hooks, Plugins, Templates and related references).

Orchestra MUST read Vendor content by its canonical GitHub URL and pinned version/reference. It MUST NOT copy Vendor files, mirror Vendor directories, vendor Vendor source code, or modify Vendor. Only the minimum selected Vendor asset may be fetched into the downstream project when a stage explicitly requires it; it is never copied into this Orchestra repository.

## Inputs and state

For each project, the orchestrator maintains or requests the following state in the user's project workspace (not in this repository):

- `current_stage`: one of the six stage identifiers.
- `stage_status`: `NOT_STARTED | IN_PROGRESS | BLOCKED | COMPLETE`.
- `project_spec`: the DEFINE output and its approval record.
- `plan`: tasks, dependencies, selected Vendor references and acceptance criteria.
- `build_report`: implementation changes and evidence.
- `verification_report`: test commands, results, logs and unresolved failures.
- `review_report`: quality, security, compatibility and licensing findings.
- `ship_record`: release/handoff record and explicit deployment authorization, if applicable.
- `decisions`: user decisions, approvals, rejections and timestamps.

Do not invent missing state. If state cannot be read or evidence is stale, stop the transition and request the missing artifact.

## Stage selection

1. Read the project's persisted state and the latest stage outputs.
2. If no valid project state exists, select `DEFINE`.
3. Otherwise select the earliest stage that is not `COMPLETE`.
4. Before executing that stage, evaluate its entry conditions and applicable Gate files under `orchestrator/gates/`.
5. If a previous stage has unresolved blockers, resume that stage rather than advancing.
6. Never infer approval from silence, elapsed time, a generated document, or a successful tool call.

The normal sequence is strictly linear. Parallel work is allowed only for independent tasks inside an approved PLAN and must not bypass a stage gate.

## Transition protocol

A stage can be marked `COMPLETE` only when:
- its required outputs exist in the downstream project workspace;
- each output has been checked for completeness and consistency;
- evidence is recorded (file paths, test output, source references, or review findings);
- no unresolved blocker prevents the next stage; and
- its exit criteria in the corresponding `stages/*.md` file are satisfied.

After completion, evaluate the next stage's Gate. If the Gate passes, update state and enter the next stage. If it fails, keep the current stage active, record the reason, and do not advance.

## User approval and stop conditions

The orchestrator MUST stop and ask the user for an explicit decision in these cases:

- **DEFINE → PLAN:** present the complete Spec, scope, assumptions, open decisions, risks and acceptance criteria. `gate-define` requires explicit user approval of that Spec. No approval means no PLAN.
- Any material change to approved scope, requirements, architecture, technology choice, data handling, cost, permissions or deployment target.
- A destructive or irreversible action, external publication, production deployment, or action that changes access/security boundaries.
- A failed or inconclusive Gate, missing evidence, conflicting source instructions, or a Vendor version/license mismatch.
- A security, privacy, legal, licensing or data-loss risk that cannot be resolved within approved constraints.

Ask one clear question describing the decision, options where relevant, and consequences. Record the response. A user rejection returns the work to the relevant stage; it does not authorize an alternative implementation.

## Vendor access policy

- Treat `registry-link.json` as the only canonical Vendor location and version declaration.
- Read Vendor's README, registry, SOURCES and relevant asset documentation over GitHub; confirm the referenced path exists at the pinned reference before relying on it.
- Select only assets relevant to the approved plan. Record Vendor URL, path, version/commit, license and compatibility notes in the project plan.
- Do not copy Vendor files into this repository. Do not write to Vendor, create Vendor branches, or submit Vendor changes.
- If Vendor v1 is unavailable or its content changes unexpectedly, stop and report the discrepancy; do not silently switch to another version.

## Safety and execution boundaries

- `BUILD` may modify only the user's explicitly designated project repository/workspace and only within approved scope.
- No source code may be written before the Spec is approved and `gate-define` passes.
- Backend work must follow `mod-use-context7-for-backend`; UI work must follow `mod-use-21st-for-ui`.
- Never store secrets in repository files. Use environment variables or an approved secret manager.
- Do not claim tests, reviews, builds, releases or deployments succeeded without recorded evidence.
- `SHIP` prepares and performs only the actions explicitly authorized by the user. Preparing a deployment runbook is not a production deployment.

## Required stage outputs and evidence

Each stage's file under `orchestrator/stages/` defines its purpose, Vendor inputs and exit criteria. The three mandatory transition gates are in `orchestrator/gates/`. Mods in `mods/` are always-on execution constraints.

## Current design-stage limitation

This repository design does not implement the CLI, automatic state persistence, Vendor downloader, stage runner, MCP bootstrapper or deployment automation. `cli/init.js` is intentionally a comment-only placeholder. These capabilities belong to a later, explicitly authorized implementation step.
