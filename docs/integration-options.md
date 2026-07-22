> [!IMPORTANT]
> **Historical source evidence.** Source anchors and version-specific statements in this
> document describe the inspected 2.35-dev checkout. The supported runtime is the
> exact 2.34 adapter. The authoritative product status and any overriding version or
> runtime decisions are in [implementation-plan.md](implementation-plan.md).

# Integration options

Current implementation note (2026-07-22): the recommended targeted byte-preserving edit plus exact CLI approach is implemented. The long-term upstream structured interface remains proposed; direct library linking, GUI automation, raw scripting, and a complete serializer remain rejected.

## Scoring method

Scores are from 1 to 5. For **complexity** and **scene-corruption risk**, 1 is
best/lowest and 5 is worst/highest. For **reliability**, **cross-version
compatibility**, **testability**, and **MCP suitability**, 1 is poor and 5 is
excellent.

The scores target the inspected Mandelbulber `2.35-dev` source at commit
`2a0026ea53c54bfaa5325329802d1ca90d61f24c`. Claims about the present source are
confirmed; projections about future upstream cooperation are explicitly marked
as architectural recommendations.

| Approach | Complexity | Reliability | Cross-version compatibility | Corruption risk | Testability | MCP suitability |
|---|---:|---:|---:|---:|---:|---:|
| 1. Targeted `.fract` edits | 2 | 4 | 3 | 2 | 5 | 5 |
| 2. Complete custom parser/serializer | 5 | 3 | 2 | 4 | 4 | 2 |
| 3. Scripts or CLI overrides | 2 | 2 | 3 | 1 | 3 | 2 |
| 4. Link internal Mandelbulber libraries | 5 | 4 | 1 | 2 | 3 | 2 |
| 5. Add an upstream integration surface | 4 | 5 | 4 | 1 | 5 | 5 |
| 6. External GUI automation | 5 | 1 | 1 | 4 | 1 | 1 |

## 1. Targeted edits to `.fract` files

**Confirmed basis.** Ordinary settings records have the stable local form
`name value;`, are grouped into bracketed sections, and are decoded by
`cSettings::DecodeOneLine()` (`mandelbulber2/mandelbulber2/src/settings.cpp:887-1038`).
The selected MVP template contains one unambiguous line
`detail_level 2;`; `detail_level` is a registered double with default 1 and range
`1e-8..1e8` (`initparameters.cpp:180`).

The safe form of this approach is not a general parser. It is a byte-preserving,
compare-and-swap patch that:

- operates only on a server-managed clone of a trusted template;
- requires a matching prior SHA-256;
- finds exactly one existing key in exactly one supported section;
- rejects scripts, duplicates, malformed lines, and unsupported sections;
- changes only the value span and preserves all other bytes/newlines;
- writes a temporary sibling file and atomically replaces the managed clone.

Advantages are small scope, auditable diffs, no dependency on Mandelbulber ABI,
and straightforward golden-file tests. Compatibility is limited to explicitly
verified keys and versions, which is acceptable because the MVP fails closed on
anything other than `2.35-dev`.

**Recommendation: use this approach for persisted MVP modifications.**

## 2. Complete custom `.fract` parser and serializer

**Confirmed basis for the score.** The apparent `name value;` surface hides:

- locale-dependent number conversion (`settings.cpp:1016-1018,1849-1855`);
- symbolic/numeric enum fallback (`one_parameter.cpp:158-187`);
- compressed custom formula code (`settings.cpp:361-392,1021-1024`);
- dynamic primitive/material/light registration (`settings.cpp:907-968`);
- animation tables and morph metadata (`settings.cpp:157-297,1554-1847`);
- several compatibility passes (`settings.cpp:540-571,1051-1552`);
- partial-error tolerance and silent coercion (`settings.cpp:762-849`;
  `multi_val.cpp:87-128`);
- semantic reserialization that discards the original lexical form.

A faithful implementation would duplicate a large, evolving portion of
Mandelbulber. A deliberately stricter parser could be useful as a validator, but
calling it a complete parser/serializer would be misleading. It also cannot know
formula applicability from the current registry.

**Recommendation: do not implement a complete serializer.** Build only the
conservative inspection needed to locate sections/records and the allowlisted
targeted editor.

## 3. Mandelbulber scripts or parameter overrides

### CLI overrides

**Confirmed.** `--override` accepts `KEY=VALUE` values separated by `#`, with
`fractal<N>_` for a numbered fractal container
(`command_line_interface.cpp:95-102,920-953`). It mutates in-memory values after
scene load and before rendering (`:319-328`). Unknown keys generate warnings
rather than a CLI failure; conversions can coerce or clamp values without a
structured result.

Overrides are useful only for dedicated, independently bounded controls such as
`--res`. They do not modify the copied `.fract` file, so they cannot by themselves
satisfy the required inspection/copy/edit workflow.

### Runtime scripts

**Confirmed.** Scripts are stored per parameter and executed by `QJSEngine`
(`scripts.cpp:50-258`). Interactive and keyframe paths call `EvaluateAll()`, but
the direct headless-still call graph does not (`interface.cpp:637-660`;
`animation_keyframes.cpp:1099,2433`; `headless.cpp:64-121`). There is no evaluation
timeout in `EvaluateScript()`.

Scripts add an unnecessary execution language, possible unbounded computation,
and mode-dependent behavior. The MVP rejects script-bearing scenes.

**Recommendation:** use only dedicated CLI flags selected by the server—especially
`--res`, `--format`, and `--output`. Do not expose arbitrary `--override` or scene
scripts to MCP clients.

## 4. Calling internal Mandelbulber libraries

**Confirmed basis for the score.** Core behavior is implemented in C++ classes,
but the executable initializes extensive global Qt/application state in `main()`:
global parameter and animation containers, directories, application settings,
texture cache, netrender, formula list, GUI/headless interface, OpenCL globals,
and undo state (`src/main.cpp:65-239`). `cSettings` and `cRenderJob` depend on
those source-level types and global services. The build exposes an executable
target; no stable C ABI, shared-library API, or versioned SDK is defined in the
examined build files.

Linking these classes into a standalone MCP would couple its compiler, Qt version,
preprocessor features, generated formula set, and binary layout to the exact
Mandelbulber checkout. It would also recreate startup side effects inside the
server process and make crashes less isolated.

**Recommendation: reject for both MVP and normal long-term deployment.** A small
source-built diagnostic helper could be useful during development, but should not
become the public MCP architecture.

## 5. Adding an integration to Mandelbulber

**Architectural recommendation, not a currently supported capability.** The best
long-term solution is a narrow, upstream-owned, versioned CLI contract while the
MCP remains a separate process. The proposed upstream surface would add:

- a side-effect-controlled `--validate-json SCENE` operation that returns all
  decode diagnostics and fails on any rejected/coerced value;
- `--schema-json` exposing name, container, value type, default, explicit limit
  presence/min/max, enum lookup, ownership, dynamic-object templates, and formula
  applicability;
- `--render-json` or a JSON status option that reports initialization, execution,
  save results, artifacts, and final status;
- a way to specify an isolated data/config root without relying on host home
  environment variables;
- stable documented exit codes and a schema/API version independent of the GUI.

This uses Mandelbulber's own registry, migrations, and renderer while maintaining
process isolation and avoiding an ABI dependency. Compatibility would be governed
by the new protocol version and capability negotiation rather than UI layout or
source parsing.

**Recommendation: pursue this as the long-term architecture.** Until it exists,
the standalone MCP must use the conservative MVP contract and fail closed.

## 6. External GUI automation

**Confirmed basis for rejection.** A direct no-GUI still path already exists
(`command_line_interface.cpp:384-394,421-425`; `headless.cpp:64-121`). GUI
automation would add window focus, dialogs, translations, timing, layout, display
server, and user-profile state to an operation already reachable through files and
argv. Completed animations can also present destructive purge prompts
(`animation_flight.cpp:825-875`; `animation_keyframes.cpp:801-845`).

**Recommendation: reject.** It is less reliable, less secure, and harder to test
than the available CLI/file surface. No fallback to GUI automation is needed for
the MVP.

## Selected architecture

### MVP

Use a hybrid of approaches 1 and the safe subset of 3:

1. Conservative read-only structural inspection.
2. Byte-for-byte clone into a controlled workspace.
3. Atomic targeted edits to existing allowlisted records.
4. Static-subset validation.
5. A direct argv-only headless still invocation using server-selected
   `--nogui --no-cli-color --format png --res ... --output ... --logfilepath ...`.
6. Independent PNG and path verification; do not trust process output alone.

Do not use `--touch`, arbitrary `--override`, queues, animations, netrender,
OpenCL, scripts, internal linking, or GUI automation.

### Long term

Keep the MCP standalone but replace its source-derived assumptions with a
versioned upstream validation/schema/render JSON interface. Continue treating the
renderer as a child process so timeouts, crashes, resource limits, and process-tree
cleanup remain enforceable.
