# Mandelbulber MCP master implementation plan

Status: **authoritative living plan**
Last reconciled: **2026-08-09**
Current server release: **0.11.0**
Current adapter: **`mandelbulber-2.34-windows`**
Production release status: **not 1.0-qualified**

This is the sole product-wide source of truth. [implementation-plan-2.34.md](implementation-plan-2.34.md) is the adapter history; the 2.35-dev investigation documents are historical source evidence only.

## Status vocabulary

| Status | Meaning |
| --- | --- |
| `implemented` | Current code and automated tests exist. |
| `verified` | Implemented and exercised against the exact installed 2.34 binary or named Win32 fixture. |
| `pending` | Approved work remains. |
| `blocked-upstream` | Safe support requires a new Mandelbulber machine contract. |
| `blocked-external` | Code is ready, but signing, account, ACL, CI, hardware, or equivalent operator evidence is unavailable here. |
| `excluded` | Permanently outside the MCP boundary. |

Evidence labels used throughout the documentation are: confirmed source behavior, confirmed runtime behavior, implemented MCP behavior, and proposed/upstream behavior.

## Product boundary

The product provides broad, reviewed scene and render control—not remote desktop parity. It is a standalone, stdio-only MCP server with persistent server-managed workspaces and opaque resources.

Permanent rules:

- exact Mandelbulber versions and executable hashes only; no range compatibility;
- no GUI automation, shell, arbitrary command, executable, argv, environment, host path, endpoint, override, script, or custom-formula source from clients;
- PNG/CPU still rendering first, with administrator-owned policy;
- byte-preserving edits of reviewed records, never a complete custom `.fract` serializer;
- the server scheduler owns finite jobs; Mandelbulber common queue is never exposed;
- risky additions graduate one reviewed catalog and real-render fixture at a time.

## Confirmed baseline

| Item | Current value | Evidence/status |
| --- | --- | --- |
| Upstream source | tag `2.34`, commit `109fd69ae62f81ef199575d201a7f381fa5a5744` | confirmed source |
| CLI identity | exact `Mandelbulber 2.34` | verified runtime |
| Installed file/product version | `2.34.1.0` | verified Windows metadata |
| Installed executable SHA-256 | `234cd82629f47909e2aaa3446f10c691a2cccb081dfc093c962f0129e9892779` | local deployment evidence |
| Native helper protocol | `mandelbulber-supervisor 1` | implemented/verified |
| Development helper SHA-256 | `65d1e0201cf25eb41fe530a92d1b5b39aad721264a8f9b02ff16b26622f7e7c7` | hash-pinned, unsigned |
| Settings ceiling | numeric `2.34` | implemented |
| Node | `24.12.x` | verified |
| MCP SDK | `1.29.0` | implemented |
| Transport | stdio only | implemented |
| Tools | 26 strict tools | implemented |
| Resource templates | schema, artifact, log | implemented |
| Catalog | v2, 58 reviewed descriptors | implemented; mutable families real-rendered |
| New workspace format | manifest v2/catalog v2/job v2 | implemented |

The binary hashes above are evidence for this installation, not universal release hashes.

## Capability matrix

| Capability | Surface | Profile | Status | Boundary |
| --- | --- | --- | --- | --- |
| Exact probe | `mandelbulber_probe` | preview | `verified` | exact path/root/hash/version |
| Lexical inspect | `fract_inspect` | preview | `implemented` | no semantic-validity claim |
| Trusted clone | `fract_clone` | preview | `implemented` | byte-identical, manifest v2 |
| Legacy safe patch | `fract_patch_safe` | preview | `implemented` | detail/width/height wrapper |
| Static validation | `fract_validate` | preview | `implemented` | provenance/static subset |
| Synchronous preview | `fract_render_preview` | preview | `verified` | CPU PNG, 5–512, 262,144 pixels, 120 s |
| Template/schema discovery | `template_list`, `scene_schema` | preview | `implemented` | bounded reviewed metadata |
| Typed read/batch patch | `scene_get`, `scene_patch` | preview/creative | `verified` mutable slice | hash/revision preconditions |
| Camera | `camera_set` | creative | `verified` | reviewed consistent record group |
| Lights 1–5 | `light_manage` | creative | `verified` | create/remove only IDs 2–5 |
| Materials 1–64 | `material_manage` | creative | `verified` | patch reviewed fields; no create/remove/assets |
| Formula slots 1–9 | `formula_stack_set` | creative | `verified` | Mandelbulb/Mandelbox/Menger only |
| Workspace lifecycle | `workspace_*` | preview | `implemented` | list/status/diff/archive/token-delete/upgrade |
| Opaque resources | MCP resources | preview | `implemented` | manifest-authorized schema/image/log |
| Preview jobs | `render_submit/status/cancel` | preview | `implemented` | finite, persistent, same preview limits |
| Production jobs | `render_submit` with `renderClass=production` | production | `implemented`; restricted verification blocked | native pre-launch check rejects current writable template root |
| Crash-owned descendants | native Job Object | production | `verified` | real Node-crash/Mandelbulber-child test passed |
| Restricted-account deployment | operator check/report | production | `blocked-external` | current template ACL correctly fails |
| Signed helper package | packaged Win32 helper | production | `blocked-external` | no Authenticode certificate supplied |
| Approved assets | future `asset_list` | advanced | `pending` 1.1 | opaque immutable asset IDs only |
| Finite animation | `animation_submit/status/cancel` | advanced | `verified` 0.11 | real 10 s/120-frame camera-bank/three-light/material/Mandelbulb-power MP4; no common queue |
| Voxel export | future finite job | advanced | `pending` 1.3 | validator/quota required |
| GPU/OpenCL | admin GPU profiles | advanced | `pending` 1.4 | no client device/flags |
| Linux/additional versions | exact adapters | advanced | `pending` 1.5 | separate process/filesystem evidence |
| Netrender/trusted code templates | none | restricted | `blocked-upstream` | structured upstream interface required |
| GUI/arbitrary command/flags/code | none | none | `excluded` | permanent |

## Compatibility and persistence

Only `mandelbulber-2.34-windows` is admitted. The adapter pins exact CLI output, settings ceiling, source tag/commit, reviewed executable identity, fixed operations, catalog, fixtures, and runtime evidence. Unknown versions fail closed.

The original six tool names and shared result envelope remain stable through `1.x`:

- `mandelbulber_probe`
- `fract_inspect`
- `fract_clone`
- `fract_patch_safe`
- `fract_validate`
- `fract_render_preview`

Manifest v1 and catalog-v1 workspaces remain readable. Upgrade always clones into a new manifest-v2/catalog-v2 workspace; no legacy workspace is rewritten in place. Job record v1 remains readable; new jobs use v2 with normalized request hashes, optional workspace-scoped idempotency keys, transaction journals, and producer metadata.

## Current architecture

```text
MCP stdio
  -> strict tool/resource schemas
  -> administrator profile ceiling
  -> exact 2.34 adapter + reviewed catalog v2
  -> managed workspace/provenance/revision journals
  -> byte-preserving record editor
  -> finite scheduler
  -> hash-verified Win32 Job Object supervisor
  -> fixed Mandelbulber argv
  -> independent PNG/manifest admission
```

### Scene catalog and mutation

Catalog v2 is checked-in JSON and is the runtime authority. `scripts/extract-catalog-candidates.mjs` produces comparison candidates from the pinned upstream source; it never grants runtime policy automatically. Every mutable descriptor records ownership, type, defaults, upstream/MCP bounds, enum data, serialization, formula applicability, risk/profile, source anchors, and fixture/real-render evidence.

The editor supports approved value replacement and selected whole-record insertion/removal. It preserves bytes outside approved spans/records, newline style, section order, comments, and unrelated parameters. It rejects missing/duplicate/malformed/scripted/ambiguous records and rechecks hash/revision/file identity before atomic replacement. Each mutation enters a hash-chained revision journal.

### Jobs and artifacts

The scheduler permits at most the configured total concurrency and never more than one production job. Work within the same workspace is serialized. Idempotency keys replay the same normalized request and reject conflicts.

A successful job requires:

1. exact scene provenance/hash/revision;
2. fixed server-generated argv and isolated profile directories;
3. supervisor hash and production host check when applicable;
4. regular contained PNG with valid signature/IHDR, exact dimensions, bounded bytes, and SHA-256;
5. transaction preparation and manifest admission;
6. terminal job persistence and transaction cleanup.

Interrupted transactions are reconciled deterministically. Contradictory identity/hash evidence quarantines the workspace read-only. Staged but unadmitted outputs are removed. Exit code and `Image saved` remain diagnostic only.

## Rendering policies

### Preview

- PNG/CPU still only;
- each dimension 5–512;
- at most 262,144 pixels;
- 120-second timeout;
- 64 MiB PNG ceiling;
- one render unless the administrator explicitly enables the production scheduler.

### Production defaults and hard ceilings

| Limit | Default | Hard ceiling |
| --- | ---: | ---: |
| dimension | 2048 | 4096 |
| pixels | 4,194,304 | 16,777,216 |
| timeout | 600 s | 3,600 s |
| PNG bytes | 256 MiB | 256 MiB |
| Job Object memory | 4 GiB | 8 GiB |
| Job Object processes | 4 | 4 |
| total render concurrency | 1 | 2 |
| managed storage | 10 GiB | 50 GiB |

Administrator values may only stay within compiled bounds. Invalid configuration prevents startup. Clients cannot provide timeout, format, executable, flags, environment, native paths, network settings, or profile.

Production additionally requires `MANDELBULBER_CAPABILITY_PROFILE=production`, explicit enablement, dedicated-account confirmation, configured executable/supervisor hashes, a non-elevated process, NTFS/reparse-free executable/template/work roots, non-writable executable/template roots, and writable work storage. The hash-admitted native helper enforces those host conditions before every production launch. `npm run check:windows-production` records the same deployment evidence. A passing report under the deployed identity is still outstanding.

## Security profiles

| Profile | Public effect | Status |
| --- | --- | --- |
| `preview` | stable workflow, schema/workspaces/resources, synchronous/queued previews | enabled |
| `creative` | preview plus reviewed camera/quality/light/material/formula mutations | enabled |
| `production` | creative plus administrator-bounded larger CPU still jobs | implemented; deployment-gated |
| `advanced` | creative plus finite reviewed camera/light/material animation jobs | enabled when exact encoder/helper configuration is admitted |
| `restricted` | no current netrender/code surface | blocked-upstream |

A client cannot select a profile above the configured ceiling.

## Delivery/release matrix

| Milestone | Deliverable | Status/evidence |
| --- | --- | --- |
| 0.1 | original six tools and exact 2.34 adapter | `verified` |
| 0.2 | manifest v2, lifecycle, resources, adapter metadata | `implemented` |
| 0.3 | camera and reviewed catalog foundation | `verified` |
| 0.4 | finite persistent preview jobs | `verified` |
| 0.5 | native Win32 Job Object supervisor, job v2 transactions | `verified`; unsigned development binary |
| 0.6 | catalog v2, workspace upgrade, render quality | `verified` |
| 0.7 | lights, materials, curated formula stack | `verified` real renders |
| 0.8 | administrator-bounded production jobs | `implemented`; policy/artifact path rendered at 640×480 before final host-gate enforcement |
| 0.9 | Windows security/release evidence | `partial`: unprivileged matrix and real crash pass; restricted account/privileged races pending |
| 0.10 | finite, verified 10-second animation previews | `verified`: exact 2.34, 120 PNG frames, H.264 MP4, opaque resource hash match |
| 0.11 | complex reviewed animation tracks | `verified`: camera bank, richer light/material tracks, Mandelbulb power morph, real 120-frame loop |
| 1.0 | signed, restricted-account Windows package | `blocked-external` |

### Completed 0.9 evidence

- normal suite: 107 tests discovered; 104 pass and 3 environment-gated skips;
- actual 2.34 creative/catalog render sequence passes;
- the production policy/artifact path produced and verified a 640×480 PNG before final host-gate enforcement; the current build now rejects the writable development template root and still needs restricted-account proof;
- real force-kill of Node removes supervisor and observed Mandelbulber child, leaving no PNG;
- junction roots/internal output junctions, hard links, ADS, UNC/device forms, quotas, output flooding, cancellation, restart recovery, transaction conflicts, and stdio contamination are covered;
- direct CLI hardening reconfirms false-success and `--touch` liveness hazards;
- npm audit: zero high/critical, two moderate transitive Hono static-server findings; the server exposes stdio only.

### Remaining 1.0 gates

1. Run `npm run check:windows-production` under the real dedicated service identity with read-only install/template ACLs; current development template root correctly fails.
2. Inventory all renderer writes under that identity and prove containment in approved install/profile/temp/work roots.
3. Run privileged symlink/generic-reparse, mount-point, identity-replacement, TOCTOU, and quota-exhaustion CI fixtures.
4. Authenticode-sign the packaged supervisor and update its reviewed hash/metadata.
5. Run `npm ci`, full suite, real suite, crash harness, deployment check, and audit in release CI; archive evidence.
6. Confirm intended clean worktrees and publish migration/operator/residual-risk documentation.

Until all six pass, the project is a verified `0.11` implementation, not a production `1.0` release.

## 0.10 finite animation contract

This milestone adds a deliberately finite video surface without exposing Mandelbulber's animation queue, arbitrary CLI options, or FFmpeg arguments. It is an `advanced` capability and remains unavailable unless the administrator configures that profile and exact reviewed encoder binaries.

Implementation status: **verified** on 2026-08-09. The real workflow used two animated lights, one animated material, a five-keyframe orbiting camera, 320×240 at 12 FPS for 10 seconds. All 120 frames passed PNG verification. The admitted H.264/yuv420p MP4 contained 120 frames, duration `10.000000`, size `874299`, and SHA-256 `a69d48b2776f55d5fe32b017ef67ca29e1bde33fabe6ce1e1ee39a137fc46a58`; the opaque MCP resource returned identical bytes.

### Public tools

- `animation_submit`: admit one managed scene revision and a bounded keyframe timeline; return a persistent job identity immediately.
- `animation_status`: return the immutable request summary, current phase, completed/total frames, bounded diagnostics, and admitted video artifact when terminal.
- `animation_cancel`: request cancellation of rendering or encoding and terminate the whole supervised process tree.

The submit request contains only a managed `scenePath`, `expectedSha256`, `expectedRevision`, sanitized output basename, fixed-policy dimensions/FPS/duration, and reviewed tracks. It does not contain executable paths, native paths, codec names, filters, flags, environments, timeouts, profiles, or network values.

### Timeline and interpolation

The initial track model supports:

- camera position, target, and FOV;
- reviewed light IDs 1–5: position, intensity, and RGB color;
- reviewed material IDs 1–64: surface RGB color, luminosity, metallic, and surface roughness.

At least two keyframes are required. Times are strictly increasing, begin at zero, end at the requested duration, and use finite decimal seconds. Numeric/vector/RGB values use deterministic linear interpolation with an optional reviewed smoothstep easing mode; booleans use a deterministic step at the next keyframe. Camera top, rotation, and distance are derived for every frame with the existing reviewed 2.34 camera model. Every referenced source record must already be unique, unscripted, reviewed, and semantically valid; animation v1 does not create lights/materials or mutate the canonical workspace scene.

Formula selection/morphing, external assets, textures, palettes, gradients, custom expressions, scripts, and Mandelbulber animation tables remain excluded from 0.10.

### Fixed policy

| Limit | Animation v1 |
| --- | ---: |
| duration | 1–10 seconds |
| frames per second | 6–12 |
| total frames | at most 120 |
| dimension | even values, 64–512 |
| pixels per frame | at most 262,144 |
| wall time | 900 seconds |
| final MP4 | at most 128 MiB |
| concurrent animations | 1 |
| codec/container | server-fixed H.264/yuv420p MP4 |

Administrator configuration may lower these limits but cannot raise them. Storage admission reserves a conservative frame-staging estimate against the managed-root quota before execution.

### Execution and evidence

For each frame the server creates an ephemeral `.fract` copy, applies only approved value-span changes, invokes the exact 2.34 CPU still-render CLI through the hash-verified Win32 supervisor, and independently verifies the resulting PNG signature, IHDR dimensions, size, containment, identity, and SHA-256. The canonical scene hash and revision remain unchanged.

After all frames pass, the server invokes exact administrator-configured `ffmpeg.exe` through the same supervisor with a fixed argv template. Exact administrator-configured `ffprobe.exe` then verifies one H.264/yuv420p video stream, requested dimensions, frame rate/count, duration tolerance, MP4 container, and bounded file size. The MP4 is admitted to the workspace manifest transactionally before the job can become `succeeded`. Source frame PNGs and ephemeral scenes are removed after admission; failure/cancellation/restart removes all unadmitted staging outputs.

The local development evidence candidates are FFmpeg/FFprobe `7.1-full_build-www.gyan.dev`, with executable SHA-256 values `7d3641f85b925e8ce2e5dbc3f090946aafff4f2ee31364157e15a861426d882a` and `926fafbbf7aeaa662942ca0decd01a70ba802d9f151b138ac0ef7e4f6526d077`. These are installation-specific evidence, not universal accepted hashes.

### Persistence and recovery

Animation records are versioned independently from still-render job records and persist the normalized request hash, scene identity, frame plan, fixed argv evidence, phase/progress, process results, artifact hashes, and bounded diagnostics. Submission supports a workspace-scoped idempotency key with the same replay/conflict behavior as still jobs.

On restart, queued jobs may resume from frame zero. Jobs observed in `rendering`, `encoding`, `verifying`, or `admitting` become deterministically failed unless their transaction journal proves an already-admitted artifact; no partial video is exposed. Contradictory artifact identity or hashes quarantine the workspace. Cancellation, timeout, server shutdown, and Node crash must leave no Mandelbulber, FFmpeg, or FFprobe descendants.

### Acceptance criteria

0.10 completion evidence:

1. `verified`: strict contract tests cover time ordering, bounds, interpolation, record safety, and deterministic frame bytes;
2. `verified`: persistence tests cover idempotency, cancellation, interrupted restart, exact transaction recovery, cleanup, and quota admission;
3. `verified`: process policy rejects hash/identity/spawn/timeout/nonzero/output-flood failures and uses the Win32 Job Object supervisor;
4. `verified`: artifact tests reject malformed container and wrong codec/dimension/rate/count/duration/size metadata;
5. `verified`: MCP inventory contains exactly three animation tools and the artifact resource admits video only through manifest kind/MIME/hash metadata;
6. `verified`: exact 2.34 rendered and admitted the required 10-second, 12 FPS, 320×240 camera/light/material animation;
7. `verified`: every frame, final MP4, opaque resource hash, and successful staging cleanup passed;
8. `verified`: operator/tool/security/runtime documents record hashes, limits, commands, and residual risks.

### Planned commit sequence

1. `docs: define finite animation safety contract`
2. `feat: add deterministic animation keyframes`
3. `feat: add persistent finite animation jobs`
4. `feat: add verified mp4 packaging`
5. `test: verify real 10 second animation workflow`
6. `docs: document finite animation preview release`

## 0.11 complex animation extension

Status: **verified 2026-08-09**. This increment makes the finite renderer visually richer
without widening the command, filesystem, codec, or code-execution boundary.
The existing three animation tools and all 0.10 requests remain compatible.

### Reviewed additions

- Optional camera bank/roll at each camera keyframe, limited to `-45..45`
  degrees. A track either supplies roll at every keyframe or at none; omitted
  roll retains the 0.10 camera-orientation behavior.
- Optional light `size` (`0..1000`) and `visibility` (`0..100`) tracks. Each
  property is all-or-none across one light's timeline and may target only an
  already defined, unique, unscripted light ID 1–5.
- Optional material `reflectance` (`0..1`), `specular` (`0..100`), and
  `specularWidth` (`0.0001..10`) tracks. Each property is all-or-none and may
  target only an already defined, unique, unscripted material ID 1–64.
- Optional Mandelbulb `power` morph tracks for unique formula slots 1–9,
  limited to `1..16`. The matching `formula_N` record must already exist and
  select reviewed Mandelbulb ID `2`; the matching `[fractal_N] power` record
  must exist exactly once and be unscripted. Formula identity never changes
  during an animation.

All new continuous values use the existing deterministic `linear` or
`smoothstep` interpolation. Every property is serialized using the original
record's decimal-comma style. The canonical scene is still immutable; only
ephemeral frame scenes receive the sampled values.

### Explicit non-goals

The increment does not add arbitrary parameter names, formula switching,
formula morph types other than Mandelbulb power, gradients, textures, assets,
transparency/refraction, render-quality changes per frame, audio, FFmpeg
options, native Mandelbulber animation tables, scripts, or custom formula code.

### Verification gates

1. strict schemas reject partial optional-property timelines, duplicate formula
   slots, non-Mandelbulb slots, scripts, duplicates, and out-of-range values;
2. endpoint/midpoint tests prove deterministic roll, light, material, and power
   interpolation;
3. byte-diff tests prove unrelated scene bytes, ordering, comments, and locale
   remain unchanged;
4. old 0.10 animation requests and persisted records continue to parse and run;
5. cancellation, restart recovery, MP4 verification, and resource admission
   retain their existing tests;
6. exact Mandelbulber 2.34 renders a new 10-second, 120-frame animation using
   camera roll, three richer lights, material highlights, and Mandelbulb power
   morphing; FFprobe and opaque-resource hashes must agree.

Completion evidence: the final real run used a six-keyframe banked camera,
three moving lights, animated material highlights, and a `2 → 5 → 2`
Mandelbulb power morph. All 120 frames rendered and verified at 320×240/12 FPS.
The H.264/yuv420p MP4 duration was `10.000000`, size `1301231`, and SHA-256
`edb12c01938b3e5fb750fc5205e08955d8c20f67573f40a8fed6f32501ed0d4f`;
the opaque MCP resource returned identical bytes. QA frames at 0, 2.5, 5,
7.5, and 9.9 seconds confirmed the topology/lighting/bank changes and loop.

### Planned commit sequence

1. `docs: plan complex finite animation controls`
2. `feat: animate reviewed Mandelbulb power`
3. `feat: add cinematic camera and surface tracks`
4. `test: render complex morphing animation`
5. `docs: release complex animations in 0.11`

## Post-1.0 roadmap

### 1.1 — approved external assets

Administrator-managed immutable asset registry and `asset_list`; opaque IDs only, copied and hash-verified into workspaces.

### 1.2 — expanded finite animations

After the bounded 0.10 preview contract is proven, add longer administrator-budgeted timelines, additional reviewed tracks, and production-resolution animation classes on the same server-owned job model. Fixed ranges/frame/storage/time ceilings, per-frame verification, crash recovery, and the ban on Mandelbulber's common queue remain mandatory.

### 1.3 — voxel export

Separate finite job after 2.34 runtime confirmation, bounded volume/output, explicit disk-cost estimate, dedicated artifact validator.

### 1.4 — GPU/OpenCL

Administrator-defined GPU profile IDs only, exact hardware/driver evidence, fixed limits, optional administrator-enabled CPU fallback.

### 1.5 — platforms and versions

Linux gets a separate filesystem/process/package adapter. Additional Mandelbulber releases are admitted one exact version and binary hash at a time.

## Blocked upstream and excluded

Netrender and immutable trusted templates containing scripts/custom formula code remain disabled until Mandelbulber provides a verified versioned interface with JSON schema, validation without rewriting, explicit configuration roots, structured render/save status, finite progress/cancellation, and controlled network configuration.

GUI automation, arbitrary command execution, raw CLI flags/overrides, client scripts/code, client endpoints, and Mandelbulber common queue remain permanently excluded.

## Verification commands

```powershell
npm ci
npm run check
npm audit --omit=dev
npm run test:runtime-hardening
npm run test:real-crash-containment
npm run check:windows-production
```

Exact environment setup and expected outcomes are in [operator-guide.md](operator-guide.md) and [unresolved-tests.md](unresolved-tests.md).
