# Mandelbulber MCP master implementation plan

Status: **authoritative living plan**
Last reconciled: **2026-07-22**
Current server release: **0.9.0**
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
| Tools | 23 strict tools | implemented |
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
| Finite animation | future animation jobs | advanced | `pending` 1.2 | no common queue |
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
| `advanced` | no additional current tools | future 1.1–1.5 modules |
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
| 1.0 | signed, restricted-account Windows package | `blocked-external` |

### Completed 0.9 evidence

- normal suite: 89 tests discovered; 86 pass and 3 environment-gated skips;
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

Until all six pass, the project is a verified `0.9`-track implementation, not a production `1.0` release.

## Post-1.0 roadmap

### 1.1 — approved external assets

Administrator-managed immutable asset registry and `asset_list`; opaque IDs only, copied and hash-verified into workspaces.

### 1.2 — finite animations

`animation_submit/status/cancel` on the server scheduler, fixed ranges/frame/storage/time ceilings, fresh output directories, per-frame PNG verification, crash recovery, no common queue.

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
