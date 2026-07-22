> [!IMPORTANT]
> **Historical source evidence.** Source anchors and version-specific statements in this
> document describe the inspected 2.35-dev checkout. The supported runtime is the
> exact 2.34 adapter. The authoritative product status and any overriding version or
> runtime decisions are in [implementation-plan.md](implementation-plan.md).

# Mandelbulber `.fract` format

Current implementation note (2026-07-22): the MCP implements only conservative lexical inspection/static-subset validation and reviewed byte-span/record edits. It does not reproduce Mandelbulber's tolerant full serializer.

This description applies to the pinned Mandelbulber `2.35-dev` source at commit
`2a0026ea53c54bfaa5325329802d1ca90d61f24c`. The authoritative implementation is
`cSettings` in `mandelbulber2/mandelbulber2/src/settings.hpp:52-120` and
`settings.cpp`.

## Format overview

**Confirmed.** A `.fract` file is line-based and section-based. It is not JSON,
XML, or a general key/value format. A normal file starts with exactly three
meaningful header lines followed by bracketed sections:

```text
# Mandelbulber settings file
# version 2.35
# only modified parameters
[main_parameters]
detail_level 1;
image_height 600;
image_width 800;
[fractal_1]
power 9;
```

`CreateHeader()` emits the first line, a two-decimal numeric version, and one of
`# all parameters`, `# only modified parameters`, or `# application settings`
(`settings.cpp:299-311`). `DecodeHeader()` accepts the first line when it
*contains* `Mandelbulber settings file`, finds the final `version` occurrence in
line two, parses the following text as a double, and searches line three for one
of the format phrases (`settings.cpp:476-526`). A newer numeric file version is
rejected at `:505-507`.

Known sections generated or recognized by `cSettings` are:

- `[description]`: unstructured multiline description.
- `[main_parameters]`: main scene, render, camera, object, material, and light
  records.
- `[fractal_1]` through `[fractal_9]`: one shared fractal parameter container per
  slot. `NUMBER_OF_FRACTALS` is 9 (`src/fractal_enums.h:38`).
- `[frames]`: flight-animation table.
- `[keyframes]`: keyframe-animation table.

`CheckSection()` recognizes any line whose first and last characters are `[` and
`]` and stores the interior verbatim (`settings.cpp:1041-1048`). There is no
general unknown-section ignore rule: a following nonempty line cannot match a
decoder branch, is counted as an error, and may still be tolerated under the
partial-error rule (`settings.cpp:632-780`).

## Record syntax

### Ordinary parameter

```text
name value;
```

`DecodeOneLine()` uses the first space to end the name and the first semicolon to
end the value (`settings.cpp:887-893`). The value is not quoted or escaped. A
string can contain spaces because all text between the first space and first
semicolon is retained. A literal semicolon cannot be represented by the ordinary
serializer because it terminates the value.

### Parameter script

```text
name value;script;
```

If text remains after the first semicolon, the decoder extracts text up to the
next semicolon as a script and stores it on the parameter
(`settings.cpp:895-900,1035`). `CreateOneLine()` produces this syntax whenever
`parameter.HasScript()` is true (`settings.cpp:341-375`). Scripts are evaluated
with `QJSEngine` after parameter-reference substitution by
`cScripts::EvaluateScript()` and `EvaluateParameter()`
(`src/scripts.cpp:50-258`). Interactive rendering calls `EvaluateAll()`
(`src/interface.cpp:637-660`), and keyframe paths also call it
(`animation_keyframes.cpp:1099,2433`).

**Confirmed for the source call graph; runtime-unverified.**
`cHeadless::RenderStillImage()` does not call `cScripts::EvaluateAll()`, and no
script call occurs inside `cRenderJob`. A scripted value therefore appears not to
be evaluated in the direct headless-still path. A disposable runtime test is
specified in [unresolved-tests.md](unresolved-tests.md). The MVP rejects all
script-bearing records regardless.

### Description

Everything after `[description]` and before the next bracketed section is
concatenated into the `description` parameter with newlines
(`settings.cpp:642-650`). It does not use `name value;` syntax.

### Animation tables

`[frames]` and `[keyframes]` begin with a semicolon-separated header of full
parameter names. Subsequent rows contain the frame index, frames-per-keyframe,
and serialized component values. Keyframe headers also carry morph-mode records.
Serialization is implemented by `CreateAnimationString()`
(`settings.cpp:157-297`); loading uses `DecodeFramesHeader()` and
`DecodeFramesLine()` in `settings.cpp:1554-1847`.

Column order, component expansion, frame-row order, and row width are significant.
These sections are not safe targets for a generic line patcher and are out of the
MVP.

## Values and conversion

The registered parameter type controls conversion. Types are declared by
`enumVarType` in `src/multi_val.hpp:41-53`; textual storage is implemented by
`cMultiVal::Store(QString)` in `multi_val.cpp:87-128`.

| Type | File representation | Confirmed load behavior |
|---|---|---|
| Integer | Decimal text, e.g. `250` | `QString::toInt()`; an invalid value becomes zero because the success flag is not checked. |
| Double | Locale-formatted decimal/scientific text | `everyLocaleDouble()` converts `.` or `,` to the current decimal separator, then `QLocale::system().toDouble()` parses it. Failure is not checked and can become zero. |
| String | Unquoted text until first `;` | Stored as-is, including spaces. Empty strings are allowed. |
| Vector3 | Three space-separated doubles | Up to four tokens are read; conversion failures are unchecked. Missing components are not diagnosed by `cMultiVal::Store(QString)`. |
| Vector4 | Four space-separated doubles | Same conversion behavior as vector3. |
| RGB | Three space-separated hexadecimal integers such as `ff00 0000 0000` | Each token is parsed base 16; conversion and arity errors are not checked. Components are later clamped to `0..65535`. |
| Bool | `true` or `false` when serialized | Only exact `true` becomes `1`; every other nonempty spelling becomes `0` (`settings.cpp:1012-1015`). |
| Enum-backed integer | Symbolic lookup string when saved; a numeric index can be loaded | Exact string lookup is attempted. Unknown text is parsed as an integer; failed numeric conversion returns zero after a log message (`one_parameter.cpp:158-187`). |
| `formula_code` | zlib-compressed UTF-8 encoded as base64 | Special-cased by `CompressAndCode()`/`DecodeAndDecompress()` (`settings.cpp:361-385,388-392,1021-1024`). |

**Confirmed.** Numeric limits are applied by `cOneParameter::LimitValue()` after
the textual value is stored (`one_parameter.cpp:53-74,113-155`). Out-of-range
integers and doubles are silently replaced with the registered minimum or maximum;
the decoder does not report the clamp.

**Security consequence.** A parser that merely checks whether a token resembles a
number will not reproduce Mandelbulber's behavior. Conversely, reproducing these
silent coercions would make an MCP validator too permissive. The MVP uses stricter
conversion: exact syntax, exact vector arity, recognized bool spellings, finite
numbers, and explicit policy bounds.

## Loading pipeline

The direct CLI path is:

1. `cCommandLineInterface::handleArgs()` constructs
   `cSettings(formatFullText)` (`command_line_interface.cpp:831-840`).
2. Existing paths call `LoadFromFile()` and then `Decode()`
   (`command_line_interface.cpp:846-853`). Missing paths fall back first to the
   default settings directory and then to `LoadFromString(args[0])` (`:839-869`).
3. `LoadFromFile()` only reads all text, marks it prepared, and hashes it
   (`settings.cpp:423-455`). `LoadFromString()` always returns true
   (`settings.cpp:458-466`).
4. `Decode()` trims the whole document, splits all newline conventions, and calls
   `DecodeHeader()` (`settings.cpp:584-600`).
5. On a valid header it resets registered parameters to defaults, deletes dynamic
   primitive/material/light parameters, and clears animation data
   (`settings.cpp:602-627`).
6. It scans from line four, dispatching description, main, fractal, frames, and
   keyframes sections (`settings.cpp:632-760`).
7. Ordinary records go through `DecodeOneLine()`, which performs compatibility
   rewriting, dynamic registration, type lookup, conversion, enum mapping, and
   script storage (`settings.cpp:887-1038`).
8. Default animation camera parameters and material 1 can be added after parsing
   (`settings.cpp:784-799`). Deferred animation-sound parameters are processed at
   `:801-834`.
9. `Compatibility2()` and `Compatibility3()` apply post-load migrations
   (`settings.cpp:836-841`). Animation audio files may then be loaded (`:843-847`).

### Unknown and malformed data

**Confirmed.** An unknown parameter produces an error message and a false record
result (`settings.cpp:986-995`). Unknown material/light suffixes also fail at
`:921-966`. A non-string missing value fails at `:999-1010`. An unrecognized
section causes each following nonempty line to fail because no dispatch branch
sets `result=true` (`:652-780`).

Each false line increments `errorCount`. `Decode()` returns false only after the
fourth error (`settings.cpp:762-779` and `:813-830`). With one to three erroneous
lines it continues and returns true at `:849`. More importantly, the CLI ignores
the `Decode()` result (`command_line_interface.cpp:846-865`). This means neither a
zero exit status nor successful entry into rendering proves that every line was
accepted.

Malformed numeric, vector, RGB, bool, and enum values frequently return a true
record result after silent coercion. They are not included in `errorCount`.

### Duplicates and order

**Confirmed.** Main/fractal parameters are stored in `QMap`-backed containers
(`parameters.hpp:123-125`). Repeated ordinary records are processed sequentially,
so the last accepted occurrence wins. Dynamic material, light, and primitive
prefixes can register an entire numbered object when first encountered
(`settings.cpp:907-968`).

For ordinary unique parameters, source ordering is not semantically significant.
For duplicates, last occurrence is significant. Animation columns and rows are
order-sensitive. A safe targeted editor therefore requires exactly one matching
record and refuses duplicates rather than choosing one.

### Fractal section bounds

`Decode()` derives the fractal index from only the final character of the section
name and subtracts one (`settings.cpp:682-697`). It does not perform an explicit
bounds check before `fractPar->at(i)`. The valid source-generated domain is exactly
`[fractal_1]` through `[fractal_9]` (`settings.cpp:104-124`;
`fractal_enums.h:38`). The MVP validator rejects every other `fractal_*` section
before Mandelbulber is invoked.

## Serialization pipeline

The save path is:

1. `CreateText()` clears its buffer and emits a fresh header
   (`settings.cpp:71-85`).
2. It enumerates main parameters, then all nine fractal containers, through
   `GetListOfParameters()` (`settings.cpp:87-124`). That method returns a
   case-insensitively sorted list (`parameters.cpp:487-493`).
3. `CreateOneLine()` includes parameters according to settings format and
   ownership, omits default values from condensed files unless scripted, converts
   enums to lookup names, compresses formula code, and emits the canonical record
   syntax (`settings.cpp:314-378`).
4. When not doing selective saving, animation sections are regenerated
   (`settings.cpp:127-134`).
5. `SaveToFile()` writes only the newly generated `settingsText`
   (`settings.cpp:395-413`).

**Confirmed.** Saving is a semantic reserialization, not a lossless edit. It does
not retain original parameter order, spacing, blank lines, duplicate lines,
numeric spelling, decimal separator from another locale, arbitrary sections, or
non-header comments. Only the description value and recognized parameter/animation
data survive. `--touch` invokes this pipeline on the supplied path in place
(`command_line_interface.cpp:846-860`).

The only `#` lines treated specially by ordinary `.fract` loading are the three
header lines. There is no generic `line.startsWith("#")` skip in `Decode()`;
additional comments in parameter sections are malformed records. The unrelated
`.fractlist` queue parser does support `#` comment lines (`queue.cpp:184-208`).

## Versioning and migration

**Confirmed.** The current file version is the numeric macro
`MANDELBULBER_VERSION 2.35` (`src/system.hpp:38`). Files with a larger parsed
version are rejected by `DecodeHeader()` (`settings.cpp:505-507`). Older v2 files
are migrated during decoding:

- `Compatibility()` rewrites or skips legacy names and values per record
  (`settings.cpp:1051-1308`).
- `Compatibility2()` performs post-load container migrations
  (`settings.cpp:1309-1552`).
- `Compatibility3()` updates older keyframe/light rotation representation for
  files before 2.25 (`settings.cpp:540-571`).
- `PreCompatibilityMaterials()` supplies older material compatibility defaults
  (`settings.cpp:1857 onward`).

Mandelbulber v1.21 import is a different `cOldSettings` implementation
(`old_settings.cpp:32-125`) exposed from the GUI's
`RenderWindow::slotImportOldSettings()` (`render_window_menu.cpp:61-86`). The CLI
comment explicitly says not to auto-load v1 files in batch mode
(`command_line_interface.cpp:848-850`). The MCP does not support v1 import.

## Validation conclusion

**Confirmed.** There is no public validation-only CLI operation in the inspected
source.

- `LoadFromFile()` proves only that bytes could be read.
- `cQueue::ValidateEntry()` checks suffix plus `LoadFromFile()` only
  (`queue.cpp:382-391`).
- `Decode()` tolerates partial errors and silent coercion.
- The CLI ignores `Decode()`'s result.
- `--touch` overwrites its input, ignores decode/save results, and exits zero.
- A still render ignores initialization, execution, and saving status in its
  headless wrapper.

The MVP can provide only `validationStrength: "static-subset"`, followed by a
bounded low-resolution render probe whose artifact is independently verified. It
must not call either result “full Mandelbulber validation.”
