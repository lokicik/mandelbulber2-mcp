> [!IMPORTANT]
> **Historical source evidence.** Source anchors and version-specific statements in this
> document describe the inspected 2.35-dev checkout. The supported runtime is the
> exact 2.34 adapter. The authoritative product status and any overriding version or
> runtime decisions are in [implementation-plan.md](implementation-plan.md).

# Mandelbulber MCP security model

## Security boundary

The server treats all MCP inputs, scene bytes, template names, output names,
Mandelbulber stdout/stderr/log text, and renderer-created files as untrusted. The
configured executable and administrator-defined template roots are trusted only
after canonical-path and file-identity verification.

The MVP renders only server-managed clones of trusted templates. It does not
offer a general “render this arbitrary `.fract`” operation.

Source facts that shape the boundary:

- Startup creates/truncates a log and creates per-user data directories before
  CLI options are fully processed
  (`mandelbulber2/mandelbulber2/src/system.cpp:190-242`;
  `src/main.cpp:125-130`).
- Per-user application settings are loaded before scene CLI processing and can
  enable OpenCL or extra image channels (`main.cpp:157-172`;
  `initparameters.cpp:640-717`).
- `.fract` values can contain file paths, scripts, and compressed custom OpenCL
  formula code (`initparameters.cpp:1513-1902,1350-1358`;
  `settings.cpp:361-392`).
- The parser tolerates errors and coercion, while the direct headless renderer
  discards render/save status (`settings.cpp:762-849`;
  `headless.cpp:92-119`).
- Queue mode is persistent and animations can prompt or delete prior frames
  (`headless.cpp:123-155`; `animation_flight.cpp:825-875`;
  `animation_keyframes.cpp:801-845`).

## Mandatory controls

### Executable control and arbitrary command prevention

Threat: a client supplies another executable, interpreter, script, or extra argv
that the server launches.

Controls:

1. The executable path is administrator configuration, never a tool input.
2. Resolve it to a canonical absolute path at startup and before every spawn.
3. Require a regular file under an approved installation root; reject symbolic
   links, Windows reparse points, and changed file identity.
4. Record a stable identifier plus size/hash/version evidence. Re-probe on
   identity change.
5. Build argv from fixed server literals and validated typed values.
6. Call the process API directly with `shell=false`/equivalent. Never concatenate
   a command string and never invoke `cmd.exe`, PowerShell, `/bin/sh`, or a file
   association.
7. Do not forward arbitrary environment variables or working directories.

The only preview argv is the sequence specified in
[mvp-specification.md](mvp-specification.md#fract_render_preview).

### Shell injection and option injection

Threat: names or paths beginning with `-`, containing quotes/metacharacters, or
embedding separators alter the command.

Controls:

- Each argv value is a distinct process-API argument.
- `outputName` and clone destination are basenames matching
  `^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$`; reject reserved Windows device names,
  trailing dots/spaces, alternate-data-stream `:`, and leading `-`.
- Scene/output/log paths are created by the server from validated names and are
  passed as absolute argv elements after all options.
- Clients cannot supply format strings, flags, override expressions, executable
  arguments, or environment entries.

### Path traversal and link escapes

Threat: `..`, absolute paths, junctions, symlinks, reparse points, mount changes,
hard links, or time-of-check/time-of-use races escape configured roots.

Controls for every filesystem operation:

1. Accept only relative logical paths where a path input is needed.
2. Reject absolute, UNC, device-namespace, drive-relative, alternate-stream,
   empty-component, `.` and `..` forms before resolution.
3. Join to the appropriate configured root and canonicalize the nearest existing
   ancestor and final object.
4. Walk components without following links/reparse points, or use platform APIs
   that open relative to a trusted directory handle.
5. Require final canonical containment by path boundary, not string prefix.
6. Open with no-follow/create-new semantics where supported and verify regular
   file type and file identity after opening.
7. Recheck containment and identities immediately before rename, spawn, and
   artifact acceptance.
8. Refuse source/destination hard-link identity and any artifact with more than
   the expected link count where that information is available.

### Template immutability and controlled writes

Threat: a patch overwrites the source template, another scene, or an existing
output.

Controls:

- Template roots are read-only to the server deployment where possible.
- `fract_clone` uses create-new semantics in a fresh request directory.
- The provenance manifest records source identity/hash and clone hash.
- `fract_patch_safe` requires `expectedSha256`; stale writes fail.
- Edits occur in memory and may change only approved value byte spans.
- Write a temporary sibling with restrictive permissions, flush and close it,
  revalidate identities/containment, then atomically replace only the managed
  clone.
- Never call Mandelbulber `--touch` on a managed or source scene.
- Render outputs use a fresh create-new request output directory. Existing output
  names are not reused.

### Scene parsing and malformed files

Threat: malformed sections, huge input, duplicate records, invalid numeric
tokens, unsupported version, scripts, formula code, or parser quirks cause a crash,
coercion, or unintended behavior.

Controls:

- Maximum scene size: 8 MiB; maximum lines and records: 10,000 each; maximum
  individual line: 64 KiB.
- Require the three-line header, file version `<=2.35`, known MVP format, and
  `[fractal_1]..[fractal_9]` bounds.
- Require exact record delimiters for any edited/validated key.
- Reject duplicate patched keys, nonfinite numbers, wrong vector arity, unknown
  bool spellings, and numeric overflow instead of copying Mandelbulber's coercion.
- Reject `[frames]`, `[keyframes]`, any script field, any `formula_code` record,
  unknown changes from the trusted-template baseline, and unsupported sections.
- Limit returned diagnostic/raw-value sizes so malicious text cannot exhaust the
  MCP transport.
- Treat static validation as `static-subset`, never authoritative Mandelbulber
  validation.

### External assets and local-file exposure

Threat: a `.fract` points texture, map, audio, or other filename parameters at
sensitive host files; a render can transform their contents into an output image
or leak paths through diagnostics.

Controls:

- MVP render eligibility requires trusted-template provenance and an approved
  delta containing only `detail_level`, `image_width`, or `image_height`.
- The patch tool cannot modify strings or path-valued records.
- Template admission is an administrator action that inventories every external
  path reference and limits it to approved read-only asset roots.
- Run the renderer under an OS identity/container with no read access to unrelated
  user secrets where possible.
- Do not return absolute file paths from renderer output; normalize diagnostics
  and expose only controlled relative paths.

### Scripts and custom formula code

Threat: parameter JavaScript loops indefinitely or custom OpenCL formula code
consumes/abuses GPU compilation and compute resources.

Controls:

- Reject any `name value;script;` record.
- Reject any `formula_code` record and any template requiring the OpenCL-only
  custom formula.
- Never pass `--gpu`, `--gpuall`, `--override opencl_*`, or arbitrary overrides.
- Force an isolated default application profile with OpenCL disabled.
- Keep the MVP CPU-only even when `mandelbulber_probe` detects OpenCL support.

### Render cost and accidental final renders

Threat: large dimensions, expensive settings, many concurrent requests, GPU,
animation, queue, or netrender consumes unbounded CPU, memory, disk, or network.

Controls:

- Preview format fixed to PNG.
- Default dimensions `320x240`; each dimension `5..512`; maximum 262,144 pixels.
- One render globally at a time in the MVP.
- Fixed 120-second wall-clock timeout; clients cannot raise it.
- Maximum primary PNG and total request-output size set by deployment policy; a
  recommended MVP ceiling is 32 MiB.
- CPU-only process with OS-level CPU/memory limits where supported. Do not rely on
  CLI override of `limit_CPU_cores`: `InitSystem()` sets
  `systemData.numberOfThreads` directly (`system.cpp:207-212`), and the direct
  headless still path does not synchronize it after CLI override.
- Reject `--flight`, `--keyframe`, `--queue`, multiple positional scenes,
  directories, `.fractlist`, netrender, benchmark, test, voxel, and all GPU modes.
- No “quality”, “final”, timeout, or unrestricted dimension input is exposed.

### Timeout, cancellation, and orphan prevention

Threat: the renderer hangs, spawns children, survives client cancellation, or
becomes an orphan after server shutdown.

Controls:

- Start every render in a Windows Job Object or POSIX process group owned by the
  request.
- Attach the child before allowing it to continue when the platform permits.
- On timeout, cancellation, or server shutdown: request termination, wait a short
  fixed grace period, then kill the entire job/process group and wait/reap it.
- Mark `timedOut` or `cancelled` independently of child exit code.
- Keep an in-memory active-process registry and close/kill all entries during
  orderly shutdown.
- Clean request directories only after every process and file handle is closed;
  use a separate janitor for crash leftovers.

### Per-user state and configuration isolation

Threat: probing or rendering reads/writes the operator's Mandelbulber settings,
queue, logs, cached OpenCL state, or image-channel preferences.

Controls:

- Give every operation or server instance a private home/profile inside the
  managed runtime root; set `HOME` and Windows `USERPROFILE` before process start.
- Use a fresh profile for acceptance tests. Do not copy the operator's
  `mandelbulber` or `.mandelbulber` directory.
- Set the working directory deliberately. On Windows, `InitSystem()` treats the
  current directory as `sharedDir` (`system.cpp:80-84`), so use the verified
  installation directory required by that distribution.
- Capture and inventory every file created under the isolated profile.
- Supply `--logfilepath` inside the request root, while recognizing that
  `InitSystem()` may touch its default profile log first
  (`system.cpp:190-205`).

### Output and status verification

Threat: Mandelbulber claims success without creating the correct file, creates
extra files, or writes through an output link.

Controls:

- Treat exit code, stdout, stderr, and log as diagnostics only. This is required
  because `cHeadless::RenderStillImage()` ignores render/save booleans and prints
  success unconditionally (`headless.cpp:92-119`).
- Enumerate files created in both request output and isolated profile.
- Require the expected new regular PNG within the output root, no link/reparse
  escape, nonzero size, stable closed-file SHA-256, valid PNG signature, `IHDR`,
  and exact requested dimensions.
- Reject unexpected render artifacts. Extra channel/stereo files can be enabled by
  application settings (`files.cpp:254-328`), which is why profile isolation is
  mandatory.
- Cap stdout/stderr/log capture at 64 KiB each and mark truncation.
- Never parse localized “Image saved” text as a success protocol.

## Tool-specific authorization matrix

| Tool | Reads | Writes | Executes | Required authority |
|---|---|---|---|---|
| `mandelbulber_probe` | configured executable metadata | isolated profile/log only | fixed `--version`/diagnostic probe | administrator-configured executable |
| `fract_inspect` | approved template or managed scene root | none | none | relative path in allowed read root |
| `fract_clone` | trusted template root | new managed scene | none | admitted template and sanitized destination |
| `fract_patch_safe` | managed scene/provenance | atomic replacement of same managed scene | none | matching hash and allowlisted edit |
| `fract_validate` | managed scene/provenance/template baseline | none | none | matching hash and trusted provenance |
| `fract_render_preview` | validated managed scene and approved assets | fresh request output/profile/log | fixed headless still argv | successful probe and validation |

## Audit record

Record, without secrets or full host paths:

- operation ID and timestamp;
- tool and normalized input policy values;
- configured executable identifier and observed version;
- template identifier/source hash, scene before/after hash, and approved edits;
- process start/finish/timeout/cancellation, exit code, and stream truncation flags;
- requested resolution and effective fixed policy;
- artifact relative path, type, dimensions, size, and SHA-256;
- security check failures and cleanup result.

Audit data must itself have retention and size limits. Raw scene content, scripts,
custom formula text, environment variables, and unrelated renderer paths are not
stored.

## Residual risks

- A trusted template can still be computationally expensive at low resolution;
  timeout and OS resource limits remain necessary.
- The executable version string does not prove an unpatched binary or exact Git
  commit. Administrator pinning should include a known binary hash per deployment.
- Mandelbulber's current headless global-application initialization is anomalous;
  a binary may crash in modes that call `processEvents()`.
- Native image/texture/OpenCL/Qt code remains a process-level attack surface for
  malicious inputs. The MVP's trusted-template and process-isolation boundary is
  intentional.
- Static-subset validation cannot replace an upstream strict decoder/status API.

