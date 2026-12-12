# BUILD

## Purpose
Implement the approved plan in the designated downstream project repository. This stage is the first stage permitted to create or modify application code.

## Activities and outputs
- Execute tasks in dependency order and stay within approved scope.
- Apply selected Vendor assets only to the downstream project, following their upstream instructions and licenses.
- Keep implementation, configuration, migrations and documentation aligned with the approved specifications.
- Use Context7 for backend documentation/context and 21st for UI work as required by Mods.
- Record commits, changed files, dependency changes, decisions and implementation evidence.
- Add or update tests alongside implementation.

## What to read from Vendor
Fetch only explicitly selected assets recorded in the approved PLAN, directly from the canonical Vendor URL and pinned v1 reference. Read the relevant source README/install/configuration/license files. Do not clone or copy the Vendor repository into Orchestra; do not modify Vendor.

## Exit condition
All planned build tasks are implemented or explicitly reported as blocked/deferred with user decision; changed files and commits are recorded; implementation conforms to approved specifications; required automated checks are runnable; and a build completion report is ready for VERIFY. BUILD completion does not imply tests passed.
