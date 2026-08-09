> [!NOTE]
> **Implemented adapter baseline and history.** This records the 2.34 decisions that
> produced the initial 0.1.0 adapter and evolved through the verified 0.11.0 implementation. The authoritative roadmap is
> [implementation-plan.md](implementation-plan.md). Where this file says work is
> future or implementation is not authorized, read it as historical stage text.

# Mandelbulber MCP implementation plan — 2.34

## Authority and scope

This is the historical implementation plan for the first standalone Mandelbulber
MCP release. It does not supersede `implementation-plan.md`; it preserves the
exact Mandelbulber `2.34` adapter decisions and early acceptance evidence.

Normative evidence:

- [2.34-baseline.md](2.34-baseline.md): source delta and executed runtime tests;
- [mvp-specification.md](mvp-specification.md): six proposed tool contracts,
  with every `2.35-dev` version reference overridden to exact `2.34` by this
  plan;
- [security-model.md](security-model.md): mandatory threat controls, with Windows
  profile isolation amended below;
- [unresolved-tests.md](unresolved-tests.md): remaining real-binary test cases.

Fixed implementation baseline:

```text
Mandelbulber CLI version: 2.34
Mandelbulber source tag: 2.34
Mandelbulber source commit: 109fd69ae62f81ef199575d201a7f381fa5a5744
Current executable: C:\Program Files\Mandelbulber2\mandelbulber2.exe
Current executable SHA-256: 234cd82629f47909e2aaa3446f10c691a2cccb081dfc093c962f0129e9892779
Node: 24.12.0 through the existing machine nvm-windows installation
npm: 11.6.2
Transport: MCP stdio only
Preview mode: CPU-only PNG stills
```

The server fails closed for every Mandelbulber CLI version other than exact
`2.34`. Windows file version `2.34.1.0` is reported as metadata but is not used as
the CLI compatibility key.

## What the 2.34 MVP will do

The MVP supports exactly this workflow:

1. Probe the configured Mandelbulber executable.
2. Inspect a trusted `.fract` template without modifying it.
3. Clone the template byte-for-byte into a managed workspace.
4. Patch an existing allowlisted value token.
5. Perform conservative static-subset validation.
6. Render one bounded headless PNG preview.
7. Independently verify the PNG and return structured metadata.

Initial tools:

1. `mandelbulber_probe`
2. `fract_inspect`
3. `fract_clone`
4. `fract_patch_safe`
5. `fract_validate`
6. `fract_render_preview`

Initial mutable parameters remain:

- `[main_parameters].detail_level`, MCP range `0.01..2.0`;
- `[main_parameters].image_width`, MCP range `5..512`;
- `[main_parameters].image_height`, MCP range `5..512`.

The upstream 2.34 registrations are
`initparameters.cpp:63,64,179`. Width and height edits must be supplied together
and remain at or below 262,144 total pixels. Preview rendering normally uses the
dedicated `--res` CLI option instead of editing persisted dimensions.

## What it will not do

The first release does not expose:

- arbitrary parameter names or CLI overrides;
- camera, light, material, formula, or formula-specific editing;
- scripts or custom formula code;
- animation, queue, netrender, voxel, benchmark, or test modes;
- GPU/OpenCL control;
- arbitrary assets, output formats, executable paths, argv, environment, timeout,
  working directory, or output directory;
- GUI automation or interactive viewport control;
- a claim of authoritative Mandelbulber validation.

The source comparison found that 2.34 lacks a later keyframe headless error-parent
fix. This reinforces the decision to keep animation entirely outside the MVP.

## Architecture

### Runtime

- TypeScript ESM on Node `24.12.0`.
- Add `.nvmrc` containing `24.12.0`.
- Use the production MCP TypeScript SDK v1 line over stdio.
- Pin runtime and development versions in `package-lock.json`.
- Use Zod for MCP input/output schemas.
- Use Node built-ins for tests, hashing, filesystem operations, PNG header
  inspection, subprocesses, timing, UUIDs, and stream capture.
- Do not add a logger, database, PNG decoder, CLI framework, test framework, or
  filesystem abstraction dependency in `0.1.x`.

### Modules

```text
src/
├── index.ts              # stdio startup only
├── config.ts             # immutable administrator configuration
├── contracts.ts          # inputs, outputs, result envelope
├── diagnostics.ts        # stable public diagnostic codes
├── audit.ts              # bounded JSONL audit records
├── fs-policy.ts          # logical path to controlled host path
├── manifest.ts           # provenance and scene revision
├── fract-lex.ts          # read-only lexical scanner with byte spans
├── fract-policy.ts       # allowlist, patching, static validation
├── png.ts                # signature and IHDR verification
├── process-runner.ts     # timeout, capture, cancellation, tree cleanup
├── mandelbulber.ts       # probe and fixed preview invocation
└── tools.ts              # MCP adapters only
```

Core modules return ordinary typed results and know nothing about MCP transport.
`tools.ts` is the single transport adapter. This keeps filesystem, parsing, and
process behavior testable without launching an MCP client.

### Deployment configuration

The operator configures, outside MCP input:

```text
MANDELBULBER_EXECUTABLE
MANDELBULBER_EXECUTABLE_ROOT
MANDELBULBER_EXECUTABLE_SHA256
MANDELBULBER_TEMPLATE_ROOT
MANDELBULBER_WORK_ROOT
```

The currently verified values may seed a local development configuration, but
machine-specific paths and hashes are never committed as defaults.

### Windows profile decision

The executed 2.34 test proved that overriding `HOME`, `USERPROFILE`, `APPDATA`,
and `LOCALAPPDATA` does not redirect Mandelbulber's Windows known folders.
Therefore:

- development may run under the current account while explicitly recording all
  writes;
- production must run under a dedicated Windows account/service identity with a
  private administrator-approved profile;
- that profile's Mandelbulber data and default log paths are part of the allowed
  deployment boundary;
- operation scenes, outputs, and temporary files still use fresh work-root
  directories;
- `--logfilepath` remains in the fixed invocation because the source supports it,
  but a missing requested log is diagnostic, not automatic render failure;
- the default profile log is captured/audited where deployment permissions allow;
- release is blocked if Mandelbulber writes outside the work root, installation
  root, or dedicated profile.

Do not implement a fake per-operation profile guarantee using environment
variables.

## Stage 0 — finish the 2.34 runtime gate

### Already confirmed

- local source tag `2.34` resolves to commit
  `109fd69ae62f81ef199575d201a7f381fa5a5744`;
- the core CLI/settings/headless files are unchanged from the prior investigation;
- the installed executable reports `2.34` and exits from `--version`;
- a headless `64x48` render exits and produces a valid PNG;
- the PNG was verified independently, not from stdout;
- environment-only profile redirection is ineffective;
- the requested `--logfilepath` file was absent in the smoke test;
- Node `24.12.0` and npm `11.6.2` are available through machine nvm-windows.

### Remaining before release

1. Run invalid resolution and invalid format tests.
2. Run missing scene, unknown override, and malformed scene tests.
3. Run `--touch` only on a disposable copy.
4. Reproduce false-success behavior with an unavailable output destination.
5. Determine the effective behavior of `--logfilepath` on 2.34.
6. Run the server under the intended dedicated Windows account and inventory all
   profile/output writes.
7. Force a timeout and prove whole-tree termination.

These tests may continue during development, but all are release gates where
they affect containment or result interpretation.

## Stage 1 — scaffold the package

### Deliverables

- `package.json`, `package-lock.json`, `.nvmrc`, `tsconfig.json`, `.gitignore`;
- `src/index.ts` with an empty MCP stdio server;
- one initialization/shutdown integration test;
- scripts for `build`, `test`, `check`, and `start`.

### Decisions

- package is private and version `0.0.0` during development;
- stdout contains only MCP protocol traffic;
- application diagnostics go to stderr;
- strict TypeScript settings include `noUncheckedIndexedAccess` and
  `exactOptionalPropertyTypes`;
- `npm ci` is the reproducible installation path;
- `.tools/`, `.tools-downloads/`, `.runtime-tests/`, `node_modules/`, and `dist/`
  are ignored and never packaged.

### Exit criteria

- `node --version` is `v24.12.0` in the build shell;
- clean `npm ci` and `npm run check` pass;
- an SDK client initializes the server and observes zero tools;
- no Mandelbulber process is started.

## Stage 2 — configuration and contracts

### Deliverables

- immutable configuration loader;
- shared success/failure result envelope;
- stable diagnostic-code union;
- exact Zod schemas for all six tools;
- bounded stream/log helpers;
- JSONL audit writer.

### Rules

- executable and root paths are configuration, never client input;
- unknown input fields are rejected;
- operation IDs use `crypto.randomUUID()`;
- absolute host paths, environment values, and stack traces never reach clients;
- expected operational failures return `ok: false` and MCP `isError: true` rather
  than throwing across the protocol boundary.

### Exit criteria

Schema boundary tests pass for valid, invalid, minimum, maximum, and unknown-field
inputs. Serialized errors contain no host path or secret.

## Stage 3 — filesystem and provenance boundary

### Deliverables

- logical path resolver;
- controlled workspace creation;
- SHA-256 and file-identity checks;
- create-new and atomic-replace operations;
- versioned persistent manifest;
- work-root quota check.

### Logical paths

```text
templates/<relative>.fract
workspaces/<workspace-id>/<basename>.fract
workspaces/<workspace-id>/output/<basename>.png
```

Reject absolute, drive-relative, UNC, device-namespace, alternate-stream, `.`,
`..`, empty, reserved Windows name, trailing-dot, trailing-space, separator, link,
junction, reparse, and wrong-root inputs.

### Provenance

Each managed workspace records:

- trusted template logical path, identity, size, and SHA-256;
- initial and current scene SHA-256;
- scene revision;
- every approved before/after value token;
- no raw scene contents or environment values.

### Exit criteria

Adversarial path tests cannot escape roots. Interrupted writes leave either the
old complete file or the new complete file. Templates never change.

## Stage 4 — `.fract` lexical inspection

### Deliverables

- bounded UTF-8 reader;
- header, section, record, duplicate, and script scanner;
- byte and line offsets;
- `fract_inspect` core operation and fixtures.

### Limits

- maximum file: 8 MiB;
- maximum line: 64 KiB;
- maximum lines: 10,000;
- maximum records: 10,000;
- settings version: at most `2.34`;
- reject invalid UTF-8, NUL, mixed newlines, malformed header, and concurrent
  content change.

Inspection reports unknown parameters without claiming semantic validity. Script
and `formula_code` payloads are not echoed.

### Exit criteria

Inspection is read-only, does not launch Mandelbulber, and produces stable byte
offsets for LF, CRLF, and optional UTF-8 BOM fixtures.

## Stage 5 — trusted clone

### Deliverable

Implement `fract_clone` using the filesystem and inspection boundaries.

### Procedure

1. Resolve a source only under the trusted template root.
2. Lexically inspect it first.
3. Create a new unpredictable workspace.
4. Copy with create-new semantics.
5. Flush, close, hash, and verify byte identity.
6. Prove source and destination do not share file identity.
7. Persist provenance manifest version 1.

### Exit criteria

The clone hash equals the template hash, overwrite is impossible, and all error
paths leave the template unchanged.

## Stage 6 — safe targeted patch

### Deliverable

Implement `fract_patch_safe` for the three allowlisted parameters only.

### Procedure

1. Require a managed scene, valid manifest, and exact `expectedSha256`.
2. Require exactly one existing unscripted target record.
3. Validate type and stricter MCP range.
4. Replace only the recorded value byte span in memory.
5. Re-lex and prove all unrelated bytes are identical.
6. Atomically replace the managed scene.
7. Update manifest revision and hashes.

No insertion, deletion, sorting, canonical serialization, or formatting change is
allowed.

### Acceptance mutation

```text
[main_parameters]
detail_level 2;
```

becomes:

```text
[main_parameters]
detail_level 1;
```

Only the value token may differ.

### Exit criteria

Missing, duplicate, malformed, scripted, unsupported, stale-hash, out-of-range,
and concurrency cases all fail without changing the scene or manifest.

## Stage 7 — static-subset validation

### Deliverable

Implement `fract_validate`.

### Checks

- managed provenance and current expected hash;
- exact template hash still admitted;
- supported 2.34 header/version;
- lexer and resource limits;
- no scripts, `formula_code`, frames, or keyframes;
- no unapproved changed byte;
- valid patched keys and dimensions;
- current path and file identity.

Reconstruct the expected scene from the admitted template plus manifest edit
history and require an exact hash match. Return
`validationStrength: "static-subset"` and state that Mandelbulber 2.34 has no
authoritative validation-only CLI.

### Exit criteria

Only a byte-identical trusted clone plus recorded allowlisted edits passes. Any
out-of-band edit fails even when Mandelbulber might accept it.

## Stage 8 — process runner and executable probe

### Deliverables

- fixed-argv child-process runner;
- bounded stdout/stderr drain;
- timeout and cancellation;
- Windows and POSIX process-tree cleanup;
- one-render semaphore;
- `mandelbulber_probe`.

### Probe

- configured executable only;
- canonical regular file under approved install root;
- optional exact SHA-256 pin;
- run only `--version` with a 10-second timeout;
- require exact parsed `2.34` and exit zero;
- cache by file identity and hash, not path alone.

### Process rules

- `child_process.spawn()` with `shell: false`;
- absolute executable and literal argv array;
- working directory is the executable installation directory;
- ignored stdin and drained stdout/stderr;
- 64 KiB returned capture per stream;
- fixed 120-second render timeout;
- second simultaneous render fails `POLICY_BUSY` rather than waiting;
- timeout, cancellation, client disconnect, or shutdown kills descendants.

### Exit criteria

Fake executables prove version mismatch, output flood, nonzero exit, timeout,
descendant cleanup, cancellation, and exact argv behavior. The real 2.34 probe
passes.

## Stage 9 — fixed preview and PNG verification

### Deliverable

Implement `fract_render_preview` using only:

```text
--nogui
--no-cli-color
--format
png
--res
<WIDTH>x<HEIGHT>
--output
<managed absolute PNG path>
--logfilepath
<managed absolute requested log path>
<managed absolute scene path>
```

### Pre-spawn gates

- successful current probe;
- valid managed provenance and expected hash;
- passing static validation;
- dimensions `5..512`, at most 262,144 pixels;
- fresh output directory;
- all file identities rechecked immediately before spawn.

### Success definition

Require:

- process did not time out and exited zero;
- no rejected server-observed diagnostic;
- expected new regular PNG inside output root;
- no output link/reparse escape;
- nonzero size and at most 64 MiB;
- exact PNG signature;
- first chunk is `IHDR` with length 13;
- requested width and height;
- stable closed-file identity, size, and SHA-256;
- no unexpected output artifacts.

The requested log may be absent on the observed 2.34 build and is returned as a
warning. Profile/default-log writes are separately audited. Exit zero and
`Image saved to:` are never sufficient.

### Exit criteria

The real toolbar template renders a verified `64x48` PNG. Fake renderers prove
that every missing, empty, malformed, wrong-size, linked, late-mutated, or
unexpected artifact fails.

## Stage 10 — MCP tool registration

### Deliverable

Register exactly six tools through `McpServer` and `StdioServerTransport`.

### Adapter rules

- validate input before core calls;
- one operation ID and audit lifecycle per call;
- return schema-valid `structuredContent` plus concise JSON text content;
- set `isError: true` for expected tool failures;
- abort render and clean descendants on disconnect;
- catch unexpected errors once at the adapter boundary;
- expose no MCP resources, prompts, roots, HTTP transport, or experimental
  capabilities in `0.1.x`.

### Exit criteria

An SDK client lists exactly six tools and completes probe → inspect → clone →
patch → validate → render without stdout contamination.

## Stage 11 — hardening and release

### Automated tests

- contract boundaries and redaction;
- traversal, link, junction, hard-link, and race cases;
- malformed `.fract` mutation corpus;
- template immutability and stale hashes;
- numeric boundaries and byte-diff invariants;
- executable identity replacement;
- stream flooding, timeout, cancellation, and orphan cleanup;
- fake-success render results and invalid PNG corpus;
- concurrency and work-root quota;
- audit size and redaction.

### Real 2.34 acceptance

1. `mandelbulber_probe` reports exact 2.34 and current executable hash.
2. Inspect the trusted Mandelbulb power-2 template.
3. Clone it byte-identically.
4. Patch `detail_level` from `2` to `1` only.
5. Validate with `static-subset` strength.
6. Render `64x48` PNG.
7. Verify PNG signature, `IHDR`, dimensions, size, hash, and containment.
8. Prove the template hash is unchanged.
9. Force timeout and prove the process tree is gone.
10. Inventory writes under the dedicated Windows account.
11. Confirm the upstream repository remains clean.

### Release blockers

- CLI version other than exact `2.34`;
- unapproved executable identity/hash;
- any write outside approved install, work, or dedicated profile roots;
- any shell, argv, path, environment, timeout, format, GPU, or concurrency control
  supplied by a client;
- path/link escape, template overwrite, or stale-hash bypass;
- orphaned process;
- success without a valid verified PNG;
- authoritative-validation claim;
- stdout protocol contamination;
- high-severity production dependency issue without documented mitigation.

## Post-MVP roadmap

### Phase A — expand allowlisted scene controls

Add one reviewed parameter family at a time:

1. camera and target;
2. basic render quality;
3. selected lights;
4. selected materials;
5. formula selection and reviewed formula parameters.

Every parameter requires exact 2.34 source registration, type, default, bounds,
enum, serialization, fixture, and malformed-value tests. Continue editing existing
tokens only.

### Phase B — upstream structured integration

The preferred long-term solution is an upstream, versioned Mandelbulber interface
for:

- strict validation without writing;
- machine-readable parameter schema;
- structured render initialization/execution/save results;
- explicit profile/config roots;
- finite animation and queue operations.

Do not invent production flags or schemas before upstream implements and versions
them.

### Phase C — advanced execution modes

Animations, queues, GPU, netrender, external assets, scripts, and custom formula
code each require a separate MCP tool and separate security/cost model. None is
enabled merely by adding flags to `fract_render_preview`.

GUI automation remains out of scope. The long-term goal is broad control of
persistent scene and render state, not remote clicking of every widget.

## First coding increment

When implementation is authorized, complete only Stages 1 and 2 first:

1. add `.nvmrc`, package metadata, compiler configuration, and lockfile;
2. establish a protocol-clean empty stdio server;
3. define configuration and result contracts;
4. add tests proving startup, shutdown, validation, and redaction;
5. stop for review before filesystem or Mandelbulber execution code.

This produces a small, verifiable foundation and prevents process or path
authority from entering before its security boundary is tested.
