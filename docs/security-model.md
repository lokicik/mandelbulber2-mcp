# Mandelbulber MCP security model

Status: **current 0.4.0 product security contract**  
Last reconciled: **2026-07-21**  
Production status: **blocked on T20-T22**

This document is normative for the standalone server. The 2.35-dev source investigation remains historical evidence; current runtime support is the exact `mandelbulber-2.34-windows` adapter documented in [compatibility.md](compatibility.md).

## Boundary and evidence

The server assumes the MCP client, scene bytes, names, renderer streams, logs, artifacts, and persisted records are untrusted. Administrator configuration is trusted only after admission. The admitted Mandelbulber executable and trusted templates are still parsed and executed inside a constrained boundary because native parsers and renderers remain attack surfaces.

Current evidence layers are:

- **implemented:** enforced by current TypeScript code and automated tests;
- **verified:** exercised against the admitted local Mandelbulber 2.34 executable;
- **pending:** designed but not yet release-qualified;
- **blocked-upstream:** cannot be made trustworthy without an upstream or OS ownership contract;
- **excluded:** no public API will expose it.

Historical source facts behind this boundary are traced in [source-map.md](source-map.md), [cli-reference.md](cli-reference.md), and [fract-format.md](fract-format.md). Runtime contradictions and false-success cases are recorded in [unresolved-tests.md](unresolved-tests.md).

## Trust zones

| Zone | Examples | Policy |
| --- | --- | --- |
| administrator configuration | executable root/path/hash, template root, work root, profile ceiling | startup validation; never accepted from tools |
| immutable inputs | exact adapter catalog, reviewed template bytes | hashes, source anchors, read-only deployment |
| managed mutable state | manifest-v2 workspaces, scenes, jobs, audit, outputs | logical identifiers, quotas, strict schemas, atomic replacement |
| child process | admitted Mandelbulber 2.34 | fixed argv/env/cwd, one concurrent render, timeout/cancel/tree kill |
| MCP client | all tool arguments and resource URIs | strict schemas, profile ceiling, bounded output, no host paths |

## Implemented controls

### Executable and command admission

- `src/config.ts` accepts executable configuration only from the server environment and requires path, root, and lowercase SHA-256 together.
- `src/executable.ts` canonicalizes the configured root, rejects a linked/non-regular executable, checks containment and file identity, and recomputes SHA-256.
- `src/adapters.ts` admits only exact CLI output `Mandelbulber 2.34`; unknown versions never fall back to a range.
- `src/mandelbulber.ts` constructs a fixed argv array and `src/process-runner.ts` spawns directly with `shell: false`.
- Clients cannot provide an executable, flag, raw override, environment entry, working directory, format, network endpoint, or command fragment.

Only the preview still argv is emitted:

```text
mandelbulber2 --nogui --no-cli-color --format png --res WIDTHxHEIGHT
  --output OUTPUT --logfilepath LOG SCENE
```

Every value is a separate process argument derived from admitted state and validated typed input.

### Filesystem containment

`src/fs-policy.ts` is the shared path boundary. It:

- accepts only namespaced logical paths and server-generated workspace UUIDs;
- rejects traversal, absolute/drive/UNC/device/ADS-like forms through schema and segment checks;
- canonicalizes configured roots and requires template/work roots to be disjoint;
- rejects symbolic links, junction-like components, and regular files with link count other than one;
- compares file identity before, during, and after reads;
- uses create-new for new managed files and sibling temporary files plus rename for replacement;
- scans managed workspace bytes before allocation and reserves worst-case render output against the 1 GiB global work quota;
- rejects linked files during quota scans and during staged-output cleanup.

Windows privileged reparse-point and replacement-race coverage remains a production gate because the current account cannot create every fixture.

### Template and scene mutation

- Templates are read-only inputs and cannot be patched, overwritten, archived, or deleted.
- `fract_clone` copies admitted bytes into a new workspace and records source identity/hash/provenance in manifest v2.
- Every mutation requires current `expectedSha256` and `expectedRevision` preconditions.
- `src/fract.ts` edits only the byte span of an existing unique unscripted allowlisted value; unrelated bytes, ordering, comments, and newline style remain unchanged.
- `fract_patch_safe` remains limited to `detail_level`, `image_width`, and `image_height`.
- `scene_patch` exposes only reviewed scalar descriptors; `camera_set` exposes one reviewed consistent camera record group.
- Missing, duplicate, scripted, malformed, out-of-range, nonfinite, unsupported, or stale records fail closed.
- No complete custom `.fract` serializer is used.

Static validation is deliberately labeled `static-subset`. It cannot make Mandelbulber's tolerant decoder authoritative.

### Workspace lifecycle

- Manifest v2 records a monotonically increasing revision, provenance, scene hash, and authorized artifacts.
- Manifest v1 remains readable. Upgrade creates a new manifest-v2 workspace and replays supported deltas; the old workspace is not rewritten.
- Workspace mutation is serialized per workspace.
- `workspace_archive` issues a short-lived deletion token; `workspace_delete` requires the token and revalidates manifest identity and link state.
- Source templates can never receive an archive/delete token.
- Workspace/resource lists are bounded, sorted, and cursor based.

### Resources and information disclosure

Read-only resources use opaque identifiers:

- `mandelbulber://schema/{adapter}/{category}`;
- `mandelbulber://workspace/{workspaceId}/artifact/{artifactId}`;
- `mandelbulber://workspace/{workspaceId}/log/{logId}`.

`src/resource-service.ts` authorizes every artifact/log against the current manifest, rereads the contained regular file, verifies SHA-256 and MIME, and returns bounded content. Public tool/resource results do not expose executable paths, absolute workspace paths, environment values, raw command lines, stack traces, or credentials.

### Rendering and artifact success

Preview policy in `src/contracts.ts` is fixed:

- PNG-only CPU stills;
- dimensions 5-512;
- at most 262,144 pixels;
- one active Mandelbulber render;
- 120-second wall-clock timeout;
- 64 KiB capture per stdout/stderr stream;
- 8 MiB admitted managed-file limit, 64 MiB primary PNG policy ceiling, and 1 GiB work-root quota.

`src/png.ts` requires a nonempty regular PNG with valid signature, IHDR, exact requested dimensions, bounded size, and SHA-256. `src/mandelbulber.ts` enumerates output before/after and rejects unexpected files. Exit code and human output are diagnostic only because real 2.34 tests confirmed several false-success paths.

### Persistent finite jobs

`render_submit`, `render_status`, and `render_cancel` use the server scheduler, never Mandelbulber's common queue.

- Admission snapshots scene hash, revision, exact adapter, capability profile, fixed request values, and limits.
- `src/job-store.ts` validates bounded immutable JSON job records, serializes writes, rejects hard links, and caps record count/storage.
- A staged render is not manifest-authorized until PNG/log verification succeeds and both artifacts are added in one manifest replacement.
- Cancellation is serialized against process-start/finalization state. A cancelled or failed job removes its named staged PNG/log and admits no artifact.
- Timeout, explicit cancellation, stdio disconnect, and graceful server shutdown terminate the owned process tree and wait for settlement.
- Restart changes a persisted `running` record to `failed/JOB_INTERRUPTED` without killing the stale PID, because ownership cannot safely be inferred from a recycled process identifier.

One cross-file durability gap remains: manifest artifact admission and terminal job-record persistence are separate atomic file replacements. A crash between them can leave an authorized artifact with an interrupted job record. Recovery/quarantine or a transactional journal is required before 1.0.

### Audit and bounded storage

`src/audit.ts` writes schema-validated single-line JSON without raw host paths or secrets. Audit and job writers serialize concurrent appends/replacements, reject linked destinations, cap individual records, and enforce fixed total storage ceilings. Scene contents, client scripts, formula source, full environments, and unbounded renderer streams are not stored.

## Capability profiles

| Profile | Current public capability | Security status |
| --- | --- | --- |
| `preview` | stable six tools, discovery/workspaces/resources, reviewed scalar patch, synchronous CPU PNG | enabled by default; functionally verified |
| `creative` | preview plus semantic camera editing | functionally verified |
| `production` | creative plus persistent finite CPU still jobs under preview limits | functionally verified; not production-qualified |
| `advanced` | no extra tool is registered yet | pending separate animation/GPU/voxel/assets modules |
| `restricted` | no netrender or code-bearing tool is registered yet | blocked-upstream/administrator-only design |

A client cannot select or raise the ceiling. Selecting a higher administrator profile does not make an unimplemented capability available.

Scripts and custom formula source are never client inputs. A future restricted renderer may accept only an administrator-approved immutable template hash; endpoints and credentials remain administrator configuration.

## Threat/control matrix

| Threat | Required response | Current status |
| --- | --- | --- |
| shell or option injection | fixed argv, no shell/raw flags | implemented/tested |
| path traversal/host path leak | logical identifiers, canonical containment, redaction | implemented/tested |
| symlink/junction/reparse escape | component/link checks plus privileged fixtures | partial; T21 blocked |
| hard-link escape | link-count checks for admitted, mutable, stored, and deleted files | implemented/tested |
| source overwrite | immutable template boundary and clone-only write path | implemented/tested |
| stale/concurrent patch | hash and revision preconditions plus workspace lock | implemented/tested |
| unbounded render | dimension/pixel/time/concurrency/quota caps | implemented/tested |
| false render success | independent PNG verification | verified against 2.34 |
| orphan on timeout/cancel/disconnect | process-tree kill and graceful shutdown | verified for owned live process |
| orphan after unclean Node crash | OS-owned Job Object/process primitive | blocked; T22 |
| malformed `.fract` | strict lexical/static subset; trusted provenance | implemented/tested |
| expensive trusted template | timeout/quota; administrator review; future OS memory/CPU cap | residual risk |
| scripts/custom formula | client input permanently excluded | implemented by rejection |
| netrender/network endpoint | no public surface | excluded/blocked-upstream |
| artifact/log exfiltration | manifest authorization, MIME/hash checks, opaque URIs | implemented/tested |
| deletion abuse | archive token, expiry, identity/link rechecks | implemented/tested |

## Deployment requirements

Before production, run the server under a dedicated nonadministrator Windows identity with:

- read/execute only on the admitted Mandelbulber installation;
- read-only access to reviewed templates/assets;
- full control only over its private work/profile roots;
- no access to operator credentials or unrelated projects;
- outbound network denied;
- OS-level CPU, memory, disk, process-count, and child-process containment;
- audited write inventory and retention/backup policy.

Environment-only `HOME`/`USERPROFILE` redirection is insufficient for installed Mandelbulber 2.34: runtime testing observed writes resolving to the real profile. The dedicated account is therefore a release gate, not an optional recommendation.

## Production blockers and residual risks

Production release remains blocked by:

1. **T20:** dedicated-account filesystem/process-write inventory;
2. **T21:** privileged junction, symlink, generic reparse, replacement-race, ADS, UNC/device, and interrupted-write matrix;
3. **T22:** Windows Job Object or equivalent crash-owned descendant cleanup;
4. transaction/recovery handling for the artifact-manifest/job-record crash window;
5. complete OS CPU/memory/process limits and quota/retention operational evidence.

Additional residual risks:

- a reviewed template can still be computationally expensive at low resolution;
- native Qt/image/formula parsers remain an attack surface, so arbitrary scenes/assets are not admitted;
- the current 2.34 executable hash is local deployment evidence, not a universal release hash;
- validation remains a static subset until upstream exposes strict validation;
- two moderate transitive Hono static-server advisories exist through the MCP SDK; this stdio-only server does not register that path, but the dependency must be tracked.

See [unresolved-tests.md](unresolved-tests.md) for exact commands and [implementation-plan.md](implementation-plan.md) for release status.
