# Mandelbulber MCP security model

Status: **current 0.11.0 security contract**
Last reconciled: **2026-08-09**
Production status: **implementation complete; 1.0 deployment/signing gates remain**

This document is normative. The server treats MCP inputs, scene bytes, Mandelbulber output, artifacts, and persisted records as untrusted. Administrator configuration is trusted only after admission; the native renderer remains inside a constrained process/filesystem boundary.

## Trust zones

| Zone | Examples | Enforcement |
| --- | --- | --- |
| administrator configuration | executable/root/hash, helper/hash, template/work roots, profile, limits | startup schema/path validation; never tool inputs |
| reviewed immutable data | exact adapter, catalog v2, template hashes | checked-in policy, source anchors, read-only deployment |
| managed mutable state | scenes, manifests, revisions, jobs, audit, artifacts | opaque IDs, containment, identity/hash, quotas, atomic writes |
| child process | Mandelbulber 2.34, FFmpeg, FFprobe | fixed argv/env/cwd, Job Object, timeout/cancel, bounded capture |
| MCP client | every tool argument/resource URI | strict schemas/profile ceiling/bounded responses |

## Command and executable boundary

`src/config.ts`, `src/mandelbulber.ts`, and `src/process-runner.ts` require a server-configured absolute executable below its configured root, a reviewed SHA-256, a regular non-linked identity, and exact CLI output `Mandelbulber 2.34`. Hash and identity are rechecked before execution.

Rendering uses only this argv shape, with each value a separate argument:

```text
mandelbulber2 --nogui --no-cli-color --format png --res WIDTHxHEIGHT
  --output OUTPUT --logfilepath LOG SCENE
```

`spawn` uses `shell: false`. Clients cannot supply commands, flags, overrides, formats, executables, environments, working directories, native paths, endpoints, credentials, scripts, or code.

Finite animation additionally requires administrator-configured FFmpeg/FFprobe binaries below one encoder root with reviewed SHA-256 values. The server rejects links, containment changes, identity races, and hash changes before submission/execution. Encoder/probe argv is fixed; clients cannot provide codecs, filters, presets, CRF, frame patterns, paths, or timeouts.

## Native Windows supervisor

The dependency-free C++ helper implements protocol 1. Before each supervised launch the server recomputes its SHA-256. The helper:

- creates a Windows Job Object with `KILL_ON_JOB_CLOSE`;
- applies Job-memory and active-process limits;
- starts Mandelbulber suspended, assigns it to the Job Object, then resumes it;
- monitors the Node parent and terminates the whole job if Node exits;
- returns the renderer exit code and inherits bounded stdout/stderr pipes;
- terminates the Job Object on timeout/cancellation when Node closes the helper process;
- exposes `--production-check` and requires a non-elevated identity, NTFS/reparse-free executable/template/work roots, writable work storage, and non-writable executable/template roots before every production render.

Verified evidence includes output/exit forwarding, cancellation, dummy-child parent crash, and a real slow Mandelbulber render where force-killing Node removed both the helper and observed renderer child with no PNG left.

The checked-in helper is unsigned development evidence. Authenticode signing is a 1.0 gate.

## Filesystem containment

`src/fs-policy.ts` accepts namespaced logical paths only. Contract schemas reject traversal, absolute/drive/UNC/device/ADS forms, backslashes, NULs, unsafe segments, and Windows reserved basenames.

The policy:

- canonicalizes disjoint template/work roots;
- rejects linked configured roots and linked path components;
- rejects regular files with link count other than one;
- opens files and compares device/inode/size/mtime/link identity before and after reads;
- uses create-new for new files and sibling temporary files plus rename for replacement;
- rechecks expected scene hash/revision and serializes mutations per workspace;
- scans managed storage, link state, and quota before reservations;
- validates deletion trees before recursive removal.

Current tests pass for junction roots, internal output junctions, external hard links, logical UNC/device/ADS/reserved inputs, identity changes, and quota limits. File/directory symlink coverage remains privilege-gated on this machine; generic reparse/mount-point and adversarial replacement-race CI remain 1.0 gates.

## Template and scene control

Only trusted templates are cloned. Templates are never mutated, archived, deleted, or used as render output roots.

Catalog-v2 mutations require current scene SHA-256 and workspace revision. The editor replaces reviewed value spans or selected whole record lines while preserving unrelated bytes, comments, ordering, and newline style. Missing, duplicate, malformed, scripted, ambiguous, unsupported, nonfinite, or out-of-policy records fail closed. Every batch is atomically written and recorded in a hash-chained revision journal.

No full `.fract` serializer is used. Static validation is explicitly `static-subset`; it cannot convert Mandelbulber’s tolerant decoder into authoritative validation.

Scripts and custom formula source are never client inputs. External assets and texture paths remain inspect-only until the future immutable asset registry.

## Workspace, resource, and deletion boundary

Manifest v2 records adapter/catalog, immutable template identity/hash, current scene identity/hash/revision, approved edit journal, lifecycle, and authorized artifacts. Legacy upgrades clone; they do not rewrite originals.

Archive makes a workspace immutable. Delete requires a short-lived token and fresh tree/link/identity validation. Quarantine makes a contradictory workspace read-only; clients cannot clear it.

Schema, image, video, and log resources use opaque URIs. Reads authorize the artifact against the current manifest, enforce kind/MIME/size, reread a contained regular file, and compare exact hash. Absolute paths and environments are not returned.

## Job durability and recovery

New jobs use record version 2 and persist:

- scene hash/revision and exact adapter/render class;
- fixed request/argv metadata and executable identity;
- normalized request hash and optional workspace-scoped idempotency key;
- timestamps, state/progress, bounded process diagnostics, and artifact identity;
- producer job/operation IDs.

Idempotent repeats return the original job; key reuse with different normalized input returns `JOB_IDEMPOTENCY_CONFLICT`.

Artifact finalization uses a transaction journal: prepare verified artifacts, admit them to the manifest, persist terminal job state, then remove the journal. Restart either completes the exact transaction, removes unadmitted staged output, or quarantines contradictory hash/identity evidence. Interrupted running jobs fail with `JOB_INTERRUPTED`; stale persisted PIDs are never killed after restart.

Terminal retention defaults to 30 days and is administrator-configurable. Workspace deletion removes associated managed state. Audit/job payloads and stdout/stderr are bounded.

Animation jobs have a separate strict record/transaction store, but use the same workspace-scoped idempotency, terminal retention, manifest admission, quarantine, cancellation, and restart rules. Running animations recovered without a transaction fail as `ANIMATION_INTERRUPTED`; a prepared video is exposed only when FFprobe/hash evidence and manifest identity reconcile exactly.

## Render success and cost controls

Exit code and human output never establish success. A render succeeds only with a regular, contained, nonempty PNG whose signature, IHDR, dimensions, size, scene hash, SHA-256, and manifest admission all pass. Missing, empty, oversized, linked, mutated, malformed, wrong-dimension, and unexpected outputs fail.

Preview: CPU/PNG, 5–512, 262,144 pixels, 120 seconds, 64 MiB PNG.

Production defaults: CPU/PNG, 2048 maximum dimension, 4,194,304 pixels, 600 seconds, 256 MiB PNG, 4 GiB Job memory, four Job processes, one production job, 10 GiB work storage. Compiled hard ceilings are 4096, 16,777,216 pixels, 3,600 seconds, 8 GiB, two total renders, and 50 GiB storage. Administrator settings may not exceed them.

Production requires explicit profile/enable settings, dedicated-account confirmation, configured helper/executable hashes, and a successful helper host check immediately before launch. The environment confirmation alone cannot bypass the native ACL/topology test. The server scheduler—not Mandelbulber common queue—owns concurrency and recovery.

Finite animation: CPU/H.264/yuv420p MP4 only; even dimensions 64–512 and 262,144 pixels; 1–10 seconds; 6–12 FPS; at most 120 individually verified PNG frames; 900-second wall limit; 128 MiB MP4; one concurrent animation. Camera/roll, light, material, and Mandelbulb-power values come only from reviewed bounded keyframe schemas. Formula switching, non-Mandelbulb morphs, assets, textures, scripts, custom code, native Mandelbulber animation tables, and common queue are not accepted.

The canonical scene is never mutated by an animation. Ephemeral frame scenes and PNGs are byte-derived inside the same managed workspace, rendered through the Job Object supervisor, and removed after final admission. MP4 success requires ISO-BMFF markers plus exact FFprobe container, H.264 codec, yuv420p format, dimensions, FPS, frame count, duration, size, identity, SHA-256, and manifest transaction evidence.

## Deployment gate

Run `npm run check:windows-production` under the intended service identity. A pass requires:

- nonadministrator/non-elevated identity;
- exact executable and helper hashes;
- successful native NTFS/reparse host check;
- reparse-free executable/template/work roots;
- executable and template roots not writable by the service identity;
- work root writable by the service identity;
- report path contained below the work root.

The current development run is rejected because the template root is writable: both `templateRootReadOnly` and the aggregate `supervisorHostCheck` report false, so production deployment correctly remains blocked. The operator confirmation environment variable must only be set after this report passes and write auditing is archived.

The service identity must have no access to unrelated projects/credentials and outbound network should be denied. Mandelbulber 2.34 was observed writing to the real Windows profile despite environment redirection; therefore a dedicated account and write inventory are mandatory.

## Threat/control matrix

| Threat | Control | Status |
| --- | --- | --- |
| arbitrary command/shell injection | fixed argv, `shell:false`, no raw client fields | implemented/tested |
| executable substitution | root/path/identity/SHA/version admission every launch | implemented/tested |
| helper substitution | helper identity/SHA before launch | implemented/tested |
| path traversal/UNC/device/ADS | logical schemas and canonical containment | implemented/tested |
| symlink/junction/reparse escape | component checks/native host check/privileged matrix | junction pass; privileged remainder blocked-external |
| hard-link escape | link-count checks across scene/store/artifacts/deletion | implemented/tested |
| template overwrite | read-only clone boundary and deployment ACL check | implemented; deployment evidence pending |
| stale/concurrent mutation | expected hash/revision/workspace lock | implemented/tested |
| malformed `.fract` | lexical limits, provenance, scripts/custom code rejection | implemented/tested |
| expensive render | fixed dimensions/time/memory/process/storage/concurrency | implemented/tested |
| false success | independent PNG and manifest verification | verified against 2.34 |
| false video success | per-frame PNG plus fixed FFmpeg and independent FFprobe/hash/manifest verification | verified against real 10 s/120-frame run |
| timeout/cancel orphan | Job Object/process-tree termination | verified |
| unclean Node crash orphan | Job Object parent monitor | verified with real renderer |
| crash finalization split-brain | transaction journal/reconciliation/quarantine | implemented/tested |
| output flooding | bounded capture and payload schemas | implemented/tested |
| artifact exfiltration | opaque manifest authorization, MIME/hash/size | implemented/tested |
| encoder/codec injection | administrator-only root/path/hash; fixed FFmpeg/FFprobe argv | implemented/tested |
| accidental final render | preview default; production explicit/admin-limited | implemented/tested |
| client scripts/custom code/network | no public surface | excluded/blocked-upstream |

## Residual risks and release blockers

The remaining 1.0 blockers are external/operational:

1. restricted service-account write inventory and passing deployment report;
2. privileged generic-reparse/mount-point and adversarial TOCTOU CI;
3. Authenticode-signed helper plus published signed hash/metadata;
4. final release CI/package evidence.

Residual product risks remain even after those gates: native Qt/image/formula parsers are attack surfaces; trusted templates can be computationally expensive; validation is a static subset; the local Mandelbulber hash is deployment-specific; and two moderate transitive Hono static-server advisories remain in the SDK dependency graph even though this server registers only stdio.

Netrender and trusted code-bearing templates remain blocked upstream. GUI automation, arbitrary commands/flags/overrides/code/codecs/endpoints, and Mandelbulber common queue remain permanently excluded.
