> [!IMPORTANT]
> **Historical source evidence.** Source anchors and version-specific statements in this
> document describe the inspected 2.35-dev checkout. The supported runtime is the
> exact 2.34 adapter. The authoritative product status and any overriding version or
> runtime decisions are in [implementation-plan.md](implementation-plan.md).
>
> The six-tool MVP described here is implemented and preserved for compatibility; the current 23-tool 2.34 surface is documented in [tool-reference.md](tool-reference.md).

# Standalone Mandelbulber MCP MVP specification

## Goal and boundary

Build a standalone MCP server that can prove this bounded workflow:

1. Determine whether the configured Mandelbulber executable is callable and is
   exactly the supported `2.35-dev` baseline.
2. Inspect a trusted existing `.fract` template without changing it.
3. Clone it byte-for-byte into a server-managed workspace.
4. Change one existing, confirmed-safe record.
5. Apply conservative static validation.
6. Render a CPU-only low-resolution PNG still.
7. Return structured process and independently verified artifact metadata.

This document specifies interfaces only; no MCP implementation is part of the
investigation.

The acceptance template is:

```text
mandelbulber2/mandelbulber2/deploy/share/mandelbulber2/toolbar/mandelbulb_power_2.fract
```

It is a condensed settings file whose `[main_parameters]` section contains the
unique record `detail_level 2;`. `detail_level` is registered at
`mandelbulber2/mandelbulber2/src/initparameters.cpp:180` as a double with default
`1.0` and upstream range `1e-8..1e8`. The acceptance mutation replaces only the
value token, producing `detail_level 1;`.

## Compatibility contract

The server is pinned to:

- application version string: `2.35-dev`
- numeric settings version ceiling: `2.35`
- investigated Git source commit:
  `2a0026ea53c54bfaa5325329802d1ca90d61f24c`

The version string is defined in `src/system.hpp:38-39` and assigned to the Qt
application in `src/main.cpp:69-72`. Because installed packaging can patch source,
the Git commit cannot be proven from `--version` alone. The server reports the
commit as its *implementation baseline*, verifies the executable's version string,
and fails closed for every other version until a compatibility fixture suite is
run and the support table is deliberately updated.

## Shared data model

All tools return this conceptual envelope. Fields marked optional are omitted when
not applicable.

```json
{
  "ok": true,
  "operationId": "server-generated opaque id",
  "mandelbulberVersion": "2.35-dev",
  "diagnostics": [
    {
      "severity": "info | warning | error",
      "code": "stable_server_code",
      "message": "bounded human-readable text",
      "source": "server | static-validator | process"
    }
  ],
  "scene": {
    "path": "relative managed path",
    "sha256": "lowercase hex",
    "sizeBytes": 1234
  },
  "process": {
    "started": true,
    "exitCode": 0,
    "durationMs": 1234,
    "timedOut": false,
    "stdout": "bounded capture",
    "stderr": "bounded capture",
    "stdoutTruncated": false,
    "stderrTruncated": false,
    "logPath": "relative managed path"
  },
  "artifacts": [
    {
      "path": "relative managed path",
      "sha256": "lowercase hex",
      "sizeBytes": 1234,
      "mediaType": "image/png",
      "width": 64,
      "height": 48
    }
  ]
}
```

Absolute host paths and the full inherited environment are never returned.
Captured stdout, stderr, and log text are each capped at 64 KiB; truncation is
explicit.

## Tool contracts

### `mandelbulber_probe`

**Purpose:** verify the server-configured executable and report supported
capabilities before scene operations.

**Input:** `{}`. The client cannot supply a command or executable path.

**Output additions:**

```json
{
  "available": true,
  "configuredPathId": "administrator-defined identifier",
  "versionOutput": "bounded raw output",
  "versionMatched": true,
  "build": {
    "openclEvidence": "compiled | not-compiled | unknown",
    "mvpMode": "cpu-only"
  },
  "capabilities": {
    "inspect": true,
    "targetedPatch": true,
    "staticValidation": true,
    "stillPreview": true,
    "animations": false,
    "queues": false,
    "netrender": false,
    "gpu": false
  }
}
```

**Procedure:** canonicalize and identify the configured regular file, reject
reparse/symlink escapes, start it without a shell under the isolated environment,
run `--version`, enforce a 10-second timeout, and require an exact parsed
`2.35-dev` version. `--help-opencl` may be used only as diagnostic build evidence;
it does not enable GPU execution.

**Failure modes:** not configured, missing/non-regular file, path outside the
administrator allowlist, identity changed since configuration, spawn failure,
timeout, unexpected version output, version mismatch, or nonzero probe exit.

**Security restrictions:** no client-controlled path/argv/environment; isolated
home/profile; controlled executable working directory; bounded streams; process
tree killed on timeout.

### `fract_inspect`

**Purpose:** read the lexical structure of a `.fract` file without claiming full
Mandelbulber semantic validity.

**Input:**

```json
{ "scenePath": "relative/path.fract" }
```

**Output additions:**

```json
{
  "header": {
    "identifier": "Mandelbulber settings file",
    "fileVersion": 2.26,
    "format": "condensed | full | application"
  },
  "sections": [
    {
      "name": "main_parameters",
      "line": 4,
      "records": [
        {
          "name": "detail_level",
          "rawValue": "2",
          "line": 9,
          "scriptPresent": false
        }
      ]
    }
  ],
  "duplicateKeys": [],
  "validationStrength": "lexical"
}
```

**Procedure:** resolve within configured read roots, reject non-regular files and
files over 8 MiB, hash bytes before and after reading to detect concurrent change,
recognize newline style and the source-defined header/section/record grammar, and
report unsupported or suspicious content. Do not normalize or write.

**Failure modes:** path escape, reparse/symlink escape, non-`.fract`, non-regular
file, oversize, concurrent change, unreadable content, missing/invalid header, or
resource limits exceeded. Unknown parameters are diagnostics, not asserted as
valid or invalid unless they intersect an explicit MVP rejection rule.

**Security restrictions:** read-only; no Mandelbulber process; maximum 10,000
lines and 10,000 records; return bounded raw values and never return full custom
formula/script payloads.

### `fract_clone`

**Purpose:** create an immutable-provenance working copy of a trusted template.

**Input:**

```json
{
  "templatePath": "trusted/relative/template.fract",
  "destinationName": "preview-scene"
}
```

**Output additions:** source template identifier/hash, destination scene
path/hash, `bytesIdentical: true`, and provenance manifest identifier.

**Procedure:** resolve the template under an administrator-configured read-only
template root; sanitize `destinationName` to a basename and append `.fract`;
create a new request workspace; copy bytes with create-new semantics; fsync/close;
verify byte length and SHA-256; record source file identity, hashes, and ownership
in a server-side manifest.

**Failure modes:** untrusted source root, source link/reparse point, invalid name,
destination collision, file identity change, read/write failure, or hash mismatch.

**Security restrictions:** never overwrite templates or destinations; no client
absolute paths; destination must be a regular new file inside the managed scene
root; refuse hard-link identity with the source.

### `fract_patch_safe`

**Purpose:** change only reviewed existing records on a managed clone.

**Input:**

```json
{
  "scenePath": "managed/request/preview-scene.fract",
  "expectedSha256": "lowercase hex",
  "edits": [
    {
      "section": "main_parameters",
      "name": "detail_level",
      "value": 1
    }
  ]
}
```

Initial allowlist and MCP policy:

| Parameter | Type | Upstream bound | MVP bound |
|---|---|---|---|
| `detail_level` | finite double | `1e-8..1e8` | `0.01..2.0` |
| `image_width` | integer | `5..65535` | `5..512` |
| `image_height` | integer | `5..65535` | `5..512` |

When both dimensions are known, their product must not exceed 262,144 pixels.
The acceptance operation changes existing `[main_parameters].detail_level` from
the locale-independent token `2` to `1`.

**Output additions:** previous/new SHA-256, exact edited names and before/after raw
values, and `unrelatedBytesPreserved: true` established by a token-span diff.

**Procedure:** verify managed provenance and expected hash; require one exact
supported section and exactly one unscripted occurrence per edit; render values in
a locale-independent spelling accepted by `everyLocaleDouble()`; apply all edits
in memory; confirm no byte outside approved value spans changed; write a temporary
sibling, flush, re-check containment and file identities, atomically replace the
managed clone, and update the manifest.

**Failure modes:** stale hash, unmanaged scene, duplicate/missing key, unsupported
section/key, script-bearing record, malformed record, nonfinite/out-of-policy
value, dimension product exceeded, concurrent change, path/identity change, or
atomic replacement failure.

**Security restrictions:** no insertion/deletion, animation editing, arbitrary
key names, strings/paths, formula selection, scripts, or formula code; source
template remains immutable.

### `fract_validate`

**Purpose:** provide the strongest honest pre-render check available without an
upstream validation API.

**Input:**

```json
{
  "scenePath": "managed/request/preview-scene.fract",
  "expectedSha256": "lowercase hex"
}
```

**Output additions:**

```json
{
  "validForMvpPreview": true,
  "validationStrength": "static-subset",
  "checks": [
    { "name": "managed-provenance", "passed": true },
    { "name": "header-version", "passed": true },
    { "name": "section-bounds", "passed": true },
    { "name": "scripts-custom-code", "passed": true },
    { "name": "approved-delta", "passed": true }
  ]
}
```

**Procedure:** verify hash/provenance; exact header and version ceiling; known
section structure; only `[fractal_1]..[fractal_9]`; record/line/file limits;
absence of scripts, `formula_code`, animation sections, unsafe file references,
and duplicate patched keys; approved diff from the trusted template; dimension
policy; and all path/identity controls.

**Failure modes:** any failed check. Unknown scene semantics that are not covered
by trusted-template provenance produce an error, not a best-effort pass.

**Security restrictions:** static and read-only; never invokes `--touch`; never
claims full scene validity. The output must include: “Mandelbulber 2.35-dev does
not expose an authoritative validation-only CLI operation.”

### `fract_render_preview`

**Purpose:** render and verify one bounded still preview.

**Input:**

```json
{
  "scenePath": "managed/request/preview-scene.fract",
  "expectedSha256": "lowercase hex",
  "width": 64,
  "height": 48,
  "outputName": "preview"
}
```

`width` and `height` default to `320` and `240`, must each be `5..512`, and must
not exceed 262,144 pixels together. Output format is fixed to PNG. The timeout is
fixed at 120 seconds and cannot be increased by a client.

**Invocation:** pass these exact argv elements without a shell:

```text
<configured executable>
--nogui
--no-cli-color
--format
png
--res
<WIDTH>x<HEIGHT>
--output
<absolute managed output path ending .png>
--logfilepath
<absolute managed log path>
<absolute managed scene path>
```

This uses only flags registered in `command_line_interface.cpp:75-76,108-123,
142-153`. The dedicated `--res` override is applied after scene decoding at
`:324-328,955-980`.

**Procedure:** require a successful pinned probe and `fract_validate`; recheck the
scene hash and file identity immediately before spawn; use a fresh output
directory and isolated home/profile; set the executable installation directory as
working directory where required by the Windows shared-data lookup
(`system.cpp:80-84`); allow only one render concurrently; collect bounded streams;
kill the whole process tree on timeout; enumerate all created files; and verify the
expected artifact.

PNG verification requires:

- canonical path remains inside the request output root;
- regular non-link file, newly created by this operation;
- nonzero bounded size;
- exact eight-byte PNG signature;
- an `IHDR` chunk with requested width and height;
- SHA-256 calculation after the file is closed and stable;
- no unexpected artifacts except the controlled log and isolated application
  state.

**Failure modes:** failed/mismatched probe, failed validation, stale scene, spawn
failure, timeout, nonzero exit, rejected process diagnostic, missing/empty output,
path or identity escape, invalid PNG, dimension mismatch, oversized artifact, or
unexpected file. Because `cHeadless::RenderStillImage()` ignores render/save
results and prints success unconditionally (`headless.cpp:92-119`), artifact
failure overrides exit zero and stdout.

**Security restrictions:** CPU-only; no arbitrary argv, environment, format,
output directory, timeout, overrides, GPU, animation, queue, netrender, voxel, or
shell. Terminate descendants on cancellation and server shutdown.

## End-to-end acceptance case

Given a configured `2.35-dev` executable and the checked-in toolbar template:

1. `mandelbulber_probe({})` returns `versionMatched=true`.
2. `fract_inspect()` reports version `2.26`, format `condensed`, a unique
   unscripted `[main_parameters].detail_level` with raw value `2`, and the source
   SHA-256.
3. `fract_clone()` creates a byte-identical managed scene and provenance record.
4. `fract_patch_safe()` with the clone hash changes only `2` to `1`; a byte-span
   comparison proves no unrelated change.
5. `fract_validate()` returns `validForMvpPreview=true` and
   `validationStrength="static-subset"`.
6. `fract_render_preview()` invokes the exact argv sequence above for `64x48`.
7. The tool returns `ok=true` only after validating a `64x48` PNG and includes
   scene/process/log/artifact metadata. The source template hash is unchanged.

## Explicit non-goals

- No complete `.fract` parser/serializer.
- No scene creation from scratch.
- No arbitrary parameter editing.
- No scripts or custom formula code.
- No animation, render queue, netrender, voxel, GPU, final-quality render, or GUI
  automation.
- No Mandelbulber source modification or internal-library linking.
- No claim of authoritative validation until upstream exposes one.
