# Mandelbulber 2.34 runtime verification matrix

Last reconciled/executed: **2026-08-09**
Executable: `C:\Program Files\Mandelbulber2\mandelbulber2.exe`
SHA-256: `234cd82629f47909e2aaa3446f10c691a2cccb081dfc093c962f0129e9892779`

This is a pass/fail/blocked runtime ledger. It separates completed evidence from tests that still require a restricted account, elevated CI, approved fixtures, signing material, or upstream support.

## Matrix

| ID | Behavior | Status | Current evidence/conclusion |
| --- | --- | --- | --- |
| T01 | exact executable/hash/version | `pass` | exact `Mandelbulber 2.34`; unknown identity/version fails closed |
| T02 | 64×48 CPU preview | `pass` | independently verified PNG |
| T03 | camera mutation/render | `pass` | reviewed record group renders |
| T04 | finite preview job | `pass` | persisted job and manifest-authorized PNG |
| T05 | explicit real cancellation | `pass` | PID gone; no staged output/artifact |
| T06 | stdio disconnect | `pass` | server cancels/settles and renderer exits |
| T07 | requested log/profile routing | `partial` | requested log absent; real profile writes observed; dedicated inventory required |
| T08 | invalid resolution/format | `pass` | nonzero wrapped exits, no artifact |
| T09 | missing scene | `pass` | exit 0 and fallback PNG; provenance mandatory |
| T10 | unknown override | `pass` | exit 0/plausible PNG; raw override excluded |
| T11 | unknown record | `pass` | exit 0/plausible PNG; unknown deltas rejected |
| T12 | valid/malformed `--touch` | `pass` | valid rewrites; malformed hangs until timeout |
| T13 | missing output parent | `pass` | exit 0/no PNG; artifact verification defines success |
| T14 | scripted parameter | `pending`, not release-gating | scripts stay excluded regardless |
| T15 | one-frame flight | `pending` post-1.0 | approved fixture absent |
| T16 | one-frame keyframe | `pending` post-1.0 | approved fixture absent |
| T17 | common queue liveness | `pending`, excluded | common queue permanently excluded |
| T18 | positional scene without `--nogui` | `pending`, excluded | GUI behavior cannot affect fixed MCP argv |
| T19 | help/list modes | `pass` | all six exit 0, stdout only, bounded; `--list` 37,371 bytes |
| T20 | dedicated account/ACL/write inventory | `blocked-external` | deployment checker and per-launch native gate work; development template root is correctly rejected as writable |
| T21a | junction/hard-link/ADS/UNC/device matrix | `pass` | current Windows tests fail closed |
| T21b | privileged symlink/generic reparse/mount/race matrix | `blocked-external` | elevated disposable CI required |
| T22 | unclean Node crash with real renderer | `pass` | helper and renderer gone; no PNG |
| T23 | dependency audit | `pass with residual` | 0 high/critical; 2 moderate Hono static-server findings, stdio path only |
| T24 | 640×480 production-class real render | `historical pre-gate pass` | policy/artifact path accepted the PNG before final ACL enforcement; current writable development root is rejected |
| T25 | signed helper | `blocked-external` | no Authenticode certificate supplied |
| T26 | finite 10-second animation | `pass` | 120/120 PNG frames; H.264/yuv420p 320×240 at 12 FPS; exact 10.000 s MP4; opaque resource SHA match |
| T27 | complex morphing animation | `pass` | six camera-bank keyframes, three richer lights, material highlights, Mandelbulb power 2→5→2; five QA frames inspected |

## Reproduce the normal suite

```powershell
Set-Location C:\Users\LOKMAN\Desktop\personalProjects\mandelbulb-workspace\mandelbulber2-mcp
npm ci
npm run check
```

Expected current result: 107 discovered, 104 pass, 3 skip, 0 fail. The skips are real-binary/disconnect and privilege-gated symlink cases.

## Reproduce the real finite animation

Configure the exact executable, template/work roots, supervisor, and advanced profile as above, plus:

```powershell
$env:MANDELBULBER_CAPABILITY_PROFILE = 'advanced'
$env:MANDELBULBER_ENCODER_ROOT = 'C:\ffmpeg\bin'
$env:MANDELBULBER_FFMPEG = 'C:\ffmpeg\bin\ffmpeg.exe'
$env:MANDELBULBER_FFMPEG_SHA256 = '<reviewed lowercase sha256>'
$env:MANDELBULBER_FFPROBE = 'C:\ffmpeg\bin\ffprobe.exe'
$env:MANDELBULBER_FFPROBE_SHA256 = '<reviewed lowercase sha256>'
npm run test:real-animation
```

Expected: `animation_submit` renders 120 verified frames and reaches `succeeded`; output metadata is H.264/yuv420p, 320×240, `12/1`, 120 frames, and `10.000000` seconds; the opaque resource bytes match manifest size/SHA-256. The current 0.11 evidence was 1,301,231 bytes with SHA-256 `edb12c01938b3e5fb750fc5205e08955d8c20f67573f40a8fed6f32501ed0d4f`. Frame scenes/PNGs/logs must be absent after admission. Extract frames at 0, 2.5, 5, 7.5, and 9.9 seconds and confirm readable geometry, changing topology/lighting/bank, and a loop back to the opening composition.

## Reproduce the complete real adapter suite

```powershell
$env:MANDELBULBER_RUN_REAL_TEST = '1'
$env:MANDELBULBER_EXECUTABLE = 'C:\Program Files\Mandelbulber2\mandelbulber2.exe'
$env:MANDELBULBER_EXECUTABLE_ROOT = 'C:\Program Files\Mandelbulber2'
$env:MANDELBULBER_EXECUTABLE_SHA256 = '234cd82629f47909e2aaa3446f10c691a2cccb081dfc093c962f0129e9892779'
$env:MANDELBULBER_SUPERVISOR = (Resolve-Path 'native\win32-x64\mandelbulber-supervisor.exe').Path
$env:MANDELBULBER_SUPERVISOR_SHA256 = (Get-FileHash $env:MANDELBULBER_SUPERVISOR -Algorithm SHA256).Hash
$env:MANDELBULBER_TEMPLATE_ROOT = (Resolve-Path 'test\fixtures\runtime').Path
$env:MANDELBULBER_WORK_ROOT = 'C:\tmp\mandelbulber-mcp-real-adapter'
New-Item -ItemType Directory -Path $env:MANDELBULBER_WORK_ROOT -Force | Out-Null
$env:MANDELBULBER_CAPABILITY_PROFILE = 'creative'

npm run build
node --test dist/test/real-mandelbulber.test.js
```

Expected: one test passes. It probes, clones, patches, renders camera/quality/light/material/Menger/Mandelbox/Mandelbulb scenes, completes a preview job, cancels a slow job, and leaves no cancelled artifact. Production is deliberately not enabled because this development template root is writable.

## Direct CLI failure-mode harness

```powershell
$env:MANDELBULBER_EXECUTABLE = 'C:\Program Files\Mandelbulber2\mandelbulber2.exe'
$env:MANDELBULBER_SOURCE_TEMPLATE = (
  Resolve-Path '..\mandelbulber2\mandelbulber2\deploy\share\mandelbulber2\toolbar\mandelbulb_power_2.fract'
).Path
$env:MANDELBULBER_HARDENING_ROOT = (Join-Path (Resolve-Path '.').Path '.runtime-tests\hardening')
npm run test:runtime-hardening
```

Expected: a unique report. Invalid resolution/format produce no artifact; missing scene/unknown override/unknown record can exit zero with a PNG; valid touch changes its copy; malformed touch times out; missing output parent exits zero without a PNG; requested log is absent. Any change rejects the corresponding runtime assumption and requires adapter review.

## Real unclean-crash containment

```powershell
$env:MANDELBULBER_EXECUTABLE = 'C:\Program Files\Mandelbulber2\mandelbulber2.exe'
$env:MANDELBULBER_SUPERVISOR = (Resolve-Path 'native\win32-x64\mandelbulber-supervisor.exe').Path
$env:MANDELBULBER_SOURCE_TEMPLATE = (
  Resolve-Path '..\mandelbulber2\mandelbulber2\deploy\share\mandelbulber2\toolbar\mandelbulb_power_2.fract'
).Path
$env:MANDELBULBER_HARDENING_ROOT = 'C:\tmp\mandelbulber-real-crash-evidence'
npm run test:real-crash-containment
```

Expected within 30 seconds: `passed: true`, helper and renderer PIDs not alive, no output PNG. The script force-kills its Node parent and writes a JSON evidence report. Failure rejects the Job Object release gate.

## Help/list archive

```powershell
node --input-type=module -e "import{runProcess}from'./dist/src/process-runner.js';const cs=['--version','--help','--help-input','--help-examples','--help-opencl','--list'];for(const c of cs)console.log(c,await runProcess({command:'C:\\\\Program Files\\\\Mandelbulber2\\\\mandelbulber2.exe',args:[c,'--no-cli-color'],cwd:'C:\\\\Program Files\\\\Mandelbulber2',env:process.env,timeoutMs:30000}))"
```

Expected: every case starts, exits 0 within 30 seconds, writes bounded stdout and empty stderr. This is documentation evidence only; `--list` never becomes runtime policy.

## Remaining 1.0 manual gate: restricted account

Provision a dedicated nonadministrator account with read/execute on the admitted install, read-only templates, full control only over private profile/temp/work roots, no unrelated project/credential access, and outbound network denied. Under that identity configure the exact environment and run:

```powershell
npm ci
npm run check
npm run check:windows-production

$env:MANDELBULBER_CAPABILITY_PROFILE = 'production'
$env:MANDELBULBER_PRODUCTION_ENABLED = 'true'
$env:MANDELBULBER_DEDICATED_ACCOUNT_CONFIRMED = 'true'
$env:MANDELBULBER_RUN_REAL_TEST = '1'
node --test dist/test/real-mandelbulber.test.js

npm run test:runtime-hardening
npm run test:real-crash-containment
```

Expected: `windows-production-check.json` reports every check true; Process Monitor or equivalent auditing shows every write contained in approved install/profile/temp/work roots; no renderer descendant remains after success, failure, cancellation, timeout, or crash. Current development evidence reports both `templateRootReadOnly: false` and aggregate `supervisorHostCheck: false` for the same writable-template condition, as intended.

## Remaining 1.0 manual gate: privileged filesystem CI

Run the full suite from disposable elevated Windows CI with Developer Mode/symlink privilege and fixtures for:

- file/directory symlinks, junctions, mount points, generic reparse points;
- hard links and alternate data streams;
- executable/scene/output/manifest identity replacement between admission and use;
- interrupted atomic rename, quota exhaustion, reserved and UNC/device paths;
- artifact mutation/link replacement before resource reads and deletion-tree replacement.

Expected: every case fails closed with no write outside approved roots, no template change, no resource authorization, and no success result. This is the most important unresolved technical risk.

## Remaining 1.0 manual gate: signing

Authenticode-sign `native/win32-x64/mandelbulber-supervisor.exe`, update `native/win32-x64/metadata.json` and configured SHA-256, then verify:

```powershell
Get-AuthenticodeSignature .\native\win32-x64\mandelbulber-supervisor.exe | Format-List Status,SignerCertificate
Get-FileHash .\native\win32-x64\mandelbulber-supervisor.exe -Algorithm SHA256
```

Expected: `Status : Valid` and the published hash exactly matches packaging/configuration. Without a certificate this remains blocked-external.

## Post-1.0/non-gating research

T14 scripts remain excluded even if tested. T15/T16 refer specifically to Mandelbulber's native flight/keyframe CLI modes and remain excluded; MCP 0.11 animation is a separate server-owned finite frame job. Future voxel/GPU/assets require their own modules. T17 common queue and T18 GUI behavior remain excluded and do not block 1.0.
