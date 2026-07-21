# Mandelbulber MCP operator guide

Status: **0.4 local Windows deployment; production hardening incomplete**

## Requirements

- Node.js `24.12.x`;
- exact Mandelbulber CLI `2.34`;
- an administrator-reviewed lowercase executable SHA-256;
- a read-only trusted template root;
- a separate private work root;
- a dedicated restricted Windows account before production use.

Template, work, and executable roots must exist, be disjoint where required, and not be symbolic links or junctions.

## Install and verify

```powershell
nvm use 24.12.0
npm ci
npm run check
npm run build
npm audit --omit=dev
```

The normal suite skips the installed-binary test and a privilege-dependent symlink case. A skip is not production evidence.

## Configuration

```powershell
$env:MANDELBULBER_EXECUTABLE = 'C:\Program Files\Mandelbulber2\mandelbulber2.exe'
$env:MANDELBULBER_EXECUTABLE_ROOT = 'C:\Program Files\Mandelbulber2'
$env:MANDELBULBER_EXECUTABLE_SHA256 = '<reviewed lowercase sha256>'
$env:MANDELBULBER_TEMPLATE_ROOT = 'C:\mandelbulber-mcp\templates'
$env:MANDELBULBER_WORK_ROOT = 'C:\mandelbulber-mcp\work'
$env:MANDELBULBER_CAPABILITY_PROFILE = 'preview'
```

The profile value must be `preview`, `creative`, `production`, `advanced`, or `restricted`. It is an administrator ceiling:

- `preview`: stable tools, discovery/workspaces/resources, three reviewed scalar edits, synchronous PNG preview;
- `creative`: adds semantic camera mutation;
- `production`: adds persistent finite CPU PNG jobs, currently under the same render limits as preview;
- `advanced` and `restricted`: reserved ceilings; unimplemented modules do not become available merely because the ceiling is higher.

Clients cannot provide or override any of these environment variables.

## Start

```powershell
node .\dist\src\index.js
```

The server uses stdout exclusively for MCP stdio. Supervisor messages belong on stderr or in host logs. Do not wrap the command in a script that accepts client-controlled flags.

## Validate the installed 2.34 adapter

Use disposable test roots:

```powershell
$env:MANDELBULBER_RUN_REAL_TEST = '1'
$env:MANDELBULBER_TEMPLATE_ROOT = (Resolve-Path '.runtime-tests\real\templates').Path
$env:MANDELBULBER_WORK_ROOT = (Resolve-Path '.runtime-tests\real\work').Path

npm run build
node --test dist/test/real-mandelbulber.test.js dist/test/real-disconnect.test.js
```

The two gated tests must pass probe, clone, safe patch, static validation, synchronous 64x48 render, semantic camera mutation/render, persistent finite-job render, explicit cancellation, and stdio-disconnect cleanup. Review the work root afterward; the tests intentionally retain managed evidence.

Run the direct CLI behavior harness separately:

```powershell
$env:MANDELBULBER_SOURCE_TEMPLATE = (
  Resolve-Path '..\mandelbulber2\mandelbulber2\deploy\share\mandelbulber2\toolbar\mandelbulb_power_2.fract'
).Path
$env:MANDELBULBER_HARDENING_ROOT = Join-Path (Resolve-Path '.').Path '.runtime-tests\hardening'
npm run test:runtime-hardening
```

See [unresolved-tests.md](unresolved-tests.md) for exact pass/blocked evidence.

## Operating workflows

Preview:

```text
probe -> template_list/inspect -> clone -> scene_get/patch
      -> validate -> render_preview -> read artifact resource
```

Creative camera:

```text
workspace_status -> camera_set(hash, revision) -> validate -> render_preview
```

Finite job:

```text
workspace_status -> render_submit(hash, revision) -> render_status
      -> artifact resource
```

Always pass the latest returned hash and manifest revision. A stale precondition is a concurrency conflict, not permission to overwrite.

## Workspace lifecycle

- New clones use strict manifest v2 and exact adapter/catalog metadata.
- Existing manifest v1 remains readable. `workspace_upgrade` clones/replays into v2 without mutating the source.
- Archive before deletion. `workspace_archive` makes the workspace immutable and issues a five-minute token.
- `workspace_delete` rechecks the archived tree and token. Templates are never writable or deletable.
- Back up the entire work root as application data. Do not edit manifests, job records, or `audit.jsonl` manually.
- Audit storage stops at 64 MiB; job records stop at 64 MiB; workspace creation stops when the 1 GiB workspace quota is exhausted. Plan external backup/rotation before those limits.

## Job recovery and shutdown

Normal timeout, cancellation, SIGINT/SIGTERM, MCP close, and stdio disconnect request termination of active owned work. The server waits for known active jobs during explicit shutdown.

After an unclean server crash, any persisted `running` job is marked `failed` with `JOB_INTERRUPTED`. The server does not kill the recorded PID after restart because Windows may have reused it. Run under a supervisor and dedicated account; production crash-orphan containment remains blocked until Windows Job Objects or an equivalent verified ownership primitive is integrated.

## Windows isolation requirement

Mandelbulber 2.34 was observed resolving default log/data locations below the real Windows profile even when `HOME`, `USERPROFILE`, `APPDATA`, and related variables were redirected. Environment-only isolation is insufficient.

Production deployment must use a dedicated nonadministrator account with:

- read/execute only on the admitted installation;
- read-only access to approved templates;
- full control only on its private profile and MCP work root;
- no access to operator projects, browsers, credentials, or unrelated profiles;
- outbound network denied for preview/creative/production;
- process, filesystem, memory, and disk limits applied by the supervisor/OS.

Complete the dedicated-account write inventory and privileged reparse-point matrix before claiming production readiness.

## Upgrade policy

Never relax the exact-version check. A newer Mandelbulber build requires a new immutable adapter entry with exact source anchors, reviewed executable admission, fixtures, protocol tests, and real-binary acceptance. Windows and Linux are separate adapters.

See [compatibility.md](compatibility.md), [tool-reference.md](tool-reference.md), [security-model.md](security-model.md), and the authoritative [implementation-plan.md](implementation-plan.md).
