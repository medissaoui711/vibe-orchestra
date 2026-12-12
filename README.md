# Vibe Orchestra

Vibe Orchestra is a standalone orchestration layer that guides a software project through six gated stages: DEFINE, PLAN, BUILD, VERIFY, REVIEW and SHIP. It coordinates work, enforces approval checkpoints and records which reusable assets are appropriate for the approved project.

## Orchestra vs Vendor

- **Vibe Orchestra** defines workflow, stage responsibilities, transition gates and project execution rules.
- **Vibe Vendor** is the separate, closed v1 catalogue of reusable Skills, Agents, Commands, MCP servers, Hooks, Plugins, Templates and related assets.
- Orchestra reads Vendor material through its canonical GitHub repository URL and pinned v1 reference. Vendor files are not copied into this repository, and Vendor is not modified.
- A selected Vendor asset may later be fetched for use in a downstream project under its source instructions and license. It is not mirrored into Orchestra.

Vendor: https://github.com/medissaoui711/Vibe_vendor

## Six stages

1. **DEFINE** — discover the problem, scope, users, requirements, constraints, assumptions and acceptance criteria. PLAN is blocked until the user approves the exact Spec.
2. **PLAN** — create architecture, task breakdown, dependencies, test strategy and a verified Vendor asset selection register.
3. **BUILD** — implement the approved plan in the downstream project; this is the first stage allowed to write application code.
4. **VERIFY** — run required tests and record objective evidence. REVIEW is blocked until mandatory tests pass.
5. **REVIEW** — independently assess quality, security, privacy, compatibility, licensing and release readiness. SHIP is blocked until review is approved.
6. **SHIP** — prepare release/handoff and, only with explicit authorization, perform production deployment.

The orchestrator must stop for missing evidence, failed gates, material scope changes, sensitive/destructive actions, or required user approvals. Silence is never approval.

## MCP servers

`.mcp.json` declares the four Vendor runtime MCP servers: Filesystem, Memory, Git and Fetch. The launch configuration expects a local read-only checkout of Vendor v1 at `VIBE_VENDOR_PATH` (default `../Vibe_vendor`) and a designated project workspace. Build and dependency setup must follow Vendor's [`BUILD_AND_LAUNCH.md`](https://github.com/medissaoui711/Vibe_vendor/blob/main/mcps/reference-servers/runtime/BUILD_AND_LAUNCH.md). The runtime source in Vendor excludes generated `dist` output; Filesystem and Memory must be built before launch. Node.js 24+, npm, Python 3.10+ and uv are required as applicable. Fetch must retain upstream SSRF/private-address protections.

The shell-based MCP launch entries use `sh`; on Windows, provide a POSIX-compatible shell or adapt the launcher in a separately approved implementation step. The default relative paths are a local development layout, not a universal npx installation path.

## Future CLI

The package reserves the `vibe-orchestra` binary name and maps it to `cli/init.js`. The intended future command is:

```bash
npx vibe-orchestra init
```

In this design-only step, `cli/init.js` is deliberately a comment-only placeholder. The command is not implemented and must not be represented as operational.

## Repository layout

```text
vibe-orchestra/
├── orchestrator/
│   ├── orchestrator-skill.md
│   ├── stages/
│   └── gates/
├── mods/
├── templates/
├── .mcp.json
├── package.json
├── cli/
├── registry-link.json
└── README.md
```

## Design boundary

This repository contains workflow and configuration design only. It does not implement the stage runner, persistent state engine, Vendor downloader, CLI initialization, MCP build process or deployment automation.
