# Operator guide

Last reconciled: **2026-08-09**
Supported runtime: **exact Mandelbulber 2.34 on Windows x64**

## Install

```powershell
nvm use 24.12.0
npm ci
npm run check
npm run build
```

The server uses MCP stdio only. Never redirect application diagnostics to stdout.

## Required configuration

```powershell
$env:MANDELBULBER_EXECUTABLE = 'C:\Program Files\Mandelbulber2\mandelbulber2.exe'
$env:MANDELBULBER_EXECUTABLE_ROOT = 'C:\Program Files\Mandelbulber2'
$env:MANDELBULBER_EXECUTABLE_SHA256 = '<reviewed lowercase sha256>'
$env:MANDELBULBER_TEMPLATE_ROOT = 'C:\mandelbulber-mcp\templates'
$env:MANDELBULBER_WORK_ROOT = 'C:\mandelbulber-mcp\work'
$env:MANDELBULBER_CAPABILITY_PROFILE = 'preview'
```

Template/work roots must exist, be absolute, canonical, disjoint directories. Templates are administrator-managed inputs; work is private mutable state. The executable path must be below its root and match the exact hash/version.

Start after building:

```powershell
node .\dist\src\index.js
```

## Profiles

| Profile | Current effect |
| --- | --- |
| `preview` | stable workflow, schema/workspaces/resources, synchronous/queued preview stills |
| `creative` | preview plus reviewed camera/quality/light/material/formula controls |
| `production` | creative plus administrator-bounded larger still jobs, only when explicitly enabled |
| `advanced` | creative plus bounded finite camera/roll/light/material/Mandelbulb-power animation jobs |
| `restricted` | no netrender/code-bearing tools; blocked upstream |

The client cannot raise the configured ceiling.

## Production configuration

Production is fail-closed and is not qualified for 1.0 until the deployment/signing gates pass.

```powershell
$env:MANDELBULBER_CAPABILITY_PROFILE = 'production'
$env:MANDELBULBER_PRODUCTION_ENABLED = 'true'
$env:MANDELBULBER_DEDICATED_ACCOUNT_CONFIRMED = 'true'
$env:MANDELBULBER_SUPERVISOR = 'C:\mandelbulber-mcp\native\win32-x64\mandelbulber-supervisor.exe'
$env:MANDELBULBER_SUPERVISOR_SHA256 = '<reviewed helper sha256>'
```

Do not set `MANDELBULBER_DEDICATED_ACCOUNT_CONFIRMED` until `npm run check:windows-production` passes under the actual service identity and write auditing is archived. This setting is only an operator assertion: the native helper still repeats the root/ACL host check before every production render.

Optional limits may only lower or stay within compiled ceilings:

```powershell
$env:MANDELBULBER_PRODUCTION_MAX_DIMENSION = '2048'
$env:MANDELBULBER_PRODUCTION_MAX_PIXELS = '4194304'
$env:MANDELBULBER_PRODUCTION_TIMEOUT_MS = '600000'
$env:MANDELBULBER_PRODUCTION_MAX_PNG_BYTES = '268435456'
$env:MANDELBULBER_PRODUCTION_MEMORY_BYTES = '4294967296'
$env:MANDELBULBER_PRODUCTION_PROCESS_LIMIT = '4'
$env:MANDELBULBER_RENDER_CONCURRENCY = '1'
$env:MANDELBULBER_WORK_ROOT_QUOTA_BYTES = '10737418240'
$env:MANDELBULBER_JOB_RETENTION_DAYS = '30'
```

Invalid settings prevent startup. Clients cannot override them.

## Finite animation configuration

Animations are disabled unless the profile is `advanced` or higher and all five encoder settings plus the Win32 supervisor are configured. Point to real binaries, not package-manager shim executables, and review the hashes after every update.

```powershell
$env:MANDELBULBER_CAPABILITY_PROFILE = 'advanced'
$env:MANDELBULBER_SUPERVISOR = 'C:\mandelbulber-mcp\native\win32-x64\mandelbulber-supervisor.exe'
$env:MANDELBULBER_SUPERVISOR_SHA256 = '<reviewed helper sha256>'
$env:MANDELBULBER_ENCODER_ROOT = 'C:\ffmpeg\bin'
$env:MANDELBULBER_FFMPEG = 'C:\ffmpeg\bin\ffmpeg.exe'
$env:MANDELBULBER_FFMPEG_SHA256 = '<reviewed lowercase sha256>'
$env:MANDELBULBER_FFPROBE = 'C:\ffmpeg\bin\ffprobe.exe'
$env:MANDELBULBER_FFPROBE_SHA256 = '<reviewed lowercase sha256>'
```

The server rechecks FFmpeg, FFprobe, and supervisor identity/hash on submission and execution. It uses fixed H.264/yuv420p settings. The MCP client cannot choose the encoder, codec, preset, CRF, filter, native path, or timeout.

Reproduce the checked-in 10-second camera-bank/three-light/material/power-morph workflow after building:

```powershell
npm run test:real-animation
```

The command requires the exact executable/template/work/supervisor/encoder environment above. It renders 120 verified 320×240 PNG frames, packages a 12 FPS MP4, reads the opaque MCP resource, and checks its SHA-256/size against the admitted artifact. The current harness also proves formula ID/power provenance before rendering.

## Restricted Windows account and ACL setup

Create a dedicated standard user through normal Windows administration policy. Do not add it to Administrators. Give it:

- read/execute only on the Mandelbulber install and signed helper;
- read only on reviewed templates;
- modify/full-control only on its private work/profile/temp roots;
- no access to source repositories, operator credentials, or unrelated user profiles;
- outbound network denied by policy.

Use `icacls` or enterprise ACL tooling to remove inherited write rights and grant the service SID explicitly. Verify the effective identity—not only the operator account—with:

```powershell
whoami /user
whoami /groups
npm run check:windows-production
```

The checker emits `windows-production-check.json` below the work root. Every check must be true. It performs disposable create/delete probes in install/template/work roots; schedule it only during deployment/verification.

Mandelbulber 2.34 can resolve writes to the real Windows profile despite `HOME`/`USERPROFILE` overrides. Always run it under the dedicated identity and inventory writes with Process Monitor or equivalent auditing.

## Normal workflow

```text
mandelbulber_probe
  -> template_list / fract_inspect
  -> fract_clone
  -> scene_get / scene_patch / camera_set / light_manage / material_manage / formula_stack_set
  -> fract_validate (static subset)
  -> fract_render_preview / render_submit / animation_submit
  -> render_status / animation_status / resource read
```

Every mutation uses the current scene SHA-256 and revision. On stale results, call `workspace_status`/`scene_get`, review, and retry; never blindly replay against a changed scene.

## Jobs

`render_submit` accepts `renderClass: preview|production` and an optional safe `idempotencyKey`. The same key/request returns the existing job; a changed request returns `JOB_IDEMPOTENCY_CONFLICT`.

Use `render_cancel` for queued/running jobs. Timeout/cancel/shutdown terminates the native Job Object and its renderer descendants. Restart reconciliation fails interrupted work, completes exact prepared transactions, removes unadmitted staged output, or quarantines contradictory workspaces.

Use `animation_cancel` for finite video jobs. Frame scenes/PNGs are staging-only and are removed after MP4 admission; failed/cancelled work exposes no video. The final artifact is admitted only after exact FFprobe metadata and hash verification.

A quarantined workspace is read-only and cannot be cleared by an MCP client. Preserve its manifest/job/transaction/audit files for administrator investigation.

## Workspace lifecycle

- New clones use manifest v2/catalog v2.
- Legacy workspaces are readable and only upgraded by `workspace_upgrade`, which clones.
- Archive makes a workspace immutable and returns a five-minute deletion token.
- Delete requires the current token and fresh link/identity scan.
- Templates can never be archived, overwritten, or deleted through MCP.

Back up workspaces only while the server is stopped or with a filesystem-consistent snapshot. Preserve manifests, jobs, transactions, audit, scenes, outputs, and profiles together.

## Verification

```powershell
npm ci
npm run check
npm audit --omit=dev
npm run test:runtime-hardening
npm run test:real-crash-containment
npm run test:real-animation
npm run check:windows-production
```

The real-render commands and exact expected results are in [unresolved-tests.md](unresolved-tests.md).

## Troubleshooting

| Diagnostic | Meaning/action |
| --- | --- |
| `EXECUTABLE_UNAVAILABLE` | configured file/root/hash is missing or inadmissible |
| `EXECUTABLE_IDENTITY_CHANGED` | executable hash/identity changed; stop and review |
| `EXECUTABLE_VERSION_MISMATCH` | CLI did not report exact 2.34 |
| `SUPERVISOR_UNAVAILABLE` / `SUPERVISOR_IDENTITY_CHANGED` | helper missing or hash mismatch |
| `SUPERVISOR_HOST_UNSAFE` | identity, NTFS/reparse topology, work-root write, or executable/template read-only check failed |
| `ENCODER_UNAVAILABLE` / `ENCODER_IDENTITY_CHANGED` | FFmpeg/FFprobe configuration, regular-file identity, containment, or hash failed |
| `ARTIFACT_INVALID_MP4` / `ARTIFACT_VIDEO_MISMATCH` | MP4 container or exact FFprobe metadata failed |
| `ANIMATION_INTERRUPTED` | startup failed an unfinished animation and exposed no partial artifact |
| `POLICY_UNSUPPORTED_CAPABILITY` | selected render/control exceeds administrator profile/configuration |
| `POLICY_QUOTA_EXCEEDED` | dimension/storage/process policy rejected the request |
| `WORKSPACE_STALE_REVISION` / `PATCH_STALE_HASH` | refresh state before retrying |
| `WORKSPACE_QUARANTINED` | administrator investigation required |
| `JOB_INTERRUPTED` | startup recovered a running record; no artifact was trusted |
| `JOB_TRANSACTION_FAILED` | artifact/job evidence conflicted; workspace may quarantine |
| artifact diagnostics | exit/stdout cannot override failed PNG/containment verification |

Requested Mandelbulber log files may be absent. Treat bounded stdout/stderr and audit operation IDs as diagnostics, not success evidence.

## Prohibited operation

Never expose or add client fields for host paths, raw argv, overrides, executable/encoder/codec selection, environment, network endpoints, scripts, custom formula source, common queue, or GUI control. Future assets/expanded animations/voxel/GPU/version/platform support must use the separate reviewed modules in the master plan.
