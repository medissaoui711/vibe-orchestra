# PLAN

## Purpose
Convert the approved Spec into a technically coherent, dependency-aware implementation plan and select only the Vendor assets needed to execute it.

## Activities and outputs
- Architecture and technology decisions with rationale and ADRs.
- Module boundaries, data/API/UI/security/integration specifications.
- Task breakdown with IDs, priorities, dependencies, target files and Definition of Done.
- Test strategy, acceptance mapping, milestones and risk controls.
- Vendor asset selection register: canonical URL, repository path, pinned version/commit, license, compatibility, dependencies and intended use.
- Backend/UI tool-use plan referencing the required Mods.

## What to read from Vendor
Search the Vendor registry and relevant folders (`skills/`, `agents/`, `commands/`, `mcps/`, `hooks/`, `plugins/`, `templates/`, `loops/`, `sandboxes/`, `settings/`). Inspect the selected asset's own instructions, source provenance and license. Read only by Vendor URL at the pinned v1 baseline. Do not copy assets into Orchestra.

## Exit condition
The approved Spec is translated into a complete, ordered and traceable plan; selected assets are verified against Vendor v1; all dependencies, risks, acceptance criteria and test requirements are documented. Any material change to the approved Spec requires renewed user approval before BUILD.
