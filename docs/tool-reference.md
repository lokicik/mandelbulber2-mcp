# Mandelbulber MCP tool and resource reference

Status: **current 0.4 public contract**  
Transport: **stdio only**  
Exact adapter: **`mandelbulber-2.34-windows`**

All tools use strict input and output schemas. Unknown fields are rejected. Every result contains `ok`, a UUID `operationId`, `mandelbulberVersion` or `null`, and bounded `diagnostics`. Operational failures set MCP `isError: true`. Public results never contain an executable path, host workspace path, environment, raw command, stack trace, or credential.

## Stable six-tool contract

These names and their result envelope remain compatible through 1.x.

| Tool | Required input | Purpose and key failures |
| --- | --- | --- |
| `mandelbulber_probe` | `{}` | Re-admits the configured regular executable, verifies SHA-256, runs fixed `--version`, and requires exact `Mandelbulber 2.34`. Fails for missing, linked, replaced, mismatched, nonzero, timed-out, or wrong-version executables. |
| `fract_inspect` | logical `scenePath` | Returns lexical header, ordered sections/records, duplicate keys, script flags, size, and hash. It does not claim full Mandelbulber semantic validity. |
| `fract_clone` | trusted `templatePath`, safe `destinationName` | Creates a new UUID workspace, copies bytes unchanged, and writes manifest v2 provenance. Refuses overwrite, links, malformed/oversized input, and paths outside the template root. |
| `fract_patch_safe` | managed scene, `expectedSha256`, 1-3 edits | Compatibility wrapper for existing unique unscripted `detail_level`, `image_width`, and `image_height`. Enforces value/pixel limits and atomically records revision history. |
| `fract_validate` | managed scene, `expectedSha256` | Replays trusted provenance and applies the conservative static preview subset. Returns `validationStrength: "static-subset"`; it is not an upstream validation result. |
| `fract_render_preview` | scene/hash, optional width/height, safe `outputName` | Runs fixed CPU PNG argv, one at a time, for at most 120 seconds. Success requires a new regular contained PNG with valid signature/IHDR and exact dimensions. |

## Discovery and reviewed scene control

| Tool | Input summary | Output / restrictions |
| --- | --- | --- |
| `template_list` | optional cursor; limit 1-100 | Sorted logical template paths, SHA-256, and size. No host paths or link traversal. |
| `scene_schema` | exact adapter; optional category or exact reviewed name; cursor/limit | Catalog v1 descriptors with type, defaults, upstream/MCP bounds, enums, serialization, mutability, risk tier, and exact source anchors. Current categories: image dimensions, render quality, camera. |
| `scene_get` | scene/hash/revision, exact adapter, 1-3 names | Typed/raw values for `detail_level`, `image_width`, and `image_height`; targets must be existing, unique, and unscripted. |
| `scene_patch` | scene/hash/revision, exact adapter, 1-3 numeric edits | Batch mutation of the same three reviewed records. Returns previous/new hash and revision plus a byte-preservation assertion. |
| `camera_set` | scene/hash/revision, camera vector, target vector, optional FOV/perspective | Requires administrator profile `creative` or higher. Derives camera top, rotation, and target distance using the reviewed 2.34 `cCameraTarget` model and patches the complete existing record group. |

`camera_set` accepts perspectives `three_point`, `fish_eye`, `equirectangular`, and `fish_eye_cut`. Camera and target must be finite, distinct, and within the declared coordinate/distance limits. Missing, duplicate, scripted, or malformed target records fail closed.

## Workspace lifecycle

| Tool | Input summary | Result / restriction |
| --- | --- | --- |
| `workspace_list` | cursor; limit 1-100 | Bounded manifest v1/v2 summaries with opaque workspace IDs. |
| `workspace_status` | `workspaceId` | Current scene hash/revision, lifecycle, template provenance, catalog, and artifact identifiers. |
| `workspace_diff` | workspace ID, current hash/revision | Replayable approved value-token edit ledger and byte-preservation status. |
| `workspace_archive` | workspace ID, current hash/revision | Makes manifest v2 immutable and returns a five-minute deletion token. Re-archiving may issue a fresh token. |
| `workspace_delete` | workspace ID and live deletion token | Deletes only that archived workspace after recursive containment, link, hard-link, and identity checks. Templates are never deletable. |
| `workspace_upgrade` | legacy scene/hash/revision and new destination name | Clones and replays manifest v1 into a new manifest v2 workspace; the source is not changed or deleted. |

Every mutation requires the latest hash/revision where the contract exposes them. New clones are manifest v2. Manifest v1 is read-only except for explicit clone-to-v2 upgrade.

## Finite render jobs

These tools require administrator profile `production` or higher for submission. Status remains readable for persisted jobs.

### `render_submit`

Input:

```json
{
  "adapterId": "mandelbulber-2.34-windows",
  "scenePath": "workspaces/<uuid>/scene.fract",
  "expectedSha256": "<64 lowercase hex>",
  "expectedRevision": 2,
  "width": 64,
  "height": 48,
  "outputName": "preview-01"
}
```

The current production job preset deliberately retains preview limits: PNG, 5-512 per side, at most 262,144 pixels, 120 seconds, one concurrent render. The server persists the scene identity, adapter, profile, fixed internal argv, executable hash, timestamps, bounded process result, diagnostics, and artifact hash. Internal paths/argv/PIDs are removed from public status.

### `render_status`

Input: `{ "jobId": "<uuid>" }`.

States are `queued`, `running`, `succeeded`, `failed`, or `cancelled`. Progress is phase-level, not a claim of engine frame progress. A successful job contains an opaque artifact URI and verified PNG metadata.

### `render_cancel`

Input: `{ "jobId": "<uuid>" }`.

Queued jobs become cancelled without spawning. Running jobs persist the request, abort the owned process tree, wait for the worker to settle, and then return terminal status. Cancelling an already terminal job returns `JOB_NOT_CANCELLABLE`; cancellation is intentionally not advertised as idempotent in 0.4.

On restart, a record left `running` becomes failed with `JOB_INTERRUPTED`. A stale persisted PID is never blindly killed because PID identity cannot be proven after a crash. Crash-orphan ownership is a production blocker pending Windows Job Object support or an upstream process identity contract.

## Resources

| URI template | MIME | Authorization and bounds |
| --- | --- | --- |
| `mandelbulber://schema/{adapter}/{category}` | `application/json` | Exact adapter and one of `all`, `image-dimensions`, `render-quality`, `camera`. |
| `mandelbulber://workspace/{workspaceId}/artifact/{artifactId}` | `image/png` | Artifact must exist in that manifest and re-pass hash, size, PNG, and dimension verification. |
| `mandelbulber://workspace/{workspaceId}/log/{logId}` | `text/plain` | Manifest-authorized log only; at most 64 KiB and no NUL bytes. |

Resources expose opaque identifiers, not filesystem paths.

## Fixed policy limits

| Policy | Value |
| --- | --- |
| Preview/job default | 320x240 PNG |
| Dimensions | 5-512 per side |
| Pixel maximum | 262,144 |
| Render concurrency | 1 |
| Render timeout | 120 seconds |
| Scene size | 8 MiB |
| Line size | 64 KiB |
| Lines/records | 10,000 each |
| stdout/stderr | 64 KiB each |
| Workspace quota | 1 GiB |
| Audit file | 64 MiB maximum |
| Persistent job store | 64 MiB; 256 KiB per record; 10,000 records maximum |
| Workspace artifacts | 1,000 manifest entries |

## Not registered

`light_manage`, `material_manage`, and `formula_stack_set` remain pending complete 2.34 descriptor/applicability review. Animation, GPU, voxel, assets, netrender, and trusted-script execution have no public tool until their separate capability gates pass. Arbitrary shell, argv, overrides, paths, environments, endpoints, scripts, and custom formula source are permanently excluded.
