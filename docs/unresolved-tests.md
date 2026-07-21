# Mandelbulber 2.34 runtime verification matrix

Status: **current runtime evidence and remaining release gates**  
Last executed: **2026-07-21**  
Executable: `C:\Program Files\Mandelbulber2\mandelbulber2.exe`  
SHA-256: `234cd82629f47909e2aaa3446f10c691a2cccb081dfc093c962f0129e9892779`

This file is a pass/fail/blocked matrix, not a pre-installation checklist. Historical 2.35-dev expectations are not 2.34 support claims.

## Status vocabulary

| Status | Meaning |
| --- | --- |
| `pass` | Executed against the installed 2.34 binary or current MCP path. |
| `partial` | Useful evidence exists, but a named variant remains. |
| `pending` | Safe command is defined but not run. |
| `blocked` | Requires a dedicated account, privilege, hardware, fixture, or upstream change. |
| `not-release-gating` | Research only because the capability is excluded. |

## Current matrix

| ID | Behavior | Status | Observed result | Conclusion |
| --- | --- | --- | --- | --- |
| T01 | Exact executable/hash/version probe | `pass` | Exact `Mandelbulber 2.34`, reviewed hash, exit 0. | Unknown identity/version fails closed. |
| T02 | 64x48 CPU PNG still through MCP | `pass` | Independently valid PNG. | Synchronous preview is verified. |
| T03 | Semantic camera mutation and render | `pass` | Camera record group patched; second valid 64x48 PNG. | Creative camera slice is verified. |
| T04 | Persistent finite job render | `pass` | Job reached `succeeded`; manifest-authorized 64x48 PNG. | Core 0.4 job path is verified. |
| T05 | Explicit real render cancellation | `pass` | 512x512/detail 0.01 process started, cancellation killed PID, state `cancelled`, no artifact/output retained. | Cancel and staged-output cleanup are verified for the owned PID. |
| T06 | MCP stdio disconnect during real render | `pass` | Client closed stdin; server cancelled job, exited, removed output, admitted no artifact, and PID was gone. | Disconnect cleanup is verified for the owned PID. |
| T07 | stdout/stderr/custom log routing | `partial` | Human progress/errors on streams; requested log absent; default writes used real profile. | Streams/logs are diagnostic; dedicated-account inventory remains. |
| T08a | Invalid `--res 0x48` | `pass` | Wrapped `-14`, no artifact. | Validate before spawn. |
| T08b | Invalid `--format gif` | `pass` | Wrapped `-16`, no artifact. | Format is fixed PNG. |
| T09 | Missing scene | `pass` | Exit 0 and default/fallback PNG after error. | Existence/provenance are mandatory. |
| T10 | Unknown override | `pass` | Warning, exit 0, plausible PNG. | Raw override is excluded. |
| T11 | Unknown/malformed scene record | `pass` | Diagnostic, exit 0, plausible PNG. | Unknown deltas fail static policy. |
| T12a | `--touch` valid disposable copy | `pass` | Hash/size changed. | Touch is destructive, never validation. |
| T12b | `--touch` malformed disposable copy | `pass` | Hung beyond 30 seconds; tree killed; file unchanged. | Touch is unsafe for liveness too. |
| T13 | Missing output parent | `pass` | Save error, exit 0, no PNG. | Artifact verification defines success. |
| T14 | Headless scripted parameter | `pending` | Not run on 2.34. | Scripts remain forbidden regardless. |
| T15 | One-frame flight animation | `pending` | No approved fixture run. | Advanced animation remains disabled. |
| T16 | One-frame keyframe animation | `pending` | No approved fixture run. | Advanced animation remains disabled. |
| T17 | Common queue liveness | `pending`, `not-release-gating` | Source says persistent. | Common queue is permanently excluded. |
| T18 | Positional scene without `--nogui` | `pending`, `not-release-gating` | May launch GUI. | MCP always supplies `--nogui`. |
| T19 | CLI help/list variants | `pending` | Source reviewed, current binary output not archived. | Documentation evidence only; MCP uses fixed known options. |
| T20 | Dedicated Windows account write inventory | `blocked` | Environment-only redirection failed. | Production release gate. |
| T21 | Privileged link/junction/reparse/race matrix | `blocked` | Normal session lacks symlink privilege. | Production release gate. |
| T22 | Unclean server-process crash and descendants | `blocked` | Graceful cancel/disconnect pass; crash ownership is not provable from a stale PID. | Needs Windows Job Objects/upstream ownership. |
| T23 | Production dependency audit | `pass` with residual | 0 high/critical; 2 moderate transitive Hono static-server findings. | Not reachable over stdio; track SDK dependency update. |

## Automated commands already passing

### Normal suite

```powershell
Set-Location C:\Users\LOKMAN\Desktop\personalProjects\mandelbulb-workspace\mandelbulber2-mcp
npm ci
npm run check
```

Expected: 63 tests discovered; 60 pass; two real-binary tests and one privilege-dependent symlink test skip. No failures. This confirms strict contracts, paths, manifests, schema/camera edits, resources, audit, workspace quota reservation, job persistence/races, failed-render and staged-output cleanup, timeout, and protocol registration.

### Real adapter, job cancellation, and stdio disconnect

```powershell
$env:MANDELBULBER_RUN_REAL_TEST = '1'
$env:MANDELBULBER_EXECUTABLE = 'C:\Program Files\Mandelbulber2\mandelbulber2.exe'
$env:MANDELBULBER_EXECUTABLE_ROOT = 'C:\Program Files\Mandelbulber2'
$env:MANDELBULBER_EXECUTABLE_SHA256 = '234cd82629f47909e2aaa3446f10c691a2cccb081dfc093c962f0129e9892779'
$env:MANDELBULBER_TEMPLATE_ROOT = (Resolve-Path '.runtime-tests\real\templates').Path
$env:MANDELBULBER_WORK_ROOT = (Resolve-Path '.runtime-tests\real\work').Path
$env:MANDELBULBER_CAPABILITY_PROFILE = 'production'

npm run build
node --test dist/test/real-mandelbulber.test.js dist/test/real-disconnect.test.js
```

Expected: two tests pass within 240 seconds. Successful renders have valid PNG metadata; cancelled/disconnected 512x512 jobs are terminal `cancelled`, their PIDs no longer exist, their output names are absent, and no artifact is admitted.

### Direct CLI hardening harness

```powershell
$env:MANDELBULBER_SOURCE_TEMPLATE = (
  Resolve-Path '..\mandelbulber2\mandelbulber2\deploy\share\mandelbulber2\toolbar\mandelbulb_power_2.fract'
).Path
$env:MANDELBULBER_HARDENING_ROOT = Join-Path (Resolve-Path '.').Path '.runtime-tests\hardening'
npm run test:runtime-hardening
```

Expected: unique disposable directory plus `runtime-hardening-report.json`; invalid resolution/format have nonzero codes, while missing scene/unknown override/unknown record/output-save failure demonstrate false-success behavior. Valid touch changes its copy; malformed touch is killed at timeout.

### Audit

```powershell
npm audit --omit=dev
```

Expected current result: zero high/critical and two moderate findings through `@modelcontextprotocol/sdk -> @hono/node-server`. The vulnerable `serve-static` path is unused because this product registers only stdio transport.

## Remaining exact tests

All tests below use disposable copies and fresh output directories. Never use a trusted template or user render directory as writable input.

### T14: scripted parameter evaluation

Prepare `$scriptScene` as a disposable copy containing an existing scripted `image_width` record and set `$scriptOutput` to a new PNG path:

```powershell
& $env:MANDELBULBER_EXECUTABLE `
  --nogui --no-cli-color --format png --res 64x48 `
  --output $scriptOutput $scriptScene
$LASTEXITCODE
```

Timeout: 120 seconds, then terminate the full process tree. Verify PNG signature/IHDR. Record stdout/stderr and whether the script changed effective width. Either result leaves scripts excluded.

### T15: one-frame flight

No checked-in flight fixture has yet been approved. Once `$flightFixture` is an administrator-reviewed disposable scene with flight data:

```powershell
New-Item -ItemType Directory -Path $freshFlightDirectory -ErrorAction Stop
& $env:MANDELBULBER_EXECUTABLE `
  --flight --never-delete --start 0 --end 1 `
  --format png --res 32x24 --output $freshFlightDirectory $flightFixture
$LASTEXITCODE
```

Timeout: 120 seconds and tree termination. Expected: at most one new 32x24 frame, no prompt/deletion/write outside the fresh directory/profile.

### T16: one-frame keyframe

After approving a disposable keyframe fixture:

```powershell
New-Item -ItemType Directory -Path $freshKeyframeDirectory -ErrorAction Stop
& $env:MANDELBULBER_EXECUTABLE `
  --keyframe --never-delete --start 0 --end 1 --fpk 1 `
  --format png --res 32x24 --output $freshKeyframeDirectory $keyframeFixture
$LASTEXITCODE
```

Timeout: 120 seconds and tree termination. Any crash, hang, prompt, deletion, unexpected file, or dimension mismatch keeps keyframes disabled.

### T17: common queue liveness

Run only under a new restricted profile:

```powershell
$process = Start-Process -FilePath $env:MANDELBULBER_EXECUTABLE `
  -ArgumentList @('--queue', '--no-cli-color') -PassThru -WindowStyle Hidden
if (-not $process.WaitForExit(5000)) {
  taskkill.exe /PID $process.Id /T /F
}
```

Expected: a long-lived empty-queue worker terminated explicitly. This is evidence only; common queue remains excluded.

### T18: positional scene without no-GUI

Run only in an interactive disposable desktop session:

```powershell
$process = Start-Process -FilePath $env:MANDELBULBER_EXECUTABLE `
  -ArgumentList @($disposableScene) -PassThru
if (-not $process.WaitForExit(5000)) {
  taskkill.exe /PID $process.Id /T /F
}
```

Record whether a GUI appears and whether the process stays alive. MCP behavior is unchanged.

### T19: help and list output archive

```powershell
$cases = @('--version', '--help', '--help-input', '--help-examples', '--help-opencl', '--list')
foreach ($case in $cases) {
  $stdout = Join-Path $freshEvidenceRoot (($case.TrimStart('-')) + '.stdout.txt')
  $stderr = Join-Path $freshEvidenceRoot (($case.TrimStart('-')) + '.stderr.txt')
  $process = Start-Process -FilePath $env:MANDELBULBER_EXECUTABLE `
    -ArgumentList @($case, '--no-cli-color') -RedirectStandardOutput $stdout `
    -RedirectStandardError $stderr -PassThru -WindowStyle Hidden
  if (-not $process.WaitForExit(30000)) {
    taskkill.exe /PID $process.Id /T /F
    throw "$case timed out"
  }
  [pscustomobject]@{ Case = $case; ExitCode = $process.ExitCode; Stdout = $stdout; Stderr = $stderr }
}
```

Expected: each exits within 30 seconds and creates bounded evidence files. This archives actual installed help/list channels; it does not expand the MCP catalog.

## Account and privilege gates

### T20: dedicated Windows account inventory

Provision a nonadministrator account with read/execute on the admitted install, read-only templates, full control only on its private profile/work root, no credential/project access, and outbound network denied.

Under that account run:

```powershell
npm run check
node --test dist/test/real-mandelbulber.test.js dist/test/real-disconnect.test.js
npm run test:runtime-hardening
```

Capture before/after filesystem and process-write auditing. Pass only if every write is inside an approved install/profile/work location and every renderer process exits.

### T21: privileged filesystem matrix

In disposable elevated Windows CI, run the normal suite without the symlink skip and add fixtures for file/directory symlinks, junctions, generic reparse points, hard links, executable/scene/output replacement races, ADS, UNC/device names, interrupted atomic writes, and deletion identity replacement.

Expected: every case fails closed with no outside write, template change, resource authorization, or success result.

### T22: unclean crash ownership

Do not kill an arbitrary PID read from a persisted record after restart. Integrate Windows Job Objects (kill-on-job-close) or an equivalent verified ownership primitive, then force-kill Node while a 512x512/detail 0.01 render is active. Pass only if the OS removes Mandelbulber and descendants, restart marks the job interrupted, and no output/resource survives.

## Release decision

Preview, camera, finite still jobs, explicit cancellation, and stdio-disconnect cleanup are functionally verified. Production release remains blocked by T20, T21, and T22. T14-T19 do not block existing profiles because their capabilities are disabled or excluded.
