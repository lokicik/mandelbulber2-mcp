# Tool and resource reference

Status: **current 0.11.0 public contract**
Transport: **stdio only**
Adapter: **`mandelbulber-2.34-windows`**
Inventory: **26 tools, 3 resource templates**

All inputs/outputs are strict; unknown fields fail. Every result contains `ok`, UUID `operationId`, exact version or `null`, and bounded `diagnostics`. Failures set MCP `isError: true`. Public data omits absolute paths, executable paths, raw argv, environments, credentials, stacks, and internal PIDs.

## Stable six

| Tool | Main input | Purpose/boundary |
| --- | --- | --- |
| `mandelbulber_probe` | `{}` | hash/identity-admit fixed executable and require exact `Mandelbulber 2.34` |
| `fract_inspect` | logical `scenePath` | lexical header/sections/records/duplicates/scripts/hash; no semantic-validity claim |
| `fract_clone` | trusted `templatePath`, safe `destinationName` | byte-identical clone into new manifest-v2/catalog-v2 workspace |
| `fract_patch_safe` | managed scene/hash and 1–3 safe edits | compatibility wrapper for detail/width/height |
| `fract_validate` | managed scene/hash | provenance plus conservative `static-subset` validation |
| `fract_render_preview` | scene/hash, width/height, output basename | synchronous fixed CPU PNG preview, 5–512 and 120 seconds |

These names and the shared envelope remain compatible through `1.x`.

## Discovery and typed scene tools

| Tool | Input summary | Result/restriction |
| --- | --- | --- |
| `template_list` | optional cursor, limit 1–100 | sorted logical path/hash/size; no host paths |
| `scene_schema` | adapter; optional category, formula, name, mutability, risk; cursor/limit | reviewed catalog-v2 descriptors only |
| `scene_get` | scene/hash/revision; 1–8 reviewed main names | typed value plus exact raw record/line |
| `scene_patch` | scene/hash/revision; 1–8 typed edits | atomic batch, previous/new hash/revision, byte-preservation result |
| `camera_set` | scene/hash/revision, camera/target, optional FOV/perspective | derives top/rotation/distance and patches complete reviewed group |

`scene_get/patch` names are `detail_level`, `image_width`, `image_height`, `DE_factor`, `ambient_occlusion_quality`, `ambient_occlusion_enabled`, `raytraced_reflections`, and `reflections_max`. Width and height must be edited together and stay within preview policy.

Camera perspectives are `three_point`, `fish_eye`, `equirectangular`, and `fish_eye_cut`. Camera and target must be finite, distinct, and within declared bounds.

## Reviewed semantic tools

All semantic mutations require `scenePath`, current `expectedSha256`, and current `expectedRevision`. They require administrator profile `creative` or higher.

### `light_manage`

Discriminated `action`:

- `list`: lights 1–5;
- `create`: IDs 2–5, optional reviewed values, complete server defaults and generated name;
- `patch`: IDs 1–5, at least one reviewed value;
- `remove`: IDs 2–5 only, complete reviewed unscripted record family required.

Reviewed values include bounded booleans/numbers, position/rotation/target vectors, 16-bit RGB, type (`directional|point|spot|projection|beam`), and decay (`1/r|1/r2|1/r3`). Arbitrary suffixes/names/texture paths are rejected.

### `material_manage`

Actions: list existing IDs 1–64; patch one ID. Reviewed fields are surface/specular/transparency colors, metallic, reflectance, shading, specular/width, roughness, luminosity, surface/interior transparency, refraction, and Fresnel. Materials cannot be created/removed; textures/palettes/gradients/assets are inspect-only.

### `formula_stack_set`

Input: slot 1–9, symbolic formula `mandelbulb|mandelbox|menger_sponge`, optional Mandelbulb `power` 1–16. The adapter uses reviewed numeric IDs 2, 8, and 7 respectively, inserts missing reviewed defaults/sections, and leaves harmless obsolete parameters. Other formulas/parameters/scripts/custom code fail.

Every semantic mutation returns typed changes, previous/new hash and revision, operation ID, and bounded diagnostics.

## Workspace lifecycle

| Tool | Input | Behavior |
| --- | --- | --- |
| `workspace_list` | cursor/limit | bounded manifest summaries |
| `workspace_status` | workspace UUID | scene identity/revision/lifecycle/catalog/artifact IDs |
| `workspace_diff` | UUID/hash/revision | approved hash-chained edit ledger |
| `workspace_archive` | UUID/hash/revision | immutable state plus five-minute delete token |
| `workspace_delete` | UUID/token | delete only archived workspace after tree/link/identity scan |
| `workspace_upgrade` | legacy scene/hash/revision/new basename | clone/replay into new manifest-v2/catalog-v2 workspace |

Quarantined workspaces are read-only. Clients cannot clear quarantine. Templates never receive archive/delete tokens.

## Finite render jobs

### `render_submit`

```json
{
  "adapterId": "mandelbulber-2.34-windows",
  "scenePath": "workspaces/<uuid>/scene.fract",
  "expectedSha256": "<64 lowercase hex>",
  "expectedRevision": 2,
  "renderClass": "preview",
  "width": 320,
  "height": 240,
  "outputName": "preview-01",
  "idempotencyKey": "optional-safe-ascii"
}
```

`renderClass` defaults to `preview`. Production requires explicit administrator production configuration. Clients cannot provide timeout, format, executable, flags, environment, paths, or profile.

The normalized request hash includes adapter, scene, hash/revision, class, dimensions, and output name. Same workspace/key/request returns the original job; a changed request returns `JOB_IDEMPOTENCY_CONFLICT`.

### `render_status`

Input `{ "jobId": "<uuid>" }`. States: `queued|running|succeeded|failed|cancelled`; phases: queued/rendering/verifying/complete/failed/cancelled. Successful state includes opaque artifact URI and verified PNG metadata.

### `render_cancel`

Input `{ "jobId": "<uuid>" }`. Queued work cancels without spawn; running work terminates the owned Job Object and waits for terminal cleanup. Terminal jobs return `JOB_NOT_CANCELLABLE`.

Job records remain readable across restart. Running records recover to `JOB_INTERRUPTED`; exact prepared transactions complete, unadmitted staged files are removed, and contradictory evidence quarantines the workspace.

## Finite animation jobs

Animations require administrator profile `advanced`, a configured Win32 supervisor, and exact root/path/SHA-256 values for FFmpeg and FFprobe. Clients cannot provide binaries, native paths, codecs, filters, flags, timeouts, or profiles.

### `animation_submit`

The request uses the current managed scene/hash/revision, a safe output name, even width/height, duration, FPS, and reviewed tracks:

- duration 1–10 seconds, FPS 6–12, at most 120 frames;
- even dimensions 64–512, at most 262,144 pixels;
- one camera track with position, target, FOV, and optional all-or-none `rollDegrees` (`-45..45`) keyframes;
- optional unique light IDs 1–5 with position, intensity, RGB, and optional all-or-none size/visibility keyframes;
- optional unique material IDs 1–64 with surface RGB, luminosity, metallic, roughness, and optional all-or-none reflectance/specular/specular-width keyframes;
- optional unique Mandelbulb formula slots 1–9 with `power` (`1..16`) keyframes; the scene must already contain reviewed formula ID `2` and one unscripted power record for that slot;
- `linear|smoothstep` easing and optional safe idempotency key.

Every track has 2–32 strictly increasing keyframes, starts at zero, and ends at `durationSeconds`. Optional properties must appear at every keyframe in their track or at none. Referenced light/material/formula records must already be defined, unique, unscripted, and reviewed. The canonical scene is never mutated; each frame is an ephemeral byte-preserving derivative.

### `animation_status` and `animation_cancel`

Both accept one opaque job UUID. Status phases are `queued|rendering|encoding|verifying|admitting|complete|failed|cancelled` and report completed/total frames. Cancel terminates the active supervisor Job Object and removes unadmitted frames/scenes/video. A successful job contains one opaque `video/mp4` artifact with exact hash, size, width, height, duration, FPS, and frame count.

Each frame must pass PNG verification. The server then invokes fixed H.264/yuv420p FFmpeg argv, verifies container/codec/pixel format/dimensions/rate/count/duration/size with hash-pinned FFprobe, and transactionally admits the MP4. Restart completes an exact prepared video transaction or fails/quarantines contradictory evidence.

## Resources

| URI | MIME | Enforcement |
| --- | --- | --- |
| `mandelbulber://schema/{adapter}/{category}` | `application/json` | exact adapter/reviewed category, bounded JSON |
| `mandelbulber://workspace/{workspaceId}/artifact/{artifactId}` | `image/png` or `video/mp4` | current manifest authorization plus identity/hash/size/type verification |
| `mandelbulber://workspace/{workspaceId}/log/{logId}` | `text/plain` | current manifest authorization, bounded text, no NUL |

## Limits

| Policy | Preview | Production default/hard |
| --- | ---: | ---: |
| dimensions | 5–512 | 2048 default, 4096 hard |
| pixels | 262,144 | 4,194,304 default, 16,777,216 hard |
| timeout | 120 s | 600 s default, 3,600 s hard |
| PNG | 64 MiB | 256 MiB |
| Job memory/processes | helper default 4 GiB/4 | 4 GiB/4 default, 8 GiB/4 hard |
| total concurrency | 1 | 1 default, 2 hard; never two production |
| managed storage | 1 GiB | 10 GiB default, 50 GiB hard |
| scene/line/records | 8 MiB / 64 KiB / 10,000 | same |
| stdout/stderr | 64 KiB each | same |
| jobs | 10,000 records, 256 KiB each, 64 MiB store | same |
| finite animation | 1–10 s, 6–12 FPS, ≤120 frames, 64–512 even dimensions | one concurrent; 900 s; 128 MiB MP4 |

## Not registered

Assets, longer/production animations, voxel export, GPU/OpenCL, Linux, and additional versions are future exact modules. Formula morphing and Mandelbulber animation tables are not exposed. Netrender/trusted code templates are blocked upstream. GUI automation, arbitrary shell/argv/override/path/environment/endpoint/script/code/codec, and Mandelbulber common queue are permanently excluded.
