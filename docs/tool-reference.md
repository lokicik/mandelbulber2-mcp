# Mandelbulber MCP tool reference

Status: **current 0.1 public contract**
Transport: **stdio**

All tools return a strict structured envelope containing `ok`, `operationId`,
`mandelbulberVersion`, bounded `diagnostics`, and operation-specific metadata.
Expected operational failures set MCP `isError: true`. Absolute host paths,
environment values, stack traces, and raw secrets are never returned.

## Current tools

### `mandelbulber_probe`

Input: `{}`.

Admits only the administrator-configured executable below its configured root,
requires the configured SHA-256, invokes fixed `--version`, and requires exact
`Mandelbulber 2.34`. Reports supported and disabled capabilities.

### `fract_inspect`

Input: `{ "scenePath": "templates/...fract" | "workspaces/<uuid>/...fract" }`.

Returns lexical header, sections, raw value tokens, duplicates, scripts, and
scene hash. It does not claim complete semantic validity.

### `fract_clone`

Input: trusted logical template path and sanitized destination basename.

Creates a new unpredictable managed workspace, copies bytes exactly, and records
template identity/hash provenance. It refuses overwrite and never changes the
template.

### `fract_patch_safe`

Input: managed scene path, exact expected SHA-256, and one to three edits.

The only 0.1 writable records are existing unique unscripted
`[main_parameters].detail_level`, `image_width`, and `image_height`. All unrelated
bytes are preserved and the manifest revision/hash history is updated.

### `fract_validate`

Input: managed scene path and exact expected SHA-256.

Reconstructs the scene from the admitted template and approved edit history,
then applies the static preview subset. Returns
`validationStrength: "static-subset"`.

### `fract_render_preview`

Input: managed scene path/hash, optional bounded dimensions, and output basename.

Runs one fixed CPU PNG still with `shell: false`, a 120-second timeout, bounded
streams, and process-tree cleanup. Success requires a new contained regular PNG
with valid signature/IHDR and requested dimensions. Exit zero and stdout are
diagnostic only.

## Current policy limits

| Policy | Value |
| --- | --- |
| Preview default | 320x240 PNG |
| Dimensions | 5-512 per side |
| Pixel maximum | 262,144 |
| Render concurrency | 1 |
| Render timeout | 120 seconds |
| Scene size | 8 MiB |
| Line size | 64 KiB |
| Lines/records | 10,000 each |
| stdout/stderr capture | 64 KiB each |
| Work-root quota | 1 GiB |

## Planned additive interfaces

The following names are approved but not registered in 0.1:

- discovery: `template_list`, `scene_schema`;
- workspace: `workspace_list`, `workspace_status`, `workspace_diff`,
  `workspace_archive`, `workspace_delete`, `workspace_upgrade`;
- scene control: `scene_get`, `scene_patch`, `camera_set`, `light_manage`,
  `material_manage`, `formula_stack_set`;
- jobs: `render_submit`, `render_status`, `render_cancel`;
- resources: adapter schemas and managed workspace artifacts/logs.

Their exact release gates and security profiles are defined in
[`implementation-plan.md`](implementation-plan.md). Planned tools must not be
advertised before their implementation and SDK acceptance tests pass.
