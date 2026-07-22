> [!IMPORTANT]
> **Historical source evidence.** Source anchors and version-specific statements in this
> document describe the inspected 2.35-dev checkout. The supported runtime is the
> exact 2.34 adapter. The authoritative product status and any overriding version or
> runtime decisions are in [implementation-plan.md](implementation-plan.md).

# Verified Mandelbulber command-line reference

Current runtime note (2026-07-22): exact 2.34 support uses only the fixed still-render argv documented in [tool-reference.md](tool-reference.md). The wider 2.35-dev syntax below is historical evidence, not an exposed MCP surface.

This reference applies only to the pinned `2.35-dev` source at commit
`2a0026ea53c54bfaa5325329802d1ca90d61f24c`. Syntax is taken from
`cCommandLineInterface::cCommandLineInterface()` in
`mandelbulber2/mandelbulber2/src/command_line_interface.cpp:62-284`.

## Executable and entry point

**Confirmed.** `main()` is the executable entry point
(`mandelbulber2/mandelbulber2/src/main.cpp:65-254`). CMake, qmake, and MSVC all
name the target `mandelbulber2` (`cmake/CMakeLists.txt:89`,
`qmake/common.pri:70`, `msvc/mandelbulber2.vcxproj:70`). OpenCL is a build-time
variant of the same target, enabled by `USE_OPENCL`; the source does not define a
second executable name (`cmake/CMakeLists.txt:132`, `qmake/common.pri:60`).

## Arguments

The short and long names below are exactly those registered in
`command_line_interface.cpp:72-230`.

| Syntax | Confirmed behavior | Source |
|---|---|---|
| `-h`, `--help` | Qt-generated help, then exit. | `:72` |
| `-v`, `--version` | Qt-generated application version, then exit. | `:73`; version set in `main.cpp:69-72` |
| `-n`, `--nogui` | Select no-GUI execution. Required for a normal one-file still render. | `:75-76`, `:243` |
| `-K`, `--keyframe` | Render keyframe animation; the handler forces no-GUI after confirming frames exist. | `:78-79`, `:1033-1055` |
| `-F`, `--flight` | Render flight animation; the handler forces no-GUI after confirming frames exist. | `:81-82`, `:1016-1031` |
| `-X`, `--never-delete` | In a completed animation, exit zero instead of offering to purge existing frames. It is not a general silent mode. | `:84-85`; `animation_flight.cpp:842-866`; `animation_keyframes.cpp:817-839` |
| `-s N`, `--start N` | Set the first animation frame. Meaningful only after flight/keyframe mode selection. | `:87-89`, `:1058-1094` |
| `-e N`, `--end N` | Set the exclusive/terminal animation range value checked by the animation handlers. It must be greater than the start and not exceed the derived frame count. | `:91-93`, `:1096-1153` |
| `-O EXPR`, `--override EXPR` | Apply `KEY=VALUE`; separate multiple assignments with `#`. Use `fractal<N>_KEY=VALUE` for a 1-based fractal slot. | `:95-102`, `:920-953` |
| `-L`, `--list` | Print sorted main and first-fractal names with default values, then exit zero. Material 1 is registered first. | `:104-106`, `:613-638` |
| `-f FORMAT`, `--format FORMAT` | Select `jpg`, `png`, `exr`, or `tiff`; still renders also accept `png16` and `png16alpha`. Default is `jpg`. | `:108-118`, `:333-337`, `:996-1013` |
| `-r WxH`, `--res WxH` | Parse positive lowercase-`x`-separated integers and set `image_width` and `image_height`. Registry bounds later clamp them to `5..65535`. | `:120-123`, `:955-980`; `initparameters.cpp:63-65` |
| `--fpk N` | Override `frames_per_keyframe` with a positive integer. | `:125-127`, `:982-994` |
| `-S`, `--server` | Configure a netrender server; optional `--port`. The handler waits five seconds for clients. | `:129-130`, `:759-790` |
| `-H HOST`, `--host HOST` | Configure a netrender client and enter its Qt event loop; optional `--port`. | `:132-140`, `:792-810`, `:398-407` |
| `-C`, `--no-cli-color` | Disable ANSI progress/error coloring on non-Windows systems. Windows disables it unconditionally. | `:142-144`, `:273-277` |
| `-o PATH`, `--output PATH` | Still: output filename/basename. Flight/keyframe: output directory. It is not applied to queue output. | `:146-148`, `:357-365`, `:387-393` |
| `--logfilepath PATH` | Replace the application log path after startup initialization. | `:150-153`, `:299-303` |
| `-q`, `--queue` | Render the persistent common queue and remain alive waiting for new work. | `:155-156`, `:279-280`, `:319-320`; `headless.cpp:123-155` |
| `-t`, `--test` | Run the compiled Qt tests and exit with their status. | `:158-159`, `:305-306`, `:641-663` |
| `-b`, `--benchmark [difficulty]` | Run benchmarks; optional positional difficulty and optional output directory. | `:161-165`, `:665-756` |
| `-g`, `--gpu` | Enable OpenCL and select the first GPU, or exit with an OpenCL CLI error. | `:167-169`; handlers after `:1155` |
| `-G`, `--gpuall` | Enable OpenCL and select all GPU devices, or exit with an OpenCL CLI error. | `:171-173`; handlers after `:1155` |
| `-T`, `--touch` | Decode, regenerate, and overwrite the existing scene, then exit zero. Not validation-only. | `:175-177`, `:846-860` |
| `-V FORMAT`, `--voxel FORMAT` | Export `slice` or `ply`; mode-specific directory checks apply. | `:179-184`; `headless.cpp:157-208` |
| `--stats` | Add statistics to CLI progress output. | `:186-187`, `:271`; `headless.cpp:280-320` |
| `--help-input` | Print input/queue/stdin help and exit. | `:189-190`, `:510-524` |
| `--help-examples` | Print source-maintained example commands and exit. | `:191-192`, `:447-507` |
| `--help-opencl` | Print OpenCL platform/device help after processing overrides, or an OpenCL CLI error. | `:193-194`, `:373-374`, `:526-611` |
| `settings_file` | Positional scene, directory, `.fractlist`, multiple scenes, or `-` for stdin. | `:196-201`, `:232-240`, `:831-918` |

### Override caveats

**Confirmed.** The override expression is split on `#`, then each item is split
on every `=` and accepted only when exactly two pieces result
(`command_line_interface.cpp:920-951`). Whitespace is trimmed. A matching
`fractal([0-9]+)_` prefix is converted from 1-based to 0-based. An out-of-range
fractal index falls through to the main container. Unknown keys are passed to
`cParameterContainer::Set()` and generate a Qt warning rather than a CLI failure
(`parameters.cpp:327-366`). Text-to-type conversion and range clamping use the
registry; the CLI does not report whether the requested value was accepted
unchanged.

## Exact operation syntax

Replace `mandelbulber2` with the configured executable path. Paths containing
spaces must be passed as one argv element; the shell examples use quotes only for
that purpose.

### Still image

```text
mandelbulber2 --nogui SETTINGS.fract
mandelbulber2 --nogui --res 64x48 --format png --output OUTPUT.png SETTINGS.fract
mandelbulber2 --nogui --override "KEY=VALUE#fractal1_KEY=VALUE" SETTINGS.fract
mandelbulber2 --nogui --logfilepath LOGFILE --output OUTPUT SETTINGS.fract
```

**Confirmed.** `ReadCLI()` chooses still mode only when `cliData.nogui` is true
and the selected mode is not animation, queue, or voxel
(`command_line_interface.cpp:376-394`). The parser's positional help claims that
supplying `settings_file` starts no-GUI mode (`:196-201`), but `handleArgs()` does
not set `cliData.nogui` for a single scene (`:831-876`). The implementation—not
that help sentence—requires `--nogui` for a normal still.

### Flight and keyframe animation

```text
mandelbulber2 --flight [--start N] [--end N] [--format FORMAT] [--output DIRECTORY] SETTINGS.fract
mandelbulber2 --keyframe [--start N] [--end N] [--fpk N] [--format FORMAT] [--output DIRECTORY] SETTINGS.fract
```

`--flight` and `--keyframe` force no-GUI after their respective frame tables are
found (`command_line_interface.cpp:1016-1055`). `--output` is assigned to
`anim_flight_dir` or `anim_keyframe_dir` at `:357-365`. Both headless animation
methods call their controller synchronously and return no status to `main()`
(`headless.cpp:210-253`). Runtime completion and exit behavior remain unverified.

### Queues

```text
mandelbulber2 --queue
mandelbulber2 SCENE1.fract SCENE2.fract
mandelbulber2 DIRECTORY
mandelbulber2 LIST.fractlist
```

**Confirmed.** `--queue` opens the per-user common queue
(`command_line_interface.cpp:812-829`). Multiple positional inputs, a directory,
or a `.fractlist` instead create/append queue entries through `handleArgs()`
(`:877-915`). A `.fractlist` accepts non-comment lines matching:

```text
PATH.fract
PATH.fract STILL
PATH.fract KEYFRAME
PATH.fract FLIGHT
```

This grammar is defined by the regular expression in `queue.cpp:184-208`.
Directory expansion includes direct `*.fract` files only (`queue.cpp:216-235`).
The headless queue loops forever after it becomes empty
(`headless.cpp:123-155`). Queue stills are saved under the current
`default_image_path` with a filename based on the queued copy, and a canonical
`.fract` is also saved there (`render_queue.cpp:232-280`). `--output` has no queue
assignment in `ReadCLI()`.

### Standard input

```text
Get-Content -Raw SETTINGS.fract | mandelbulber2 --nogui -
"C:\path\scene.fract" | mandelbulber2 --nogui -
```

**Confirmed.** Positional `-` is replaced by all stdin text
(`command_line_interface.cpp:232-240`). `handleArgs()` first treats the resulting
string as a path; if it does not exist, `LoadFromString()` accepts it as complete
settings text (`:839-869`). Because `LoadFromString()` always returns true
(`settings.cpp:458-466`) and `Decode()` is ignored, nonexistent path text can be
misclassified as scene content. This requires a runtime regression test.

### Touch/update

```text
mandelbulber2 --touch SETTINGS.fract
```

**Confirmed.** On an existing file, this runs `LoadFromFile()`, ignores its and
`Decode()`'s results, calls `CreateText()`, calls `SaveToFile()` without checking
the result, and exits zero (`command_line_interface.cpp:846-860`). It is a
destructive migration/reserialization operation and must never be run on a source
template or used as the MCP validation decision.

### Voxel and netrender modes

```text
mandelbulber2 --voxel slice --output DIRECTORY SETTINGS.fract
mandelbulber2 --voxel ply --output DIRECTORY SETTINGS.fract
mandelbulber2 --server [--port N] SETTINGS.fract
mandelbulber2 --host HOST [--port N]
```

These paths exist in the parser and dispatch code, but they are explicitly outside
the MVP. `--host` enters `gApplication->exec()`
(`command_line_interface.cpp:398-407`); queue/server lifetime and the null global
application anomaly require real-executable testing.

## Output selection and files

**Confirmed.** For a still without `--output`, the base is
`default_image_path/<settings basename>` (`command_line_interface.cpp:387-393`).
The default format becomes `jpg` at `:333-337`. For an explicit output, the
headless path passes it to `ImageNameWithoutExtension()` and appends the selected
format (`headless.cpp:95-115`). `ImageNameWithoutExtension()` removes recognized
image suffixes (`jpg`, `jpeg`, `png`, `exr`, `tiff`, `tif`); an unrecognized suffix
remains part of the basename (`file_image.cpp:165-174`).

`SaveImage()` reads enabled channel settings and can create multiple channel files
or stereo `_left`/`_right` files (`files.cpp:254-328`). Those application settings
come from a per-user INI loaded before CLI processing (`main.cpp:157-172`). A
secure caller must isolate the application home/profile and verify every artifact,
not assume one output from the requested filename.

## Stdout, stderr, and logging

**Confirmed.** In the headless branch, `cErrorMessage::showMessage()` writes
warnings, errors, and informational messages to stdout
(`error_message.cpp:120-145`). Qt messages handled by `myMessageOutput()` are sent
to stderr only when `systemData.enableConsoleOutput` is true, and are also logged
(`system.cpp:447-485`). Progress, statistics, startup information, and the claimed
image path use stdout (`headless.cpp:117-119,280-320`; `system.cpp:190-242`).

`InitSystem()` creates/truncates the default log under the user's home before
`ReadCLI()` processes `--logfilepath` (`system.cpp:190-205`;
`command_line_interface.cpp:299-303`). Both streams and the selected log are
diagnostic inputs; none is a stable machine-readable protocol.

## Exit behavior

Explicit parser-related error values are declared in
`command_line_interface.hpp:59-87`:

| Value | Meaning |
|---:|---|
| `-10` | Invalid server port |
| `-11` | Invalid client port |
| `-12` | Queue initialization failure |
| `-13` | Settings-file load failure path |
| `-14` | Invalid resolution |
| `-15` | Invalid frames per keyframe |
| `-16` | Invalid image format |
| `-17` | Required settings not supplied |
| `-30` to `-33` | Flight frame/range errors |
| `-40` to `-43` | Keyframe frame/range errors |
| `-50`, `-51` | Voxel directory/format errors |
| `-60` | Invalid benchmark output directory |
| `-70` to `-72` | OpenCL unavailable/platform/device errors |

`QCommandLineParser::showHelp(code)` terminates with those codes. How a negative
code is surfaced by a particular Windows or POSIX process API is
**runtime-unverified**.

`main()` returns `73` when default-folder initialization fails and `-1` on a GUI
queue-construction failure (`main.cpp:125-130,204-214`). Otherwise its result is
initialized to zero; no-GUI modes never replace it with render/save status
(`main.cpp:241-254`). `--list`, help-only functions, `--touch`, and
`--never-delete`'s completed-animation branch explicitly exit zero.

**MCP rule:** a still succeeds only if the child starts, finishes before timeout,
and produces the expected regular, nonempty, valid image with the requested
dimensions inside the approved output root. Exit zero and `Image saved to:` are
recorded but never treated as sufficient.
