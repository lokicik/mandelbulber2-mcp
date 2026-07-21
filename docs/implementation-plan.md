# Mandelbulber MCP master implementation plan

Status: **authoritative living plan**  
Last reconciled: **2026-07-21**  
Current server release: **0.4.0**  
Current adapter: **`mandelbulber-2.34-windows`**

This is the sole product-wide source of truth. [implementation-plan-2.34.md](implementation-plan-2.34.md) is the exact adapter history, not a competing roadmap. Documents derived from the 2.35-dev source investigation are labeled historical evidence and do not expand runtime support.

## Status vocabulary

| Status | Meaning |
| --- | --- |
| `implemented` | Code exists and has automated coverage. |
| `verified` | Implemented and exercised against the admitted real 2.34 executable or named platform fixture. |
| `pending` | Approved design, but required implementation or acceptance gates remain. |
| `blocked-upstream` | Safe completion requires a new upstream contract or missing authoritative evidence. |
| `excluded` | Permanently outside this product's security boundary. |

Claims in this plan distinguish four evidence layers:

1. **confirmed source behavior**: exact Mandelbulber source symbol/anchor;
2. **confirmed runtime behavior**: observed against the admitted installed binary;
3. **implemented MCP behavior**: current TypeScript contract and tests;
4. **proposed/upstream behavior**: not exposed as a current capability.

## Product boundary

The target is broad, safe scene and render control, not desktop parity.

Locked decisions:

- exact Mandelbulber 2.34 Windows adapter first;
- new engine/platform adapters one exact version at a time;
- stdio-only transport and persistent server-managed workspaces;
- offline reviewed parameter catalogs;
- MCP resources for schemas, logs, and artifacts;
- administrator profile ceiling with no client elevation;
- standalone server using file/CLI integration;
- long-term upstream structured machine interface;
- no GUI automation, arbitrary command, shell, executable, raw argv/override, environment, host path, network endpoint, script, or custom formula source from clients.

## Confirmed baseline

| Item | Value | Status |
| --- | --- | --- |
| Mandelbulber source | tag `2.34`, commit `109fd69ae62f81ef199575d201a7f381fa5a5744` | `verified` |
| CLI identity | exact `Mandelbulber 2.34` | `verified` |
| Local Windows file/product version | `2.34.1.0` | `verified` metadata |
| Local executable SHA-256 | `234cd82629f47909e2aaa3446f10c691a2cccb081dfc093c962f0129e9892779` | `verified` for this machine only |
| Settings ceiling | numeric `2.34` | `implemented` |
| Node | `24.12.x` | `verified` |
| MCP SDK | `1.29.0` | `implemented` |
| Transport | stdio only | `implemented` |
| Current tool inventory | 20 strict tools | `implemented` |
| Current resource inventory | schema, artifact, log templates | `implemented` |

The executable hash is deployment admission data, not a universal package hash.

### Real acceptance completed

The admitted executable has passed:

- exact probe and executable identity admission;
- trusted template inspection and byte-identical manifest-v2 clone;
- `detail_level` mutation, static provenance validation, and 64x48 PNG render;
- semantic camera/target/FOV mutation followed by a second real render;
- persisted `render_submit` job followed to verified 64x48 artifact success.

Render success was established from a contained regular PNG with valid signature, IHDR, expected dimensions, bounded size, and captured SHA-256. Exit code and stdout were diagnostic only.

Current automated suite: 63 tests, 60 pass in the normal run, two real-binary tests are gated, and one symlink test skips without Windows privilege. Both gated tests pass when enabled. Production dependency audit currently reports two moderate and zero high/critical advisories; both moderate findings are the transitive Hono static-server advisory through the MCP SDK and are not reachable through this stdio-only server. They remain documented until the SDK updates its dependency range.

### Confirmed runtime limitations

- Missing scenes, unknown overrides/records, and output-save failures can still exit zero or produce plausible images.
- Requested `--logfilepath` was absent in observed 2.34 renders.
- `--touch` rewrites valid input and hung on a malformed disposable input.
- Environment-only Windows profile redirection did not contain all Mandelbulber writes.
- Mandelbulber common queue mode is persistent, not a finite job mechanism.
- No authoritative validation-only CLI or complete public schema exists.
- A PID persisted across a server crash cannot safely prove ownership after restart.

## Capability matrix

| Capability | Surface | Minimum profile | Status | Current boundary |
| --- | --- | --- | --- | --- |
| Exact executable probe | `mandelbulber_probe` | preview | `verified` | exact SHA/version, no client path |
| Lexical inspection | `fract_inspect` | preview | `implemented` | no semantic-validity claim |
| Trusted clone | `fract_clone` | preview | `implemented` | byte-identical, manifest v2 |
| Legacy safe patch | `fract_patch_safe` | preview | `implemented` | three existing unique unscripted records |
| Static validation | `fract_validate` | preview | `implemented` | provenance/static subset only |
| Synchronous CPU PNG | `fract_render_preview` | preview | `verified` | 5-512, 262,144 pixels, 120 seconds |
| Template discovery | `template_list` | preview | `implemented` | bounded logical metadata |
| Workspace lifecycle | `workspace_*` | preview | `implemented` | status/diff/archive/token-delete/v1 upgrade |
| Reviewed catalog | `scene_schema` tool/resource | preview | `implemented` | catalog v1, ten descriptors |
| Typed scalar reads | `scene_get` | preview | `implemented` | detail/width/height |
| Typed scalar batch patch | `scene_patch` | preview | `implemented` | detail/width/height |
| Semantic camera | `camera_set` | creative | `verified` | complete existing camera record group |
| Artifact/log resources | MCP resources | preview | `implemented` | opaque IDs, manifest authorization |
| Persistent finite still jobs | `render_submit/status/cancel` | production | `verified` | same render limits as preview |
| Job cancellation and disconnect | `render_cancel`/stdio lifecycle | production | `verified` | real PID exit, no output/resource leakage |
| Crash recovery | startup job scan | production | `implemented` | marks interrupted; does not kill stale PID |
| Larger administrator presets | render jobs | production | `pending` | no configurable budgets yet |
| Dynamic lights | `light_manage` | creative | `pending` | no complete reviewed suffix catalog |
| Materials | `material_manage` | creative | `pending` | no complete reviewed catalog |
| Formula stack/applicability | `formula_stack_set` | creative | `pending` | applicability evidence incomplete |
| Approved external assets | future asset registry | advanced | `pending` | no client paths/downloads |
| Finite flight/keyframe animation | future jobs | advanced | `pending` | runtime/cleanup gates incomplete |
| GPU/OpenCL | future jobs | advanced | `pending` | hardware policy/CI absent |
| Voxel export | future jobs | advanced | `pending` | validator/quota absent |
| Netrender | restricted worker | restricted | `blocked-upstream` | admin endpoints only if ever enabled |
| Trusted script/custom formula templates | restricted worker | restricted | `blocked-upstream` | immutable admin hashes only |
| Arbitrary overrides/argv/commands | none | none | `excluded` | permanent |
| Mandelbulber common queue | none | none | `excluded` | permanent |
| GUI automation | none | none | `excluded` | permanent |
| Remote HTTP/multi-user service | none | none | `excluded` | separate future product |

## Exact compatibility model

The registry contains one immutable adapter: `mandelbulber-2.34-windows`.

Each adapter must pin:

- exact CLI version string and settings ceiling;
- source tag/commit and platform;
- reviewed executable admission policy/hashes;
- supported fixed CLI operations;
- descriptor catalog version and source anchors;
- fixtures and real-binary acceptance results;
- platform filesystem/process implementation.

Unknown values fail closed. No range, prefix, family, or nearest-version matching is allowed. Windows and Linux are separate adapters even at the same Mandelbulber version.

## Parameter catalog

Catalog v1 contains ten source-anchored descriptors:

- preview scalar records: `detail_level`, `image_width`, `image_height`;
- camera records: `camera`, `target`, `camera_top`, `camera_rotation`, `camera_distance_to_target`, `fov`, `perspective_type`.

Every descriptor records canonical name, section, type, default, upstream bounds, stricter MCP bounds where applicable, enum values, serialization, applicability, risk tier, mutability, and exact source anchor.

The catalog is offline release data. The installed binary is never trusted to generate policy at startup. A future catalog pipeline must extract exact registrations, dynamic registrars, and formula metadata, then require human-reviewed snapshots and real fixtures. Unknown or incomplete descriptors remain inspect-only.

## Workspace model

New clones use manifest v2. Manifest v1 remains readable and is upgraded only by explicit clone-and-replay.

Manifest v2 records:

- UUID, creation time, exact adapter/catalog;
- immutable template logical path, identity, and SHA-256;
- current scene logical path, initial/current hashes, revision;
- approved value-span edit ledger;
- active/archived lifecycle;
- admitted image/log artifacts with opaque IDs and hashes.

The current manifest `capabilityProfile: "preview"` is a format baseline. Authorization always comes from the server's configured profile ceiling.

Mutations require current hash and revision where exposed. Only approved value spans change; no custom canonical serializer rewrites the full scene. Archive makes a workspace immutable. Delete requires a fresh five-minute token and a complete managed-tree link/identity scan. Templates cannot be overwritten or deleted.

## Public interfaces

### Stable through 1.x

The original six names and shared result envelope remain compatible:

- `mandelbulber_probe`
- `fract_inspect`
- `fract_clone`
- `fract_patch_safe`
- `fract_validate`
- `fract_render_preview`

### Current additive tools

- discovery/schema: `template_list`, `scene_schema`;
- typed scene: `scene_get`, `scene_patch`, `camera_set`;
- workspace: `workspace_list`, `workspace_status`, `workspace_diff`, `workspace_archive`, `workspace_delete`, `workspace_upgrade`;
- jobs: `render_submit`, `render_status`, `render_cancel`.

See [tool-reference.md](tool-reference.md) for exact schemas and failure modes.

### Current resources

```text
mandelbulber://schema/{adapter}/{category}
mandelbulber://workspace/{workspaceId}/artifact/{artifactId}
mandelbulber://workspace/{workspaceId}/log/{logId}
```

Reads re-admit regular files, verify manifest authorization/hash/size/MIME, enforce bounded content, and expose no host path.

## Capability profiles

Profiles are ordered ceilings. Clients cannot select or raise them.

| Profile | Implemented effect | Status |
| --- | --- | --- |
| `preview` | stable tools, discovery/workspaces/resources, three scalar descriptors, synchronous PNG | `verified` render path |
| `creative` | preview plus semantic camera | `verified` |
| `production` | creative plus persistent finite CPU PNG jobs under preview limits | `verified` core; hardening pending |
| `advanced` | currently same registered surface as production; planned asset/animation/GPU/voxel modules remain absent | `pending` |
| `restricted` | currently same registered surface as production; no netrender/code module exists | `blocked-upstream` additions |

Permanent invariants:

- shell is always false;
- no client command, executable, raw flags, environment, host path, endpoint, script, or custom code;
- no template write and no unmanaged scene render;
- strict path containment plus symlink/junction/hard-link/identity checks;
- fixed PNG format and bounded dimensions/time/concurrency;
- independently verified artifacts;
- bounded streams, resources, audit, job records, and workspace growth;
- process-tree termination for known live children on timeout/cancel/shutdown.

## Finite job architecture

Job records live under `work-root/jobs/<jobId>.json`, separate from workspace manifests. The record is strict, atomic, create-new/replace, hard-link rejected, at most 256 KiB, and the store is capped at 64 MiB/10,000 records.

Submission persists:

- scene logical path, exact hash/revision, workspace, adapter/profile;
- fixed internal argv and admitted executable hash;
- dimensions/format/timeout/output reservation;
- timestamps, phase, cancellation request;
- bounded process/diagnostic result and verified artifact identity.

The scheduler, not Mandelbulber `--queue`, owns finite concurrency. Current concurrency is one. Success points to a manifest-authorized artifact resource.

Normal timeout/cancellation/shutdown kills the known child tree. On restart, queued work may resume only under a sufficient administrator profile; a record left running becomes failed with `JOB_INTERRUPTED`. The stale PID is not killed after restart. Windows Job Object integration or an upstream ownership primitive is required before crash-orphan cleanup can be production-verified.

Current 0.4 limitations:

- no idempotency key;
- manifest artifact admission and terminal job persistence use separate atomic files, so their crash window still needs a recovery journal/quarantine policy;
- no quarantine/partial-output retention state;
- no larger configurable production preset;
- phase-level progress only;
- unclean-crash descendant ownership remains unproved;
- forced process crash can leave an unowned Mandelbulber process.

## Security architecture

Administrator configuration supplies canonical executable/root/hash, template root, work root, and profile ceiling. Client schemas accept only logical paths, UUIDs, safe basenames, reviewed enum/name values, finite numbers, hashes, and revisions.

Required controls already implemented include:

- argv-array spawning without a shell;
- exact executable re-admission/hash/version;
- disjoint canonical roots and safe logical path grammar;
- link/hard-link and file-identity checks;
- create-new clones, atomic scene/manifest/job replacement;
- expected hash/revision preconditions and provenance replay;
- fixed render policy, one slot, timeout, bounded capture;
- independent PNG and resource verification;
- archive/token deletion and template immutability;
- strict audit/job quotas and bounded public diagnostics;
- process-tree termination for known active children.

Production blockers remain:

- dedicated restricted Windows account write inventory;
- privileged symlink/junction/reparse-point and race suite;
- recovery/journaling for the manifest-artifact versus terminal-job crash window;
- OS-enforced CPU/memory/disk/process containment;
- verified crash-orphan ownership;
- unclean-crash descendant ownership and OS-enforced containment tests.

See [security-model.md](security-model.md) for the threat model and [unresolved-tests.md](unresolved-tests.md) for the runtime matrix.

## Delivery roadmap

### Phase 1: documentation and truth reconciliation

Status: `verified`.

The master plan, historical banners, 2.34 identity, runtime matrix, operator guide, tool reference, compatibility matrix, and README agree on current support.

### Phase 2: close 0.1 hardening gates

Status: `pending`.

Implemented evidence: invalid resolution/format, missing scene, unknown override/record, disposable touch, unavailable output, timeout/tree kill, hard-link rejection, audit bounds, cancellation race, quota contracts, and false-success artifact verification.

Remaining exit gates: dedicated-account write inventory, privileged reparse/race suite, unclean-crash descendant ownership, and OS quota/containment evidence.

### Phase 3: workspace/schema/resource foundation (0.2)

Status: `implemented`.

Manifest v2, v1 read/explicit upgrade, adapter/catalog metadata, workspace lifecycle, schema/artifact/log resources, template discovery, pagination, and cross-workspace authorization tests are present.

### Phase 4: reviewed scene control (0.3)

Status: `pending`.

Verified slices: three scalar descriptors and semantic camera. Remaining ordered slices: render-quality expansion, lights, materials, formula stack/applicability. Each needs complete source anchors, strict schema, byte-diff fixtures, malformed/boundary tests, and real renders.

### Phase 5: finite render jobs (0.4)

Status: `pending`.

Implemented and real verified: submit/status/cancel contracts, persistence, scheduler, bounded status, fixed execution metadata, artifact linkage, cancellation race handling, staged-output cleanup, explicit PID termination, stdio disconnect shutdown, and interrupted-record recovery.

Remaining exit gates: forced server-process crash/restart with descendant ownership, cross-file artifact/job recovery journaling, idempotency, quarantine/retention policy, and administrator-defined production budgets.

### Phase 6: advanced execution (0.5+)

Status: `pending` for approved assets/animation/GPU/voxel; `blocked-upstream` for netrender and trusted code-bearing templates.

Each module receives a distinct contract, profile gate, cost model, artifact validator, platform fixture suite, and real acceptance. Mandelbulber common queue remains excluded.

### Phase 7: version/platform expansion and 1.0

Status: `pending`.

Add exact adapters one version/platform at a time. Linux requires separate path, link, process-group, profile, package, and real-binary evidence. Release 1.0 only after the 2.34 production blockers, stable contracts, migrations, operator docs, and dependency review are complete.

## Verification strategy

- **Schemas/property tests:** strict inputs/outputs, parser limits, serialization, descriptors, manifests, jobs, redaction.
- **Filesystem tests:** traversal, UNC/device/ADS/reserved names, links/junctions/reparse points, hard links, replacement races, atomicity, quota, authorization.
- **Process tests:** spawn/nonzero/flood/false success, timeout/cancel/descendants, disconnect/shutdown/recovery, concurrency, fixed argv/environment.
- **Artifact tests:** missing/empty/oversized/linked/mutated/malformed/wrong dimension/unexpected MIME or files.
- **Parameter tests:** exact type/default/bounds/enum/serialization/applicability for each mutable descriptor.
- **Protocol tests:** exact inventory, strict envelopes, `isError`, bounded payloads, no stdout contamination or host paths.
- **Real-binary tests:** complete enabled-profile workflow per exact adapter under a dedicated account.
- **Release checks:** reproducible `npm ci`, clean worktrees, full tests, zero high/critical production advisories, documented moderate reachability, residual risks, and meaningful commits without AI attribution.

## Release matrix

| Release | Scope | Status |
| --- | --- | --- |
| `0.1.0` | six-tool bounded preview MVP | `verified` functionally |
| `0.1.x hardening` | feasible Windows hardening gates | `pending` |
| `0.2.0` | adapter/manifest-v2/workspace/schema/resources | `implemented` |
| `0.3.0` | scalar scene controls and semantic camera | `verified` slices; full phase `pending` |
| `0.4.0` | persistent finite CPU still jobs | `verified` core; production gates `pending` |
| `0.5+` | isolated advanced modules | `pending`/`blocked-upstream` |
| `1.0` | hardened 2.34 production contract | `pending` |

## Upstream machine-interface proposal

The long-term preferred interface is a versioned Mandelbulber machine contract providing:

- JSON parameter schema with explicit range presence and formula applicability;
- strict validation without rewrite;
- explicit profile/config/cache/log roots;
- structured initialization, execution, save results, diagnostics, and exit codes;
- finite animation operations;
- cancellation/progress events and process ownership.

The MCP remains standalone and retains its policy/resource boundary. It continues using the reviewed file/CLI adapter until an upstream contract is released and independently verified.

## Permanent exclusions

- GUI automation;
- arbitrary shell/command/executable;
- client raw argv/override/environment/absolute path/network endpoint;
- client scripts or custom formula source;
- complete custom `.fract` serializer;
- public linking to Mandelbulber's unstable internal C++ ABI;
- accepting unknown versions;
- trusting exit/stdout as render success;
- Mandelbulber common queue;
- remote multi-user HTTP transport in this standalone product.

## Definition of 1.0 completion

The product is complete at 1.0 when:

- the exact 2.34 Windows adapter passes all production blockers;
- the six stable tools remain backward compatible;
- manifest v2, resources, scalar/camera controls, and finite CPU jobs are stable;
- every enabled capability has a profile, descriptor/operation catalog, cost limits, threat model, fixtures, and real acceptance;
- unsupported work is explicitly `pending`, `blocked-upstream`, or `excluded`;
- no client can inject a command, flag, environment, host path, endpoint, script, or code payload;
- a contributor can add an exact descriptor/adapter without repeating the original source investigation.
