# Mandelbulber 2 MCP

> A fail-closed stdio MCP server for managed Mandelbulber 2.34 scenes and verified PNG renders.

![Version](https://img.shields.io/badge/version-0.4.0-2f81f7)
![Node](https://img.shields.io/badge/Node.js-24.12-5fa04e)
![Mandelbulber](https://img.shields.io/badge/Mandelbulber-2.34-e67e22)
![Tests](https://img.shields.io/badge/tests-63_discovered-success)

The server works from trusted templates, preserves bytes outside reviewed value spans, invokes an exact admitted executable without a shell, and validates render artifacts independently. Mandelbulber exit code zero and its `Image saved` message are never treated as proof of success.

## Current surface

Version 0.4 exposes 20 strict tools:

- six stable 1.x-compatible tools for probe, inspect, clone, safe patch, static validation, and synchronous preview rendering;
- template discovery, an exact-adapter schema catalog, typed reads/patches, and semantic camera control;
- manifest-v2 workspace list/status/diff/archive/delete plus explicit v1 upgrade-by-clone;
- persistent finite render jobs with submit/status/cancel.

Read-only MCP resources expose reviewed schemas and manifest-authorized artifacts/logs through opaque URIs. Dynamic lights, materials, formula-stack control, animations, GPU, voxel export, approved assets, netrender, and trusted code-bearing templates remain gated or blocked; they are not placeholder tools.

## Requirements

- Node.js `24.12.x` (see `.nvmrc`)
- exact Mandelbulber CLI `2.34`
- an administrator-reviewed executable SHA-256
- disjoint trusted-template and private work roots
- a dedicated restricted Windows account before production use

## Build and test

```powershell
nvm use 24.12.0
npm ci
npm run check
npm run build
```

## Configure and start

```powershell
$env:MANDELBULBER_EXECUTABLE = "C:\Program Files\Mandelbulber2\mandelbulber2.exe"
$env:MANDELBULBER_EXECUTABLE_ROOT = "C:\Program Files\Mandelbulber2"
$env:MANDELBULBER_EXECUTABLE_SHA256 = "<reviewed lowercase sha256>"
$env:MANDELBULBER_TEMPLATE_ROOT = "C:\mandelbulber-mcp\templates"
$env:MANDELBULBER_WORK_ROOT = "C:\mandelbulber-mcp\work"
$env:MANDELBULBER_CAPABILITY_PROFILE = "preview"

node .\dist\src\index.js
```

The only transport is MCP stdio. Keep stdout reserved for protocol messages. The administrator profile ceiling is one of `preview`, `creative`, `production`, `advanced`, or `restricted`; a client cannot elevate it.

A normal preview workflow is:

```text
probe -> inspect template -> clone -> patch with hash/revision
      -> validate -> render -> read verified artifact
```

## Safety defaults

- exact adapter: `mandelbulber-2.34-windows`
- PNG-only CPU stills, `5-512` per side and at most `262,144` pixels
- one render at a time, fixed 120-second timeout
- 8 MiB scene limit and 64 KiB stdout/stderr capture per stream
- managed logical paths only; no client executable, argv, shell, environment, host path, endpoint, script, or formula source
- hash/revision preconditions, byte-span edits, strict manifests/jobs, bounded audit/job storage, and process-tree termination

Mandelbulber 2.34 was observed resolving some Windows profile writes outside environment-variable overrides. The preview, camera, and finite-job paths are functionally verified, but production deployment remains blocked on a dedicated-account write inventory and privileged reparse-point tests.

## Documentation

- [Master implementation plan](docs/implementation-plan.md)
- [Operator guide](docs/operator-guide.md)
- [Tool and resource reference](docs/tool-reference.md)
- [Compatibility matrix](docs/compatibility.md)
- [Security model](docs/security-model.md)
- [Runtime verification matrix](docs/unresolved-tests.md)
- [Exact 2.34 implementation history](docs/implementation-plan-2.34.md)
