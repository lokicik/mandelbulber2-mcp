# Mandelbulber 2.34 runtime verification matrix

Status: **current runtime evidence and remaining release gates**
Last executed: **2026-07-21**
Executable: `C:\Program Files\Mandelbulber2\mandelbulber2.exe`
Executable SHA-256: `234cd82629f47909e2aaa3446f10c691a2cccb081dfc093c962f0129e9892779`

This matrix replaces the pre-installation checklist. Historical 2.35-dev
expectations are not runtime support claims. The authoritative product roadmap is
[`implementation-plan.md`](implementation-plan.md).

## Status vocabulary

| Status | Meaning |
| --- | --- |
| `pass` | Executed against the installed 2.34 executable; conclusion recorded. |
| `partial` | Core behavior executed, but a privileged/account/platform variant remains. |
| `pending` | Safe exact command exists but has not been executed. |
| `blocked` | Requires a dedicated account, privilege, hardware, or upstream change. |
| `not-release-gating` | Diagnostic research only; capability remains disabled. |

## Automated hardening harness

The tracked harness runs only fixed test cases, uses `spawn()` without a shell,
copies the trusted template, and writes to a caller-configured disposable root.

```powershell
Set-Location C:\Users\LOKMAN\Desktop\personalProjects\mandelbulb-workspace\mandelbulber2-mcp

$env:MANDELBULBER_EXECUTABLE = 'C:\Program Files\Mandelbulber2\mandelbulber2.exe'
$env:MANDELBULBER_SOURCE_TEMPLATE = (
  Resolve-Path '..\mandelbulber2\mandelbulber2\deploy\share\mandelbulber2\toolbar\mandelbulb_power_2.fract'
).Path
$env:MANDELBULBER_HARDENING_ROOT = Join-Path (Resolve-Path '.').Path '.runtime-tests\hardening'

npm run test:runtime-hardening
```

Every run creates a unique directory and writes
`runtime-hardening-report.json`. Review the report before deleting disposable
data.

## Current matrix

| ID | Behavior | Status | Observed 2.34 result | MCP conclusion |
| --- | --- | --- | --- | --- |
| T01 | Exact executable/version probe | `pass` | Exact `Mandelbulber 2.34`, admitted hash, exit 0. | Unknown versions/hashes fail closed. |
| T02 | 64x48 CPU PNG still | `pass` | Process exited; independently valid 64x48 PNG. | Real preview path is admitted. |
| T03 | stdout/stderr/custom log routing | `partial` | Human progress/errors on stdout/stderr; requested log absent. Default log resolved below the real Windows profile. | Streams/logs are diagnostic only; dedicated-account inventory remains. |
| T04a | Invalid `--res 0x48` | `pass` | Exit `4294967282` (wrapped `-14`), no artifact. | Server validates dimensions before spawn. |
| T04b | Invalid `--format gif` | `pass` | Exit `4294967280` (wrapped `-16`), no artifact. | Client cannot select arbitrary formats. |
| T05 | Missing scene | `pass` | Exit 0 and a 1,410-byte PNG after a header error/default-scene fallback. | Existence, identity, and provenance checks are mandatory. |
| T06 | Unknown override | `pass` | Warning, exit 0, valid-looking PNG. | Arbitrary `--override` remains excluded. |
| T07 | Unknown `.fract` record | `pass` | Error/warning, exit 0, valid-looking PNG. | Static validator must reject malformed/unknown deltas. |
| T08a | `--touch` valid disposable scene | `pass` | Exit 0; hash and size changed from 810 to 786 bytes. | `--touch` is destructive canonical rewriting, never validation. |
| T08b | `--touch` malformed disposable scene | `pass` | Did not exit in 30 seconds; killed as a tree; file unchanged and unknown record remained. | `--touch` is also unsafe for malformed-input liveness. |
| T09 | Missing output parent | `pass` | Save error, exit 0, no PNG. | Artifact verification—not exit/stdout—defines success. |
| T10 | Headless-still script evaluation | `pending` | Not executed on current 2.34 package. | Scripts remain forbidden regardless. |
| T11 | One-frame flight animation | `pending` | Not executed. | Advanced profile remains disabled. |
| T12 | One-frame keyframe animation | `pending` | Not executed; 2.34 source has an additional headless risk. | Advanced profile remains disabled. |
| T13 | Real common-queue liveness/cleanup | `pending`, `not-release-gating` | Source says persistent; real isolated-profile run pending. | Common queue remains permanently excluded. |
| T14 | Positional scene without `--nogui` | `pending`, `not-release-gating` | May open GUI; manual isolated session required. | MCP always supplies `--nogui`. |
| T15 | Dedicated Windows account write inventory | `blocked` | Environment-only profile redirection failed; writes resolved below the real profile. | Production release requires restricted-account evidence. |
| T16 | Privileged symlink/junction/hard-link matrix | `blocked` | Normal test session lacks symlink privilege. | Run in privileged disposable CI; never hide as ordinary pass. |
| T17 | Real cancellation/descendant cleanup | `partial` | Process-runner timeout/tree-kill tests pass; malformed real `--touch` was killed successfully. Explicit render cancellation/disconnect remains. | Job release requires real cancellation and descendant proof. |

The two render artifact sizes in this matrix can vary between runs. Valid PNG
structure, requested dimensions, containment, size bounds, and SHA-256 capture
are the acceptance conditions; a predetermined PNG hash is not.

## Exact remaining safe commands

Use a new disposable hardening run directory. Never point these commands at a
template or user render directory.

### T10 — script evaluation in direct headless still

Create a disposable scene containing a scripted `image_width` record, then run:

```powershell
& $env:MANDELBULBER_EXECUTABLE `
  --nogui --no-cli-color --format png `
  --output $scriptOutput $scriptScene
```

Expected diagnostic conclusion:

- width 64 means the stored script was not evaluated in direct still mode;
- width 128 means a runtime evaluation path exists;
- either result keeps scripts excluded from client input.

Timeout: 120 seconds. Verify the PNG signature/IHDR through the same byte parser
used by the real integration test.

### T11 — bounded flight animation

```powershell
& $env:MANDELBULBER_EXECUTABLE `
  --flight --never-delete --start 0 --end 1 `
  --format png --res 32x24 --output $freshFlightDirectory $flightFixture
```

Timeout: 120 seconds, followed by process-tree termination. Expected artifact is
at most one new 32x24 frame in the fresh directory. Record all files, channels,
exit behavior, and whether existing content was touched.

### T12 — bounded keyframe animation

```powershell
& $env:MANDELBULBER_EXECUTABLE `
  --keyframe --never-delete --start 0 --end 1 --fpk 1 `
  --format png --res 32x24 --output $freshKeyframeDirectory $keyframeFixture
```

Timeout: 120 seconds with tree cleanup. Any crash, hang, prompt, deletion, or
unexpected artifact keeps keyframes disabled for the 2.34 adapter.

### T13 — common queue liveness

Run only under a fresh dedicated profile with an empty queue:

```powershell
& $env:MANDELBULBER_EXECUTABLE --queue --no-cli-color
```

Terminate the complete process tree after five seconds. The expected result is a
long-lived empty-queue worker. This records evidence only; common queue mode is a
permanent exclusion.

### T14 — positional scene without explicit no-GUI

Run only in an interactive disposable desktop session because it may open a GUI:

```powershell
& $env:MANDELBULBER_EXECUTABLE $disposableScene
```

Terminate after five seconds. This resolves the parser-help discrepancy only;
the MCP always uses explicit `--nogui`.

## Privileged and account-gated matrix

### T15 — dedicated Windows account

Provision a nonadministrator account with:

- read/execute on the admitted installation;
- read-only access to the trusted template root;
- full control only on its dedicated work/profile root;
- no access to operator projects or credentials;
- outbound network denied for preview/creative/production workers.

Run probe, full 64x48 workflow, invalid-input harness, timeout, and cancellation.
Capture a before/after file inventory of the account profile, work root, and any
write auditing outside them. Release passes only if every write is in an approved
profile/work location.

### T16 — links, identity, and races

In a disposable privileged Windows CI job, test:

- scene/template/output symlinks;
- directory junctions and generic reparse points;
- hard links from managed files to outside files;
- executable replacement between admission and spawn;
- scene/template replacement between hash and mutation/render;
- output replacement while the renderer is running;
- interrupted manifest/scene atomic replacements.

Every case must fail without an outside write, template change, or success result.
Record exact fixture paths and verify cleanup stays below the disposable root.

## Release decision

The 0.1 implementation is functionally verified but not production-hardened until
T15, T16, and the remaining T17 cancellation/disconnect cases pass. T10-T14 do not
block the default preview profile because those capabilities remain disabled or
excluded. They block only the corresponding advanced adapter capability.
