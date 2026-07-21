# Mandelbulber MCP master implementation plan

Status: **authoritative living plan**
Last reconciled: **2026-07-21**
Current server release: **0.1.0**
Current production adapter: **Mandelbulber 2.34 on Windows**

This is the sole authoritative roadmap for the standalone Mandelbulber MCP
server. The exact 2.34 implementation history remains in
[`implementation-plan-2.34.md`](implementation-plan-2.34.md). The older 2.35-dev
documents are historical source evidence and do not expand the current runtime
support contract.

## Status vocabulary

Every capability and milestone uses one of these states:

| Status | Meaning |
| --- | --- |
| `implemented` | Code exists and has automated coverage. |
| `verified` | Implemented and exercised against the admitted real executable. |
| `pending` | Approved design, not yet implemented or not fully tested. |
| `blocked-upstream` | Requires a versioned Mandelbulber interface or new source evidence. |
| `excluded` | Intentionally outside the product security boundary. |

No proposed behavior is described as a Mandelbulber capability until its exact
source and runtime behavior have been verified.

## Product boundary

The target is broad, safe control over persistent Mandelbulber scenes and finite
render work. It is not remote desktop automation and is not an unrestricted
wrapper around Mandelbulber.

Locked defaults:

- exact 2.34 support first, followed by explicit version adapters;
- Windows production support first, Linux through a separate adapter;
- stdio-only MCP transport;
- persistent server-managed workspaces;
- MCP resources for schemas, bounded logs, and artifacts;
- administrator-controlled capability profiles;
- standalone server with a proposed upstream machine interface;
- no client-controlled executable, shell, argv, environment, host path, raw
  override, code payload, network endpoint, or GUI action.

## Confirmed baseline

### Source and executable

| Item | Confirmed value | Status |
| --- | --- | --- |
| Source tag | `2.34` | `verified` |
| Source commit | `109fd69ae62f81ef199575d201a7f381fa5a5744` | `verified` |
| CLI version output | exact `Mandelbulber 2.34` | `verified` |
| Windows file/product version | `2.34.1.0` | `verified` metadata only |
| Installed executable SHA-256 | `234cd82629f47909e2aaa3446f10c691a2cccb081dfc093c962f0129e9892779` | `verified` for this machine |
| Settings version ceiling | `2.34` | `implemented` |
| Node runtime | `24.12.x` | `verified` |

The executable hash is deployment configuration, not a universal official
package identity. Every deployment must explicitly admit its own reviewed hash.

### Current real acceptance evidence

The installed 2.34 executable has completed the production code path:

1. executable admission and exact version probe;
2. inspection of the trusted `mandelbulb_power_2.fract` template;
3. byte-identical managed clone;
4. `detail_level` mutation from `2` to `1`;
5. static-subset validation and provenance replay;
6. fixed 64x48 CPU PNG render;
7. independent PNG signature, IHDR, dimension, size, and SHA-256 validation.

The most recent retained acceptance artifact was 64x48, 5,231 bytes, SHA-256
`9bccb037e8e4fb1252f3d589c950c610d250f5f78b575467d2af1782801b71f1`.
The artifact hash is evidence for that run, not a reproducibility requirement.

The automated suite currently has 39 tests: 37 pass normally and two are gated
or privilege-dependent. The real-binary gated test passes when explicitly
enabled. `npm audit --omit=dev` reported zero vulnerabilities at the last
reconciliation.

### Confirmed runtime limitations

- Still-render exit zero and `Image saved` text are not authoritative success.
- The requested `--logfilepath` file was absent in observed 2.34 runs.
- Windows known-folder resolution ignored `HOME`, `USERPROFILE`, `APPDATA`, and
  related environment-only profile redirection.
- Production isolation therefore requires a dedicated restricted Windows
  account and an inventory of all writes.
- `--touch` rewrites its input and is never a validation operation.
- Mandelbulber's common queue is persistent and is not a finite MCP job queue.
- Mandelbulber exposes no authoritative validation-only CLI or complete public
  machine-readable parameter schema.

## Capability matrix

| Capability | Public surface | Default profile | Status | Notes |
| --- | --- | --- | --- | --- |
| Exact executable probe | `mandelbulber_probe` | preview | `verified` | Exact version and configured SHA-256 required. |
| Lexical scene inspection | `fract_inspect` | preview | `implemented` | Does not claim semantic validity. |
| Trusted template clone | `fract_clone` | preview | `implemented` | Byte-identical with manifest v1 provenance. |
| Three safe edits | `fract_patch_safe` | preview | `implemented` | Existing unique unscripted records only. |
| Static-subset validation | `fract_validate` | preview | `implemented` | Exact provenance replay; no upstream validation claim. |
| Bounded CPU PNG preview | `fract_render_preview` | preview | `verified` | Synchronous, one render, 120 seconds maximum. |
| Template discovery | `template_list` | preview | `pending` | Read-only logical metadata. |
| Persistent workspace lifecycle | `workspace_*` | preview | `pending` | Manifest v2 and archive-first deletion. |
| Parameter descriptor catalog | `scene_schema` resource/tool | creative | `pending` | Offline generated and source-reviewed. |
| Typed parameter reads | `scene_get` | creative | `pending` | Schema-driven, no dynamic guessing. |
| General safe batch edits | `scene_patch` | creative | `pending` | Reviewed descriptors only. |
| Semantic camera control | `camera_set` | creative | `pending` | Camera/target/FOV consistency. |
| Dynamic lights | `light_manage` | creative | `pending` | Reviewed suffix catalog only. |
| Materials | `material_manage` | creative | `pending` | Reviewed material catalog only. |
| Formula stack | `formula_stack_set` | creative | `pending` | Requires formula applicability catalog. |
| Finite render jobs | `render_submit/status/cancel` | production | `pending` | Server scheduler; never common queue mode. |
| Larger CPU stills | render jobs | production | `pending` | Administrator budgets. |
| External assets | asset registry + render jobs | advanced | `pending` | Approved read-only asset roots and hashes. |
| Flight/keyframe animation | finite render jobs | advanced | `pending` | Exact adapter/runtime gate required. |
| GPU/OpenCL | finite render jobs | advanced | `pending` | Separate hardware/cost policy. |
| Voxel export | finite render jobs | advanced | `pending` | Separate format and quota policy. |
| Netrender | restricted jobs | restricted | `blocked-upstream` | Admin endpoints only; no client network input. |
| Trusted script/custom-formula templates | restricted jobs | restricted | `blocked-upstream` | Immutable admitted hashes; no client code. |
| Arbitrary raw overrides | none | none | `excluded` | Not typed, not reliably validated. |
| Mandelbulber common queue | none | none | `excluded` | Indefinitely persistent process. |
| GUI automation | none | none | `excluded` | Existing file/CLI surfaces are safer. |
| Remote HTTP/multi-user transport | none | none | `excluded` from this product | Requires a separate auth/tenant design. |

## Version compatibility model

### Adapter registry

Every engine adapter is immutable release data containing:

- `adapterId` and exact CLI version string;
- reviewed executable hashes or deployment admission policy;
- source tag/commit and settings-version ceiling;
- supported CLI operations and fixed argv builders;
- parameter descriptor catalog and formula applicability data;
- capability-profile ceiling;
- fixture hashes and real-binary acceptance evidence;
- platform-specific process and filesystem implementation.

The runtime selects an adapter only after executable hash and exact version
admission. Unknown versions fail closed. There is no `>=`, prefix, patch-family,
or nearest-version fallback.

### Initial adapter

`mandelbulber-2.34-windows` is the only production adapter until another adapter
passes the complete source, fixture, adversarial, and real-binary suite.

### Workspace compatibility

- Existing manifest v1 workspaces remain readable and renderable through the
  current six tools.
- New clones switch to manifest v2 after the 0.2 migration ships.
- Manifest v2 records adapter ID, capability profile, schema/catalog version,
  asset manifest, revision history, job history references, and retention state.
- No automatic in-place v1 rewrite occurs.
- An explicit upgrade operation creates a new v2 workspace by cloning and
  replaying verified v1 edits, then compares the result byte-for-byte.
- The original v1 workspace remains unchanged.

## Security profiles

Profiles are ordered. The administrator configures the server ceiling; a client
cannot elevate it.

| Profile | Permitted behavior | Default limits |
| --- | --- | --- |
| `preview` | Current six tools, resources, template/workspace reads, CPU PNG preview | 5-512 per side, 262,144 pixels, one render, 120 seconds |
| `creative` | Reviewed camera/render/light/material/formula mutations | Same render limits as preview until submitted as a job |
| `production` | Persistent CPU still jobs and larger administrator-bounded outputs | Configured pixels, time, memory, disk, retention, concurrency |
| `advanced` | Finite animation, GPU, voxel, and approved assets | Separate per-capability budgets and hardware admission |
| `restricted` | Admin-defined netrender and immutable trusted code-bearing templates | Dedicated worker/account/network allowlist only |

Permanent invariants at every profile:

- no shell invocation;
- no client executable, absolute host path, raw argv, environment, network
  endpoint, script, formula source, or arbitrary override;
- no writes outside managed work/profile roots;
- no template mutation;
- no scene mutation without exact hash and revision preconditions;
- no render success without independently verified artifacts;
- bounded diagnostics, resources, audit, storage, execution, and concurrency;
- process-tree cleanup on timeout, cancellation, disconnect, and shutdown.

## Stable 0.1 public contract

The six current tools and shared result envelope remain backward compatible
through 1.x. New fields are additive and optional for 0.1 clients.

The shared envelope retains:

- `ok`;
- `operationId`;
- exact admitted Mandelbulber version or `null`;
- bounded diagnostics;
- logical scene path/hash/size;
- bounded process metadata;
- verified artifact metadata.

Future additive fields include `adapterId`, `manifestVersion`, `revision`,
`capabilityProfile`, `job`, and opaque resource links. Absolute host paths remain
forbidden.

## Planned public interfaces

### Discovery and resources

#### `template_list`

Lists regular admitted `.fract` files below configured template roots. Inputs are
optional logical prefix and bounded page token. Output includes logical path,
size, SHA-256, header version/format, and lexical safety summary. It never returns
host paths or recursively follows links.

#### `scene_schema`

Queries the selected adapter catalog by category, formula, or canonical name.
Each descriptor returns type/default/bounds/enum/applicability/mutability/risk and
source anchors. Unsupported descriptors are explicitly `inspect-only`.

Equivalent read-only MCP resources:

```text
mandelbulber://schema/{adapterId}/{category}
mandelbulber://workspace/{workspaceId}/artifact/{artifactId}
mandelbulber://workspace/{workspaceId}/log/{logId}
```

Resource identifiers are opaque or validated adapter/category IDs. Resource
reads re-admit the backing regular file, enforce workspace authorization and
size limits, validate MIME/content, and expose no host path.

### Workspace lifecycle

- `workspace_list`: bounded metadata and pagination.
- `workspace_status`: manifest version, adapter, revision, hashes, validation,
  jobs, artifacts, quota, and archive state.
- `workspace_diff`: exact approved value-token changes from the trusted template.
- `workspace_archive`: marks a workspace immutable and returns a short-lived,
  single-use deletion token.
- `workspace_delete`: accepts workspace ID, expected revision/hash, and deletion
  token; rechecks containment and identity, then deletes only that archived
  workspace.
- `workspace_upgrade`: clones a v1 workspace into a new v2 workspace and verifies
  exact replay; never edits or deletes the source.

### Schema-driven scene control

#### `scene_get`

Inputs: managed scene path, expected hash, category, and optional canonical-name
filter. Output: typed values, raw value tokens, record locations, descriptor IDs,
revision, and diagnostics. Unknown records remain visible as lexical metadata but
are never treated as typed parameters.

#### `scene_patch`

Inputs: managed scene path, expected hash, expected revision, and a bounded list
of descriptor/value changes. The adapter validates type, bounds, enum,
applicability, category/profile access, record uniqueness, and serialization.
Only existing value spans are modified unless a semantic dynamic-object tool has
an adapter-reviewed insertion/deletion algorithm.

`fract_patch_safe` delegates to this core for its three legacy descriptors once
the 0.3 catalog is available.

#### Semantic tools

- `camera_set`: reviewed camera, target, top vector, rotation, distance, FOV, and
  perspective changes; rejects inconsistent or non-finite geometry.
- `light_manage`: list/create/patch/remove numbered lights using the exact dynamic
  registrar suffix catalog and deterministic placement rules.
- `material_manage`: list and patch existing reviewed material fields; creation
  or removal ships only after canonical byte fixtures exist.
- `formula_stack_set`: reviewed formula IDs, slot state, shared transforms, and
  formula-applicable parameters. No parameter is writable merely because it
  exists in the superset fractal registry.

Each semantic tool uses the same expected-hash/revision transaction and produces
a byte-diff proof plus manifest revision.

### Finite render jobs

#### `render_submit`

Inputs reference a validated workspace revision, server-defined render preset,
output basename, and optional client idempotency key. Clients do not supply argv,
paths, executable, environment, arbitrary dimensions, or timeout. Output returns
an opaque `jobId`, accepted profile, effective bounded preset, and scene hash.

#### `render_status`

Returns state (`queued`, `starting`, `running`, `cancelling`, `succeeded`,
`failed`, `cancelled`, or `orphan-recovered`), bounded progress when trustworthy,
process metadata, diagnostics, and resource links.

#### `render_cancel`

Requests cancellation for a queued/running job. It is idempotent, records the
request, kills the process tree, waits for closure, verifies no descendants, and
marks the terminal state. Partial artifacts are quarantined and never returned
as successful resources.

The server scheduler owns a finite persistent queue. Mandelbulber `--queue` is
never used.

## Parameter catalog pipeline

The catalog is generated offline, reviewed, and committed as adapter data. It is
not dynamically trusted from an installed binary.

Pipeline:

1. parse exact 2.34 `InitParams()` and `InitFractalParams()` registrations;
2. parse dynamic material, light, and primitive registrar functions;
3. record names, types, defaults, range presence/values, enums, morph metadata,
   ownership, serialization, and source anchors;
4. trace formula classes to build an explicit formula-to-parameter applicability
   table;
5. classify every descriptor as inspect-only or writable and assign risk/profile;
6. generate JSON catalog and TypeScript/Zod data;
7. compare generated output to a reviewed golden snapshot;
8. run canonical `.fract` round-trip/value-token fixtures and real renders;
9. fail CI on unreviewed catalog drift.

Environment-derived defaults are recorded as such and are not treated as stable
portable constants. Missing public bound/applicability evidence keeps a
descriptor inspect-only.

## Workspace and job storage

Managed layout:

```text
work-root/
  audit.jsonl
  workspaces/<uuid>/
    manifest.json
    <scene>.fract
    output/
    profile/
    jobs/<job-id>.json
    quarantine/
```

All metadata writes are create-new or atomic replacement with flush/close/hash
verification. Jobs and manifests use strict versioned schemas. Startup recovery
re-admits every nonterminal job, proves whether its process is absent, quarantines
unverified artifacts, and records `orphan-recovered`; it never blindly resumes a
Mandelbulber process.

Artifact IDs are generated server-side and map through manifest data, never by
concatenating client paths. Retention and quota enforcement archive or delete
only verified managed workspaces and quarantine data.

## Render capability policy

### Preview and production stills

- Preview remains CPU-only PNG and synchronous for compatibility.
- Production stills use reviewed server presets and the finite job engine.
- Each preset fixes format, dimension/pixel range, timeout, concurrency, output
  count, retention, and adapter operation.
- Exit code and stdout are diagnostic. Verified artifact structure and expected
  dimensions are mandatory.

### External assets

Assets require configured read-only roots, regular-file admission, MIME/size
limits, SHA-256 manifests, and adapter-reviewed parameter references. Clients
select opaque admitted asset IDs, never paths. Remote downloads are outside the
MCP server.

### Animation

Flight and keyframe support ships only after exact 2.34 runtime tests or a later
adapter prove finite range, noninteractive overwrite behavior, output naming,
cancellation, and exit behavior. Each animation request has fixed start/end/frame
limits and a fresh output directory. Existing frames are never deleted by
default.

### GPU/OpenCL

GPU support requires hardware/driver fingerprint admission, a dedicated worker
profile, shader/kernel timeout policy, memory/concurrency budgets, cache
inventory, CPU fallback rules, and separate real-hardware CI. A build advertising
OpenCL does not automatically enable the advanced profile.

### Voxel export

Voxel output gets a separate tool/job mode, extension/content validator, byte
quota, dimension limit, timeout, and resource MIME. It does not reuse PNG success
logic.

### Restricted capabilities

Netrender endpoints, credentials, scripts, and custom formula source are never
client inputs. Restricted workers can only use administrator-approved immutable
configuration/template hashes under a dedicated account and network allowlist.
These remain `blocked-upstream` until structured outcomes, cancellation, and
profile isolation can be verified.

## Upstream machine-interface proposal

The preferred long-term integration is a versioned upstream CLI contract that
provides:

- JSON parameter schema with applicability and explicit range presence;
- strict validation without mutation;
- explicit profile/config/cache/log roots;
- structured render initialization, execution, save results, diagnostics, and
  stable exit codes;
- finite animation operations;
- progress and cancellation events;
- a contract version independent from the GUI version.

The standalone MCP remains the security and policy boundary. It does not link to
Mandelbulber internals. Existing file/CLI adapters remain until the upstream
contract is released and verified.

## Delivery roadmap

### Phase 1 — truth reconciliation

Status: `implemented` by the documentation reconciliation commit when all exit
criteria below pass.

Deliverables:

- this authoritative master plan;
- historical/current banners in every investigation document;
- current capability, version, profile, and release matrices;
- runtime test matrix with evidence and remaining commands;
- README links to master/operator/tool/security/compatibility documentation.

Exit criteria:

- one unambiguous master plan;
- no document claims the executable is unavailable;
- 2.35-dev claims are explicitly historical;
- current 2.34 code/evidence and remaining tests are accurate.

### Phase 2 — close 0.1 hardening gates

Status: `pending`.

Execute and record:

- invalid resolution and format;
- missing scene;
- unknown override;
- malformed/unknown records;
- disposable `--touch` before/after hashes;
- nonexistent/unwritable output destination false success;
- requested/default log routing;
- dedicated restricted Windows account write inventory;
- privileged symlink, junction, hard-link, identity-race, and atomicity tests;
- timeout, cancellation, descendant cleanup, shutdown, concurrency, quota, and
  audit-size/redaction tests;
- invalid/late-mutated/unexpected artifact corpus.

Exit criteria:

- no test can escape roots, alter templates, bypass provenance, orphan a process,
  or produce success without a verified artifact;
- all observed writes are within approved install/profile/work roots;
- blocked privileged/account tests have exact commands and named owners rather
  than silent skips.

### Phase 3 — 0.2 workspace/schema/resource foundation

Status: `pending`.

Implement the adapter registry, manifest v2, workspace lifecycle, read-only
schema/artifact/log resources, template discovery, v1 read compatibility, and
explicit upgrade-by-clone.

Exit criteria:

- current six tools are unchanged for existing clients;
- resources cannot read across workspaces or expose host paths;
- v1 workspaces remain usable;
- new workspaces are v2 and identify their exact adapter/catalog;
- SDK tests cover every tool/resource and pagination boundary.

### Phase 4 — 0.3 reviewed scene control

Status: `pending`.

Ship categories in this order:

1. camera and target;
2. basic render quality;
3. lights;
4. materials;
5. formula stack and reviewed formula parameters.

Each category requires a complete reviewed catalog slice, source anchors, typed
schemas, byte-diff fixtures, malformed/boundary tests, and real 2.34 renders.
Unsupported descriptors remain inspect-only.

### Phase 5 — 0.4 finite job engine

Status: `pending`.

Implement submit/status/cancel, persistence, idempotency, recovery, progress,
budgets, artifact retention, quarantine, and process-tree cleanup. CPU stills ship
first.

Exit criteria include forced shutdown/restart, duplicate submission,
cancellation race, timeout, descendant, partial artifact, quota, and retention
tests.

### Phase 6 — 0.5+ advanced execution

Status: `pending` or `blocked-upstream` by capability.

Add approved assets, finite flight/keyframe animation, GPU, and voxel as separate
modules with separate policies and tests. Keep netrender and trusted code-bearing
templates blocked until their restricted-worker gates pass. Never expose the
common queue.

### Phase 7 — version/platform expansion and 1.0

Status: `pending`.

Add exact adapters one version at a time. Add Linux only after filesystem,
process-group, profile, packaging, and real-binary tests pass. Release 1.0 after
the 2.34 adapter, stable contracts, migrations, operator docs, and production
security gates are complete.

## Test strategy

### Unit and property tests

- schemas, parsers, resource limits, serialization, descriptor catalogs;
- byte-span preservation, replay, manifests, migrations, redaction;
- numeric/vector/enum boundaries and formula applicability;
- pagination, idempotency, retention, and state machines.

### Filesystem tests

- traversal, drive-relative, UNC, device namespaces, ADS, reserved names;
- symlinks, junctions, reparse points, hard links, identity replacement, races;
- create-new, atomic replace, interrupted writes, quota, archive/delete tokens;
- template immutability and workspace/resource authorization.

### Process tests

- spawn failure, nonzero exit, output flooding, false success;
- timeout, cancellation, descendants, disconnect, shutdown, recovery;
- semaphore/concurrency, fixed argv, sanitized environment, executable
  replacement, profile/output inventory.

### Artifact tests

- missing, empty, oversized, linked, late-mutated, malformed, wrong dimension,
  unsupported MIME, unexpected files, partial/quarantined outputs.

### Protocol tests

- exact tools/resources, strict inputs and outputs, stable errors;
- no stdout contamination, host paths, stack traces, code, endpoints, or secrets;
- bounded content and `isError` behavior;
- backward compatibility for all six 0.1 tools.

### Real-binary tests

Every adapter/profile requires a gated suite on a dedicated runtime account.
Fixtures record executable hash, version, platform, source adapter, command
operation, duration, process result, observed writes, artifact metadata, and
cleanup result.

## Release matrix

| Release | Required scope | Status |
| --- | --- | --- |
| `0.1.0` | Current six-tool bounded preview MVP | `implemented`; real path `verified`; hardening incomplete |
| `0.1.x hardened` | All feasible Phase 2 gates | `pending` |
| `0.2` | Adapter registry, manifest v2, workspace/resources/schema foundation | `pending` |
| `0.3` | Reviewed schema-driven creative scene controls | `pending` |
| `0.4` | Persistent finite CPU render jobs | `pending` |
| `0.5+` | Separately gated advanced capabilities | `pending`/`blocked-upstream` |
| `1.0` | Stable contracts, hardened 2.34, migrations, operator docs | `pending` |

Release checks for every version:

- clean upstream and MCP worktrees;
- reproducible `npm ci` and full automated suite;
- required real-binary/privileged matrices complete;
- no unresolved high-severity production dependency issue;
- no release blocker hidden as a skipped test;
- documented residual risks and compatibility;
- meaningful user-authored commits without AI attribution.

## Permanent exclusions

These are not roadmap items:

- GUI automation;
- arbitrary shell commands or executable paths;
- client-supplied raw argv, environment, absolute paths, network endpoints,
  scripts, formula source, or arbitrary overrides;
- complete custom `.fract` canonical serializer;
- direct linking to Mandelbulber internal C++ objects as a public ABI;
- silently accepting unverified Mandelbulber versions;
- trusting exit zero, stdout, or claimed save paths as render success;
- Mandelbulber common queue mode;
- remote/multi-user HTTP transport inside this standalone local server.

## Definition of product completion

The MCP is complete at 1.0 when:

- the exact 2.34 Windows adapter passes all production gates;
- the current six tools remain backward compatible;
- managed workspaces, resources, schema, reviewed scene controls, and finite CPU
  jobs are stable;
- every enabled capability has a profile, descriptor/operation contract, cost
  limits, threat model, fixtures, and real acceptance evidence;
- every unsupported capability is visibly `pending`, `blocked-upstream`, or
  `excluded` rather than implied;
- no developer must repeat the source investigation to add a reviewed descriptor
  or exact-version adapter.
