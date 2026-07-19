# Mandelbulber MCP implementation plan

## Plan status and fixed baseline

This is the build plan for a standalone, local MCP server. It does not authorize
or begin implementation. The plan is grounded in the source investigation in
this directory and targets only:

- Mandelbulber application version `2.35-dev`;
- investigated source commit
  `2a0026ea53c54bfaa5325329802d1ca90d61f24c`;
- CPU-only, still-image, PNG preview rendering;
- trusted templates and server-managed clones;
- the six tools defined in [mvp-specification.md](mvp-specification.md).

The source investigation remains authoritative for Mandelbulber behavior:

- [source-map.md](source-map.md) maps implementation symbols;
- [cli-reference.md](cli-reference.md) defines the permitted invocation;
- [fract-format.md](fract-format.md) defines the format boundary;
- [parameter-system.md](parameter-system.md) defines known parameter metadata;
- [security-model.md](security-model.md) defines mandatory controls;
- [unresolved-tests.md](unresolved-tests.md) defines the real-binary gates.

The project must fail closed when the executable version is not exactly
`2.35-dev`. An administrator may additionally pin the executable SHA-256. A
version string cannot prove the exact source commit, so the server must report
the commit as its compatibility baseline, not as an observed binary fact.

## Architecture decisions

### Runtime and protocol

- Use Node.js 24 LTS and TypeScript as native ESM.
- Use the production-stable MCP TypeScript SDK v1 line, not the pre-stable v2
  line. Pin `@modelcontextprotocol/sdk` to `1.29.0` and `zod` to `4.4.3` when the
  lockfile is created.
- Pin the compiler to `typescript@7.0.2` and use the Node 24 declaration line,
  with the resolved exact `@types/node` version committed in `package-lock.json`.
- Use MCP over stdio only for version `0.1.x`. Do not expose HTTP, SSE, sockets,
  or a network listener.
- Reserve process stdout exclusively for MCP JSON-RPC. Send server diagnostics
  to stderr and bounded audit records to a file under the work root.
- Use the SDK's `McpServer`, `registerTool`, `inputSchema`, `outputSchema`, and
  `StdioServerTransport`. Successful and failed tools both return the documented
  structured envelope; tool failures also set the MCP result's `isError` flag.
- Use Node's built-in `node:test` and `assert`; do not add a test framework,
  logger, CLI framework, PNG library, database, or filesystem abstraction
  dependency for the MVP.

These choices minimize moving parts. The MCP TypeScript SDK repository states
that v1.x remains the production recommendation while v2 is pre-stable:
<https://github.com/modelcontextprotocol/typescript-sdk>. Its v1 server guide
documents stdio, structured tool output, and the requirement that stdout contain
only protocol traffic: <https://ts.sdk.modelcontextprotocol.io/server>. Current
package references are <https://www.npmjs.com/package/@modelcontextprotocol/sdk>,
<https://www.npmjs.com/package/zod>, and
<https://www.npmjs.com/package/typescript>. Node's release status is published at
<https://nodejs.org/en/about/previous-releases>.

### Deployment boundary

The operator, not the MCP client, configures four absolute paths:

| Environment variable | Required | Meaning |
|---|---:|---|
| `MANDELBULBER_EXECUTABLE` | for probe/render | Canonical `mandelbulber2` executable |
| `MANDELBULBER_EXECUTABLE_ROOT` | for probe/render | Approved installation root containing the executable |
| `MANDELBULBER_TEMPLATE_ROOT` | yes | Read-only trusted `.fract` template root |
| `MANDELBULBER_WORK_ROOT` | yes | Private writable root for clones, profiles, logs, and outputs |
| `MANDELBULBER_EXECUTABLE_SHA256` | recommended | Lowercase expected binary hash |

The server starts when the executable is missing so that
`mandelbulber_probe` can return a structured unavailable result. It does not
start when the template or work root is missing, invalid, overlapping, linked,
or not access-controlled as required. Rendering is disabled until the
executable passes the pinned-version probe.

Only logical relative paths cross the MCP boundary:

- trusted templates: `templates/<relative-path>.fract`;
- managed scenes: `workspaces/<workspace-id>/<basename>.fract`;
- artifacts and logs: paths relative to the same workspace.

Backslashes are normalized to `/` before validation. Absolute, drive-relative,
UNC, device-namespace, alternate-data-stream, empty, `.`, and `..` components
are rejected. Logical paths never disclose the configured host roots.

### Data flow

```text
configured executable ----> probe/version gate --------------------+
                                                                  |
trusted template -> inspect -> byte-identical clone -> safe patch  |
                                      |              |             |
                                      +---- manifest + hash -------+
                                                     |
                                              static validation
                                                     |
                                           fixed argv render
                                                     |
                                      independent PNG verification
                                                     |
                                           structured MCP result
```

Mandelbulber stdout, stderr, log messages, and exit code are diagnostics. Only a
new regular PNG with a valid signature, valid `IHDR`, requested dimensions,
stable size, stable identity, and stable SHA-256 can establish render success.

## Intended repository layout

Create this layout incrementally. Do not create future-stage files before their
stage begins.

```text
mandelbulber2-mcp/
├── package.json
├── package-lock.json
├── tsconfig.json
├── README.md
├── docs/
│   ├── ... existing investigation documents ...
│   └── implementation-plan.md
├── src/
│   ├── index.ts
│   ├── config.ts
│   ├── contracts.ts
│   ├── diagnostics.ts
│   ├── audit.ts
│   ├── fs-policy.ts
│   ├── manifest.ts
│   ├── fract-lex.ts
│   ├── fract-policy.ts
│   ├── png.ts
│   ├── process-runner.ts
│   ├── mandelbulber.ts
│   └── tools.ts
└── test/
    ├── fixtures/
    │   ├── accepted/
    │   ├── rejected/
    │   └── fake-mandelbulber/
    ├── contracts.test.ts
    ├── fs-policy.test.ts
    ├── fract-lex.test.ts
    ├── fract-patch.test.ts
    ├── fract-validate.test.ts
    ├── png.test.ts
    ├── process-runner.test.ts
    ├── tools.test.ts
    └── real-mandelbulber.test.ts
```

Modules are split by security responsibility, not by speculative domain
abstraction. `tools.ts` adapts MCP inputs to ordinary functions. Core behavior
must be testable without an MCP transport.

## Common contracts

### Result envelope

Every tool returns the envelope from
[mvp-specification.md](mvp-specification.md#shared-data-model). Implement it as a
discriminated union with:

- `ok`, `operationId`, `mandelbulberVersion`, and bounded `diagnostics` always
  present;
- `scene`, `process`, and `artifacts` only when applicable;
- tool-specific payload under a stable property named for that tool;
- no absolute paths, full environment, stack traces, or unbounded renderer text.

Generate `operationId` with `crypto.randomUUID()`. Use UTC ISO-8601 timestamps in
audit records but not as identifiers. Treat diagnostic codes as API surface.

Initial diagnostic namespaces are:

| Namespace | Examples |
|---|---|
| `CONFIG_*` | missing root, overlapping roots, invalid hash |
| `PATH_*` | traversal, link/reparse point, wrong root, wrong type |
| `SCENE_*` | invalid header, malformed record, duplicate, oversize |
| `PATCH_*` | stale hash, missing key, unsupported key, unsafe value |
| `VALIDATION_*` | script, custom code, unapproved delta, unsafe reference |
| `EXECUTABLE_*` | missing, identity changed, version mismatch |
| `PROCESS_*` | spawn failed, timeout, nonzero exit, output truncated |
| `ARTIFACT_*` | missing, unexpected, invalid PNG, wrong dimensions |
| `POLICY_*` | busy, quota exceeded, unsupported capability |
| `INTERNAL_*` | invariant violation with a correlation ID only |

Do not parse renderer prose into diagnostic codes. Codes are produced from
server-observed conditions.

### Persistent workspace manifest

`fract_clone` creates one private workspace. Subsequent tools use its logical
scene path. The server stores a versioned `manifest.json` containing:

```json
{
  "manifestVersion": 1,
  "workspaceId": "uuid",
  "createdAt": "UTC timestamp",
  "template": {
    "logicalPath": "templates/toolbar/mandelbulb_power_2.fract",
    "sha256": "hex",
    "sizeBytes": 123,
    "fileIdentity": "platform-derived opaque value"
  },
  "scene": {
    "logicalPath": "workspaces/uuid/preview.fract",
    "initialSha256": "hex",
    "currentSha256": "hex",
    "sizeBytes": 123,
    "revision": 1
  },
  "edits": [
    {
      "revision": 1,
      "section": "main_parameters",
      "name": "detail_level",
      "before": "2",
      "after": "1"
    }
  ]
}
```

Write manifests via temporary sibling, flush, close, verify, and atomic rename.
Never trust a manifest until its schema, containment, file ownership, and scene
hash have been revalidated. Provenance is persistent so a server restart does
not silently turn a managed scene into an unmanaged file.

### Resource policy

The following values are constants in one policy object and are returned by
`mandelbulber_probe`:

- scene maximum: 8 MiB, 10,000 lines, 10,000 records, 64 KiB per line;
- preview default: `320x240`;
- each dimension: `5..512`;
- maximum pixels: 262,144;
- format: PNG only;
- render concurrency: one;
- render timeout: 120 seconds, not client-configurable;
- probe timeout: 10 seconds;
- stdout, stderr, and log capture: 64 KiB each;
- maximum accepted PNG size: 64 MiB;
- maximum retained work-root size: 1 GiB.

The MVP does not recursively delete old workspaces. It refuses new clone/render
operations after the quota is exceeded and documents an offline operator cleanup
procedure. This avoids placing recursive deletion code in the first security
boundary.

## Stage map and gates

| Stage | Outcome | Depends on | Gate to continue |
|---:|---|---|---|
| 0 | Runtime facts verified | installed executable | T01 and T02 pass |
| 1 | Reproducible TypeScript skeleton | Node 24/npm | clean install, build, smoke test |
| 2 | Contracts and configuration | Stage 1 | schema and redaction tests pass |
| 3 | Filesystem/provenance boundary | Stage 2 | adversarial path tests pass |
| 4 | Read-only `.fract` inspection | Stage 3 | fixture parser limits pass |
| 5 | Clone and safe patch | Stage 4 | byte-diff invariants pass |
| 6 | Static-subset validation | Stage 5 | mutation corpus is fail-closed |
| 7 | Process and artifact boundary | Stages 2–3, T01/T02 | fake and real runner tests pass |
| 8 | Six MCP tools over stdio | Stages 4–7 | protocol end-to-end passes |
| 9 | Security and failure hardening | Stage 8 | adversarial suite passes |
| 10 | Packaging and operator docs | Stage 9 | clean-machine install succeeds |
| 11 | `0.1.0` release gate | Stage 10 | full acceptance checklist passes |
| 12+ | Deliberate post-MVP expansion | released MVP | separate approval per capability |

Stages may be developed in separate commits, but no stage is complete until its
tests and exit criteria pass. Do not add `Co-Authored-By` or AI attribution to
commits.

## Stage 0 — close runtime prerequisites

### Goal

Prove that the deployable Mandelbulber binary behaves like the inspected source
before process behavior is encoded in the server.

### Work

1. Install or provide Node.js 24 LTS and npm. Record `node --version` and
   `npm --version`. Do not install Node packages globally.
2. Provide the exact absolute path to the intended Mandelbulber executable.
3. Run T01, T02, and T03 from [unresolved-tests.md](unresolved-tests.md):
   version/help/list, one `64x48` still, and channel/log inspection.
4. Record the executable SHA-256, canonical path, file size, product version if
   available, and whether OpenCL evidence appears. OpenCL remains disabled.
5. Run T05 and T09 to document missing-scene and false-save behavior against the
   actual binary. These tests do not relax server policy.
6. Confirm the harness can kill a timed-out process tree without an orphan.
7. Store test evidence outside the upstream repository or in a later approved
   MCP test-evidence directory; never alter the source checkout.

### Exit criteria

- `--version` reports exactly `2.35-dev` and exits within 10 seconds.
- the exact invocation in the MVP specification produces a verified `64x48`
  PNG within 120 seconds;
- no writes escape the disposable profile/output sandbox;
- a timed-out process and descendants are gone;
- deviations from source expectations are documented as explicit server rules.

If either the version or the still render gate fails, stop. Do not compensate by
guessing new CLI options or relaxing the version pin.

## Stage 1 — create the reproducible project skeleton

### Goal

Establish a minimal, deterministic TypeScript package with no Mandelbulber logic.

### Work

1. Create `package.json` as a private ESM package at version `0.0.0`.
2. Add only:
   - runtime: `@modelcontextprotocol/sdk@1.29.0`, `zod@4.4.3`;
   - development: `typescript@7.0.2`, the Node 24 `@types/node` line.
3. Generate and commit `package-lock.json`; future installs use `npm ci`.
4. Configure `tsconfig.json` for strict Node ESM, `noUncheckedIndexedAccess`,
   `exactOptionalPropertyTypes`, source maps, declarations off, and output to
   `dist/`.
5. Add scripts:
   - `build`: compile with the pinned compiler;
   - `test`: build, then run compiled tests with `node --test`;
   - `start`: run `dist/index.js`;
   - `check`: clean build followed by all non-real tests.
6. Add a minimal stdio server exposing no tools and a test that starts it,
   performs MCP initialization through an SDK client, and shuts it down.
7. Add `.gitignore` for `node_modules/`, `dist/`, coverage, local config, and
   managed render workspaces. Do not ignore `package-lock.json` or fixtures.

### Exit criteria

- a clean `npm ci` followed by `npm run check` passes;
- `npm start` writes no non-protocol text to stdout;
- dependency audit results are reviewed and recorded; high-severity production
  findings block the stage;
- no Mandelbulber process is launched.

## Stage 2 — implement configuration, contracts, and diagnostics

### Goal

Make policy explicit and validate all boundary data before filesystem or process
work begins.

### Work

1. Implement immutable startup configuration from the five environment
   variables above. Client requests cannot override it.
2. Canonicalize roots once, reject template/work overlap, and require the work
   root to be private to the service account.
3. Define Zod input/output schemas for the six tools exactly as specified in
   [mvp-specification.md](mvp-specification.md#tool-contracts).
4. Resolve the `scenePath` ambiguity using the logical prefixes defined in this
   plan. The property name remains `scenePath`; no absolute path input is added.
5. Implement result-envelope helpers, typed diagnostic codes, capture
   truncation, and safe error mapping.
6. Implement redaction: internal exceptions and host paths are logged under the
   operation ID but are not returned to clients.
7. Implement the shared policy constants and expose a read-only capabilities
   snapshot for probe results.
8. Implement append-only JSON Lines audit output under the work root. Each
   record is bounded, excludes scene contents/environment values, and flushes at
   terminal events.

### Tests

- missing and malformed configuration;
- root equality, parent/child overlap, relative paths, invalid hash;
- every tool input schema at boundary values;
- unknown input properties rejected;
- diagnostic and stream length limits;
- no absolute path or environment secret in serialized results;
- stdout remains protocol-only when errors occur.

### Exit criteria

All contracts serialize deterministically, all invalid inputs become stable
client-safe diagnostics, and no module can accept an executable path, raw argv,
environment map, timeout, or output format from a tool input.

## Stage 3 — implement the filesystem and provenance boundary

### Goal

Provide the only approved route from logical paths to host filesystem objects.

### Work

1. Implement one `fs-policy.ts` resolver for template, workspace, output, log,
   profile, and executable roles. Callers never join client strings themselves.
2. Lexically reject unsafe Windows and POSIX forms before touching disk.
3. Walk each existing component with `lstat`; reject symbolic links, junctions,
   and other detectable reparse-link forms. Use `realpath` for final containment.
4. Require final objects to have the expected type. For writable files, require
   a link count of one where the platform reports it.
5. Represent file identity using platform-observable device/inode, size, and
   timestamps, plus SHA-256 for security decisions. Never use timestamps alone.
6. Recheck containment and identity after open and immediately before rename,
   spawn, or artifact acceptance.
7. Create private workspace directories with unpredictable UUID names and
   restrictive permissions. Refuse a pre-existing UUID directory.
8. Implement create-new writes and atomic sibling replacement. Flush file data,
   close the handle, revalidate, then rename. Never overwrite a template.
9. Implement manifest schema/read/write and hash revision checks.
10. Implement quota measurement without following links. On any suspicious
    entry, fail closed rather than skipping it.

### Platform decision

Cross-platform Node does not provide an identical `openat`/`O_NOFOLLOW`
guarantee on every Windows filesystem. The MVP therefore combines lexical
validation, component `lstat`, canonical containment, private administrator-
configured roots, file identity rechecks, create-new semantics, and hashes.
Document this residual TOCTOU risk. Do not claim a stronger guarantee than the
platform provides. A later Windows service hardening stage may add native
directory-handle or Job Object support after a separate review.

### Tests

- `..`, `.`, empty components, mixed separators, drive, UNC, device, ADS, and
  reserved Windows names;
- case-insensitive root-boundary checks on Windows;
- symlink and junction components where the test account permits creation;
- hard-link source/destination identity;
- source file swapped between checks;
- destination collision and atomic-write interruption;
- altered/corrupt manifest and stale scene hash;
- quota calculation with nested and suspicious entries.

### Exit criteria

No test can read or write outside its temporary roots, templates remain
unchanged, stale identities fail, and all writes either leave the old valid file
or the complete new valid file.

## Stage 4 — implement read-only `.fract` inspection

### Goal

Lexically inspect supported files without reproducing Mandelbulber's permissive
semantic decoder.

### Work

1. Read at most 8 MiB through the filesystem policy, hash before/after, and fail
   on identity or content changes.
2. Require valid UTF-8, optionally preceded by one UTF-8 BOM. Reject NUL bytes,
   invalid UTF-8, mixed newline styles, more than 10,000 lines/records, or lines
   over 64 KiB. Preserve original bytes and newline style.
3. Parse the three-line Mandelbulber header and report identifier, numeric file
   version, and format. Do not accept a version greater than `2.35` for MVP use.
4. Parse section headers and `name value;` or `name value;script;` records while
   retaining byte offsets, line numbers, raw values, and script presence.
5. Recognize `[frames]`, `[keyframes]`, `[description]`, and
   `[fractal_1]` through `[fractal_9]`. Inspection may report them; validation
   and rendering reject animation/script/custom-code content.
6. Report duplicate `(section,name)` keys and malformed lines. Never silently
   coerce numbers, booleans, vectors, enums, or unknown parameters.
7. Bound returned raw values. For scripts and `formula_code`, return presence,
   line, and byte length only; do not echo payload text.
8. Implement `fract_inspect` as a read-only adapter over this lexer.

### Fixture corpus

Include copies or minimal handcrafted fixtures for:

- the pinned toolbar acceptance template;
- LF, CRLF, and optional-BOM files;
- duplicate keys and sections;
- one through four malformed/unknown records;
- script-bearing records and custom formula code;
- animation tables;
- overlong lines, oversize files, invalid UTF-8, and NUL bytes;
- all nine valid fractal sections and invalid `fractal_0`/`fractal_10`.

Fixtures derived from upstream files must retain their upstream license notice
or be referenced/copied in the test setup according to the upstream license.

### Exit criteria

Inspection never writes or launches a process; byte offsets round-trip against
the original buffer; duplicate and suspicious records are deterministic; and
the tool says `validationStrength: "lexical"`, never `valid`.

## Stage 5 — implement clone and allowlisted patching

### Goal

Create controlled provenance and change only reviewed value spans.

### `fract_clone`

1. Accept a template path relative to the single configured template root and a
   destination basename matching `^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$`.
2. Reject a leading `-`, reserved Windows device names, trailing dots/spaces,
   colons, separators, non-`.fract` source, and any existing destination.
3. Inspect the template first; cloning a lexically rejected file fails.
4. Create a fresh workspace, copy bytes using create-new semantics, flush, close,
   and compare size and SHA-256.
5. Confirm template and clone do not share file identity.
6. Write manifest version 1 and return source/destination hashes plus
   `bytesIdentical: true`.

### `fract_patch_safe`

1. Require a managed scene, valid manifest, and exact `expectedSha256`.
2. Initially allow only unique, existing, unscripted records in
   `[main_parameters]`:
   - `detail_level`: finite decimal `0.01..2.0`;
   - `image_width`: integer `5..512`;
   - `image_height`: integer `5..512`.
3. Render numeric tokens in an invariant ASCII format. Reject exponential output
   unless a fixture proves the chosen spelling accepted by the pinned binary.
4. `image_width` and `image_height` must be supplied together, both must already
   exist, and their product must not exceed 262,144. The render tool's dedicated
   `--res` remains the normal preview-size control.
5. Apply all replacements to an in-memory byte buffer using recorded value byte
   spans. Make replacements from highest offset to lowest.
6. Re-lex the result and prove that every byte outside approved value spans is
   unchanged. No record insertion, deletion, reordering, newline conversion, or
   comment normalization is allowed.
7. Atomically replace only the managed clone and update the manifest revision.
8. Record before/after tokens and hashes, but never store whole scene contents in
   audit logs.

### Tests

- acceptance mutation `detail_level 2;` to `detail_level 1;`;
- lower/upper bounds, `NaN`, infinity, negative zero, integer fractions;
- missing, duplicate, malformed, or scripted target;
- wrong section and unsupported key;
- dimensions supplied singly, product overflow, or key absent;
- stale hash, corrupt manifest, source template passed as managed scene;
- same-length and different-length token replacement;
- exactly approved byte spans differ and template hash never changes;
- failed atomic write leaves the prior scene and manifest consistent.

### Exit criteria

The acceptance edit is byte-preserving outside the single value token, every
rejected case leaves scene and manifest unchanged, and source-template overwrite
is structurally impossible through either tool.

## Stage 6 — implement static-subset validation

### Goal

Decide whether a managed clone is eligible for the narrow preview path without
claiming complete Mandelbulber validation.

### Work

1. Require valid managed provenance, matching expected hash, and current file
   identity.
2. Re-run the strict lexer and header/version limits.
3. Reconstruct the expected current bytes from the recorded trusted template
   and the manifest's allowlisted edit history. Require an exact hash match.
   This is the approved-delta proof.
4. Reject scripts, `formula_code`, `[frames]`, `[keyframes]`, invalid fractal
   section numbers, duplicate patched keys, malformed lines, and resource-limit
   violations.
5. Do not attempt to identify every path-like Mandelbulber parameter. Instead,
   admission is based on the administrator-trusted template hash plus exact
   approved delta. A changed external asset reference therefore cannot enter via
   an MCP patch.
6. Require the template hash currently on disk to equal the manifest's admitted
   template hash. If an administrator updates a template, old workspaces remain
   auditable but are no longer render-eligible until deliberately re-admitted.
7. Report every named check and
   `validationStrength: "static-subset"`.
8. Include the explicit limitation: Mandelbulber `2.35-dev` exposes no
   authoritative validation-only CLI operation. Never call `--touch`.

### Tests

- every validation check independently succeeds and fails;
- mutation corpus alters one unapproved byte, header, section, script, custom
  code, animation table, or template hash;
- scene changed after validation but before the caller can use its result;
- unknown unchanged template parameters remain admitted only because the exact
  administrator-approved template hash is intact;
- structured output never upgrades `static-subset` to semantic validity.

### Exit criteria

Only a byte-identical trusted clone plus recorded allowlisted edits can pass.
Any out-of-band scene modification, even syntactically valid, fails.

## Stage 7 — implement executable probing, process control, and PNG verification

### Goal

Contain Mandelbulber as an untrusted child process and judge success from
observable artifacts.

### Process runner

1. Use `child_process.spawn()` with an absolute executable, an argv array,
   `shell: false`, `windowsHide: true`, ignored stdin, and piped stdout/stderr.
2. Set the working directory to the executable installation directory to match
   the inspected Windows shared-data lookup behavior.
3. Build an allowlisted environment:
   - fresh operation-local `HOME` and `USERPROFILE`;
   - consistent `HOMEDRIVE`/`HOMEPATH` on Windows;
   - operation-local `TMP`/`TEMP`;
   - required OS loader variables only;
   - minimal `PATH` containing the install directory and system directory.
   Do not forward proxy, shell, language-runtime, or user configuration variables.
4. Capture only the first 64 KiB of stdout and stderr while continuing to drain
   both pipes to avoid deadlock. Record truncation.
5. Enforce an internal 10-second probe timeout and 120-second render timeout.
6. On POSIX, start a process group and terminate the group, escalating only after
   a short grace period. On Windows, first terminate the child, then invoke the
   absolute system `taskkill.exe` with literal argv `/PID`, the verified numeric
   child PID, `/T`, `/F`, and `shell:false`. Await termination and verify the PID
   is no longer active. A native Job Object is a post-MVP hardening option.
7. Trigger the same tree cleanup on timeout, client cancellation, transport
   shutdown, uncaught server termination, and explicit process-runner failure.
8. Use one fair in-process semaphore for rendering. A second request returns
   `POLICY_BUSY`; it does not queue indefinitely.

### `mandelbulber_probe`

1. Resolve and identify the configured executable under the approved root.
2. If configured, require the optional administrator SHA-256 pin.
3. Run only `--version`; parse the version from bounded combined evidence without
   assuming a specific output channel. The Stage 0 fixture locks the exact regex.
4. Require exact `2.35-dev`, zero exit, and no timeout. Cache the result only for
   the observed file identity/hash. Re-probe on any change.
5. Return availability, version match, baseline commit, hash evidence, CPU-only
   capabilities, and OpenCL as diagnostic evidence only.

### PNG verifier

1. Enumerate the fresh output root before and after rendering.
2. Accept exactly the expected PNG and controlled log. Profile-created files are
   audited separately; no profile file is an output artifact.
3. Require a regular, non-link, newly created file no larger than 64 MiB.
4. Read the eight-byte PNG signature and the first `IHDR` fields directly.
5. Require `IHDR` length 13, positive dimensions, requested width/height, and
   sane PNG fields. The MVP does not decode image pixels.
6. Hash only after size and identity remain stable across close/reopen.
7. Treat nonzero exit, timeout, rejected diagnostics, unexpected files, missing
   log, invalid PNG, or dimension mismatch as failure. Artifact failure overrides
   exit zero and success-looking stdout.

### Render invocation

Construct exactly these argv elements:

```text
--nogui
--no-cli-color
--format
png
--res
<WIDTH>x<HEIGHT>
--output
<managed absolute output.png>
--logfilepath
<managed absolute render.log>
<managed absolute scene.fract>
```

No other Mandelbulber flag is reachable from an MCP request.

### Tests

- a fake executable for version match/mismatch, stdout/stderr flood, delayed
  output, nonzero exit, timeout, spawned descendant, and signal handling;
- fake render outcomes: no file, empty file, wrong signature, truncated `IHDR`,
  wrong dimensions, oversized file, late mutation, symlink, unexpected file,
  success-looking stdout with failure, and valid PNG with nonzero exit;
- render semaphore and cancellation;
- exact argv snapshot with spaces and metacharacters in configured host paths;
- environment allowlist snapshot and profile/output containment;
- the real T01/T02 acceptance path from Stage 0.

### Exit criteria

No child survives timeout or shutdown, no shell is invoked, the argv is exact,
and only a correctly verified PNG from a successful bounded process produces
`ok: true`.

## Stage 8 — register the six MCP tools

### Goal

Expose the tested core through one stdio MCP server without adding authority.

### Tool registration order

1. `mandelbulber_probe`
2. `fract_inspect`
3. `fract_clone`
4. `fract_patch_safe`
5. `fract_validate`
6. `fract_render_preview`

Each tool's purpose, input, output, failure modes, and restrictions are already
normative in [mvp-specification.md](mvp-specification.md#tool-contracts).

### Adapter rules

- Validate inputs with Zod before calling core code.
- Ignore no unknown fields; reject them.
- Create one operation ID and audit start/terminal records per tool call.
- Pass an abort signal through to process execution and cleanup.
- Return `structuredContent` matching `outputSchema` plus a concise JSON text
  content block for clients that do not consume structured output.
- Set `isError: true` when `ok` is false. Do not throw for expected validation,
  policy, process, or artifact failures.
- Catch unexpected errors at the adapter boundary, log internal details to
  stderr/audit, and return only `INTERNAL_FAILURE` plus operation ID.
- Publish server instructions describing the required workflow:
  probe → inspect → clone → patch → validate → render.
- Do not expose resources, prompts, roots, sampling, elicitation, or completion
  handlers in `0.1.x`.

### Protocol tests

- initialize and negotiate over stdio with an SDK client;
- list exactly six tools and compare schemas to snapshots;
- execute the full workflow using fixtures and fake renderer;
- malformed JSON-RPC and invalid tool inputs do not crash the server;
- multiple requests preserve operation IDs and render concurrency policy;
- server and child diagnostics never corrupt stdout framing;
- client disconnect during render terminates the process tree.

### Exit criteria

An MCP client can discover and execute only the six intended tools, every
response validates against its output schema, and the transport adds no new path,
process, or filesystem authority.

## Stage 9 — security and failure hardening

### Goal

Attack the completed MVP boundary before treating the happy path as releaseable.

### Work

1. Convert every threat in [security-model.md](security-model.md) into at least
   one automated test or a documented platform-specific manual test.
2. Fuzz the `.fract` lexer and logical-path parser with bounded random inputs
   using a deterministic seed and Node's built-in test runner. Do not add a
   fuzzing dependency initially.
3. Run race tests that swap files, manifests, outputs, and executable identity
   between validation checkpoints.
4. Test disk-full/write-denied behavior, readonly templates, quota exhaustion,
   renderer crash, server termination, and audit-write failure.
5. Confirm output, profile, temp, and log trees contain no unexpected artifacts
   after the real render.
6. Run T04 through T10 from [unresolved-tests.md](unresolved-tests.md) against
   disposable inputs and translate observed deviations into regression tests.
7. Run T11 through T14 only as research evidence; animations, queues, and
   positional GUI behavior remain inaccessible to MCP tools.
8. Review all dependency licenses and production vulnerabilities. Generate no
   network calls at server runtime.

### Security acceptance matrix

| Threat | Required proof |
|---|---|
| Arbitrary command/shell injection | executable and argv cannot come from input; shell never starts |
| Path traversal/link escape | adversarial path and link corpus cannot leave roots |
| Template overwrite | before/after source identity and hash unchanged |
| Scene tampering | expected hash and approved-delta reconstruction fail |
| Expensive render | hard dimensions, pixels, concurrency, timeout, CPU-only flags |
| Orphan process | timeout/disconnect/shutdown tree tests leave no child |
| False Mandelbulber success | missing/invalid artifact fails despite exit zero |
| Log/resource exhaustion | bounded capture and work-root quota enforced |
| Unsupported scene feature | scripts, custom code, animation, queue, assets rejected |

### Exit criteria

Every mandatory control is either automated and passing or explicitly marked as
a platform deployment prerequisite. No high-severity unresolved path, command,
process-tree, or artifact-verification issue may be deferred to release.

## Stage 10 — package and document operation

### Goal

Make the server reproducible for a developer or local operator without source
knowledge.

### Work

1. Set package version `0.1.0`, keep `private: true` until a distribution review,
   and add a local `bin` entry named `mandelbulber2-mcp`.
2. Write `README.md` covering prerequisites, configuration, stdio client setup,
   six-tool workflow, security boundary, limitations, and troubleshooting.
3. Include example client configuration with environment placeholders, never
   machine-specific absolute paths or hashes.
4. Document how to create a private work root and read-only template root on
   Windows and POSIX.
5. Document offline cleanup: stop the server, verify the canonical work root,
   archive audit evidence if needed, then remove only whole server-created
   workspace directories. The MCP itself performs no cleanup tool.
6. Document version/hash rotation. A new executable identity invalidates the
   cached probe and requires Stage 0 runtime gates again.
7. Add CI for Node 24 on Windows and Linux using only fake-renderer tests. Keep
   real Mandelbulber tests opt-in because the binary is external.
8. Produce an SBOM or dependency inventory from the lockfile if the deployment
   environment requires it; do not add a runtime dependency for this.

### Exit criteria

A clean machine with Node 24 can run `npm ci`, `npm run check`, configure the
four roots/path values, connect over stdio, and execute the fake-renderer workflow
without undocumented steps. A real-render setup additionally passes Stage 0.

## Stage 11 — release `0.1.0`

### Required acceptance run

1. Confirm the upstream `mandelbulber2/` worktree is unchanged.
2. Run `npm ci` and `npm run check` from a clean MCP checkout.
3. Run the real-binary T01/T02 gates in an isolated profile.
4. Start the MCP server through the same stdio configuration the client will use.
5. Execute:
   - `mandelbulber_probe({})`;
   - inspect the checked-in `mandelbulb_power_2.fract` template;
   - clone it to a new workspace;
   - patch existing `[main_parameters].detail_level` from `2` to `1`;
   - validate the patched hash;
   - render `64x48` PNG;
   - verify PNG signature, `IHDR`, dimensions, size, hash, and path.
6. Confirm the template hash is unchanged and only the intended value token
   differs in the clone.
7. Force one timeout and prove the process tree is gone.
8. Force one false-success render and prove the MCP returns `ok: false`.
9. Inspect audit output for redaction and bounded fields.
10. Record the executable version, binary hash, Node version, lockfile hash,
    operating system, and test result in release evidence.

### Release blockers

- any executable version other than `2.35-dev`;
- T01/T02 failure or an unverified PNG;
- a process-tree cleanup failure;
- any path/link escape or template mutation;
- any way to add arbitrary argv, shell, script, custom formula, external asset,
  animation, queue, netrender, GPU, format, timeout, or output root;
- a tool response that claims authoritative Mandelbulber validation;
- stdout contamination;
- high-severity production dependency vulnerability without an accepted,
  documented mitigation.

## Post-MVP stages

Post-MVP capabilities require separate design review. They are not incremental
flags that may be enabled opportunistically.

### Stage 12 — compatibility fixture matrix

1. Freeze golden templates, inspect results, approved patches, CLI transcripts,
   and output artifacts for `2.35-dev`.
2. For each future Mandelbulber release, rerun source tracing and the full
   runtime suite.
3. Add an explicit compatibility adapter keyed by exact version only when its
   fixtures pass. Never use a broad `>=2.35` rule.
4. Keep different version policies isolated; do not accumulate conditionals in
   the lexer or process runner without a compatibility module.

### Stage 13 — upstream structured CLI proposal

The preferred long-term integration remains a versioned upstream CLI contract,
while the MCP server stays standalone. Propose upstream operations such as:

- strict decode/validate without writing, with JSON diagnostics and a meaningful
  exit status;
- machine-readable parameter schema including type, default, bound presence,
  bounds, enum values, ownership, and formula applicability;
- structured still render result including decode, initialization, execution,
  save, artifact, and timing status;
- explicit isolated-profile/config selection;
- finite queue semantics only if queues are later needed.

The exact upstream flags and JSON schema must be agreed and implemented upstream
before the MCP depends on them. Do not invent names in production code. Until
then, preserve the artifact-based MVP checks.

### Stage 14 — expand safe parameter support

1. Select one parameter category at a time: camera, lighting, materials,
   rendering, then formulas.
2. Trace registration, type, bounds, enum, ownership, save/load behavior, and
   version migration for every candidate.
3. Add trusted fixtures proving absent, duplicate, scripted, malformed, minimum,
   maximum, and round-trip behavior.
4. Extend the allowlist and Zod discriminated union only after review.
5. Continue targeted existing-token edits. Do not introduce a complete custom
   serializer unless upstream publishes a strict format/schema contract.

### Stage 15 — optional schema and semantic validation adapter

If upstream exposes structured schema/validation:

1. cache schema by exact executable identity and version;
2. validate schema JSON against an MCP-owned compatibility schema;
3. compare it with pinned golden metadata before enabling tools;
4. return provenance and validation engine version;
5. retain static file and artifact controls as defense in depth.

### Stage 16 — consider non-still capabilities

Animations, queues, netrender, GPU, voxel export, scripts, formula code, and
arbitrary external assets remain prohibited until each has:

- a finite, noninteractive upstream execution contract;
- structured success/failure status;
- complete output enumeration;
- separate cost, timeout, cancellation, path, and asset policies;
- real-binary fixtures and process-tree tests;
- a distinct MCP tool rather than mode flags on preview rendering.

Common queue mode, in particular, must never be adapted into a request/response
tool while it waits indefinitely after the queue empties.

## Suggested commit boundaries

Use one reviewable commit per completed stage:

1. `chore: scaffold TypeScript MCP server`
2. `feat: add configuration and result contracts`
3. `feat: enforce workspace filesystem policy`
4. `feat: inspect fract files lexically`
5. `feat: clone and patch managed scenes safely`
6. `feat: add static subset scene validation`
7. `feat: contain Mandelbulber preview processes`
8. `feat: expose bounded MCP tools`
9. `test: harden MCP security boundaries`
10. `docs: add operator and release guidance`

Do not mix refactors with security behavior, do not commit generated renders or
local environment values, and never add AI/Codex co-author attribution.

## Definition of done

The MVP is complete only when all of the following are true:

- exactly six tools are exposed over stdio;
- tool schemas and result envelopes are machine-validated;
- no client input controls executable, argv, environment, root paths, format,
  timeout, GPU, or concurrency;
- only a trusted template clone with exact approved edits can render;
- inspection and patching preserve unrelated bytes;
- validation honestly reports `static-subset`;
- the real executable is exactly `2.35-dev` and passes T01/T02;
- the preview command is the exact verified argv sequence;
- a correct new PNG, not exit zero or stdout, determines success;
- path, link, race, quota, timeout, cancellation, and process-tree tests pass;
- the upstream repository remains unchanged;
- installation, configuration, limitations, cleanup, and release evidence are
  documented;
- no post-MVP capability has leaked into the implementation.

## Immediate next action

Before Stage 1, the operator must install/provide Node.js 24 LTS and a callable
Mandelbulber `2.35-dev` executable, then run T01 and T02 from
[unresolved-tests.md](unresolved-tests.md). If the binary is not yet available,
Stage 1 through the fake-process portions of Stage 7 can be implemented, but the
real process boundary and release remain explicitly unverified and blocked.
