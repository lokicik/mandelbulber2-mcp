# Mandelbulber MCP operator guide

Status: **0.1 local Windows deployment**

## Requirements

- Node.js `24.12.x`;
- exact Mandelbulber CLI version `2.34`;
- reviewed executable SHA-256;
- read-only trusted template root;
- separate private writable work root;
- dedicated restricted Windows account for production use.

## Build and verify

```powershell
nvm use 24.12.0
npm ci
npm run check
npm run build
```

The normal suite skips the real-binary test unless explicitly enabled. See
[`unresolved-tests.md`](unresolved-tests.md) for the real acceptance and
hardening commands.

## Required configuration

```powershell
$env:MANDELBULBER_EXECUTABLE = 'C:\Program Files\Mandelbulber2\mandelbulber2.exe'
$env:MANDELBULBER_EXECUTABLE_ROOT = 'C:\Program Files\Mandelbulber2'
$env:MANDELBULBER_EXECUTABLE_SHA256 = '<reviewed lowercase sha256>'
$env:MANDELBULBER_TEMPLATE_ROOT = 'C:\mandelbulber-mcp\templates'
$env:MANDELBULBER_WORK_ROOT = 'C:\mandelbulber-mcp\work'
```

All paths are administrator configuration. Clients receive logical paths only.
Template and work roots must exist, be disjoint, and not be links/junctions.

## Start

```powershell
node .\dist\src\index.js
```

The server uses stdout exclusively for MCP stdio. Route process supervision and
server diagnostics through stderr/host logging without mixing them into stdout.

## Normal workflow

```text
probe -> inspect trusted template -> clone -> patch with expected hash
      -> validate -> render preview -> consume verified artifact metadata
```

Every client should pass the latest returned hash to the next mutating or render
operation. A stale hash is a concurrency failure, not a retry hint to overwrite.

## Windows isolation warning

Mandelbulber 2.34 was observed resolving its default log/data locations below the
real Windows profile even when common profile environment variables were
overridden. Environment-only isolation is insufficient.

Production deployment must use a dedicated restricted account with:

- read/execute on the admitted installation;
- read-only access to approved templates;
- full control only on its private profile/work roots;
- no operator project, credential, or unrelated profile access;
- outbound network denied for preview/creative/production work.

Complete the account write inventory in
[`unresolved-tests.md`](unresolved-tests.md) before production release.

## Operations

- Back up the work root as application data; do not edit manifests manually.
- Treat `audit.jsonl` as security telemetry with restricted read access.
- Rotate/archive workspaces before quota exhaustion; 0.1 has no deletion tool.
- Recompute and review executable SHA-256 after every Mandelbulber update.
- Do not relax exact-version checks to admit a newer package.
- Never use `--touch` on templates or managed scenes.
- Do not add client-controlled CLI flags through wrapper scripts.

## Upgrade policy

0.1 supports only exact 2.34. A new Mandelbulber version requires a separate
adapter, source review, fixtures, and real-binary suite. Manifest v1 workspaces
remain unchanged until the explicit 0.2 upgrade-by-clone feature exists.

See [`compatibility.md`](compatibility.md), [`tool-reference.md`](tool-reference.md),
and [`security-model.md`](security-model.md).
