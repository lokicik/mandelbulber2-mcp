> [!IMPORTANT]
> **Historical source evidence.** Source anchors and version-specific statements in this
> document describe the inspected 2.35-dev checkout. The supported runtime is the
> exact 2.34 adapter. The authoritative product status and any overriding version or
> runtime decisions are in [implementation-plan.md](implementation-plan.md).

# Mandelbulber 2.35-dev source map

## Investigation baseline

**Confirmed.** This investigation targets Git commit
`2a0026ea53c54bfaa5325329802d1ca90d61f24c`, described by Git as
`continuous-54-g2a0026ea5`. The application reports `2.35-dev`; the numeric
settings-file version is `2.35` (`mandelbulber2/mandelbulber2/src/system.hpp:38-39`,
`cSettings::cSettings()` in
`mandelbulber2/mandelbulber2/src/settings.cpp:58-68`). The upstream worktree was
clean when the investigation began.

Status labels used throughout the documentation:

- **Confirmed** means the behavior is directly established by the pinned source.
- **Inference** means the conclusion follows from the call graph or data flow but
  was not exercised with a real executable.
- **Runtime-unverified** means the source path is known but its observable process
  behavior must be tested with a built or installed executable.

## Startup, CLI, and process lifetime

| Source | Symbol | Responsibility |
|---|---|---|
| `mandelbulber2/mandelbulber2/src/main.cpp:65-254` | `main()` | Creates the Qt application object, initializes directories and global parameter containers, loads application settings, invokes `ReadCLI()` and `ProcessCLI()`, optionally enters the GUI event loop, and returns the process result. |
| `mandelbulber2/mandelbulber2/src/global_data.cpp:37` | `gApplication` | Defines the global `QApplication *` and initializes it to `nullptr`. |
| `mandelbulber2/mandelbulber2/src/command_line_interface.hpp:43-157` | `cCommandLineInterface`, `cliOperationalMode`, `cliErrors` | Declares CLI modes, explicit parser-error codes, parsed values, and handlers. |
| `mandelbulber2/mandelbulber2/src/command_line_interface.cpp:62-284` | `cCommandLineInterface::cCommandLineInterface()` | Registers every option and positional argument, processes argv, reads stdin for positional `-`, and derives initial no-GUI state. |
| `mandelbulber2/mandelbulber2/src/command_line_interface.cpp:288-396` | `ReadCLI()` | Loads scenes or queues, applies overrides, selects output/format/resolution, validates mode prerequisites, and chooses an operational mode. |
| `mandelbulber2/mandelbulber2/src/command_line_interface.cpp:398-445` | `ProcessCLI()` | Dispatches netrender, flight, keyframe, still, queue, or voxel work. |
| `mandelbulber2/mandelbulber2/src/command_line_interface.cpp:831-918` | `handleArgs()` | Distinguishes one scene/string input from directories, `.fractlist` files, or multiple queue entries. Implements `--touch`. |
| `mandelbulber2/mandelbulber2/src/command_line_interface.cpp:920-953` | `handleOverrideParameters()` | Splits `KEY=VALUE` overrides on `#` and recognizes `fractal<N>_KEY=VALUE`. |
| `mandelbulber2/mandelbulber2/src/command_line_interface.cpp:955-1013` | `handleResolution()`, `handleFpk()`, `handleImageFileFormat()` | Parses resolution, animation frames-per-keyframe, and output format. |
| `mandelbulber2/mandelbulber2/src/command_line_interface.cpp:1016-1153` | animation/start/end handlers | Verifies animation-frame presence and sets animation ranges. |

**Confirmed.** Only one executable target name is defined: `mandelbulber2`
(`mandelbulber2/mandelbulber2/cmake/CMakeLists.txt:89`,
`mandelbulber2/mandelbulber2/qmake/common.pri:70`,
`mandelbulber2/mandelbulber2/msvc/mandelbulber2.vcxproj:70`). OpenCL is a
conditional build feature, not a second source-confirmed executable name
(`cmake/CMakeLists.txt:132`, `qmake/common.pri:60`,
`msvc/mandelbulber2.vcxproj:72`). Package names or user-installed aliases may
differ, but that is runtime-unverified.

**Confirmed source anomaly; runtime-unverified consequence.** `main()` constructs
a plain `QCoreApplication` at `main.cpp:69`, passes the still-null global
`gApplication` to `cCommandLineInterface` at line 82, and in no-GUI mode assigns
the result of `qobject_cast<QApplication *>(gCoreApplication)` at lines 84-87.
Because the allocated dynamic type is `QCoreApplication`, that cast does not
produce a `QApplication`. Some headless paths later call
`gApplication->processEvents()`, including the queue at
`headless.cpp:127-151`. A real binary must be tested before claiming that every
headless mode starts reliably.

## Headless rendering, queues, and animations

| Source | Symbol | Responsibility |
|---|---|---|
| `mandelbulber2/mandelbulber2/src/headless.cpp:64-121` | `cHeadless::RenderStillImage()` | Allocates the output image, constructs a `cRenderJob`, executes it, selects the image saver, prints the claimed output path, and returns. |
| `mandelbulber2/mandelbulber2/src/render_job.cpp:131-222` | `cRenderJob::Init()` | Initializes render data and can return false, including on image-allocation failure. |
| `mandelbulber2/mandelbulber2/src/render_job.cpp:362-626` | `cRenderJob::Execute()` | Runs the selected CPU/OpenCL rendering path and returns a success boolean. |
| `mandelbulber2/mandelbulber2/src/files.cpp:254-328` | `SaveImage()` | Builds enabled image-channel configuration, handles stereo splitting, invokes the selected saver, and returns saved filenames. |
| `mandelbulber2/mandelbulber2/src/file_image.cpp:145-174` | `ImageChannelNames()`, `ImageFileType()`, `ImageNameWithoutExtension()` | Defines image channels, maps format strings, and normalizes output basenames/extensions. |
| `mandelbulber2/mandelbulber2/src/headless.cpp:123-155` | `cHeadless::RenderQueue()` | Renders the persistent common queue, then waits forever for more work. |
| `mandelbulber2/mandelbulber2/src/queue.cpp:146-257` | `cQueue::Append*()`, `Get()` | Copies queue inputs, parses `.fractlist`, expands directories, and decodes the next queued scene. |
| `mandelbulber2/mandelbulber2/src/queue.cpp:382-391` | `cQueue::ValidateEntry()` | Checks only `.fract` suffix and readable-file loading; it does not decode or semantically validate. |
| `mandelbulber2/mandelbulber2/src/render_queue.cpp:129-280` | `cRenderQueue::slotRenderQueue()`, `RenderStill()` | Decodes queue entries, invokes `cRenderJob`, saves images/settings, and removes successful items. |
| `mandelbulber2/mandelbulber2/src/headless.cpp:210-253` | `RenderFlightAnimation()`, `RenderKeyframeAnimation()` | Constructs the animation controller and synchronously calls its render slot. |
| `mandelbulber2/mandelbulber2/src/animation_flight.cpp:825-875` | `AllFramesAlreadyRendered()` | Handles completed-flight output and may prompt, purge, or exit under `--never-delete`. |
| `mandelbulber2/mandelbulber2/src/animation_keyframes.cpp:801-845` | `AllFramesAlreadyRendered()` | Keyframe counterpart to the flight behavior. |

**Confirmed.** `RenderStillImage()` discards the return values of both
`renderJob->Init()` and `renderJob->Execute()` at `headless.cpp:92-93`, discards
image-save results at lines 98-115, and unconditionally prints `Image saved to:`
at lines 117-119. `main()` initializes `result` to zero and does not enter an
event loop for no-GUI work (`main.cpp:241-254`). Exit zero and the success-looking
stdout line are therefore not proof that a usable file was produced.

## Settings and `.fract` handling

| Source | Symbol | Responsibility |
|---|---|---|
| `mandelbulber2/mandelbulber2/src/settings.hpp:52-120` | `cSettings` | Declares formats, load/decode/save methods, animation decoders, compatibility passes, and file-version state. |
| `mandelbulber2/mandelbulber2/src/settings.cpp:71-155` | `CreateText()` | Regenerates descriptions, main parameters, fractal sections, and animation sections. |
| `mandelbulber2/mandelbulber2/src/settings.cpp:157-297` | `CreateAnimationString()` | Serializes animation headers, morph metadata, and semicolon-separated frame rows. |
| `mandelbulber2/mandelbulber2/src/settings.cpp:299-311` | `CreateHeader()` | Emits the mandatory three-line Mandelbulber header. |
| `mandelbulber2/mandelbulber2/src/settings.cpp:314-378` | `CreateOneLine()` | Selects parameters by ownership/format and serializes bool, enum, scalar/vector/string, compressed formula code, and optional scripts. |
| `mandelbulber2/mandelbulber2/src/settings.cpp:395-413` | `SaveToFile()` | Writes the generated text and reports a boolean result. |
| `mandelbulber2/mandelbulber2/src/settings.cpp:423-466` | `LoadFromFile()`, `LoadFromString()` | Reads text and calculates a hash; loading text is not decoding or validation. |
| `mandelbulber2/mandelbulber2/src/settings.cpp:476-538` | `DecodeHeader()` | Checks the identifier, version, and declared format and rejects newer versions. |
| `mandelbulber2/mandelbulber2/src/settings.cpp:574-855` | `Decode()` | Resets containers, dispatches sections, counts line errors, decodes animations, registers defaults, and runs migrations. |
| `mandelbulber2/mandelbulber2/src/settings.cpp:887-1038` | `DecodeOneLine()` | Splits records, registers dynamic objects, resolves parameter type/enums, converts values, and stores scripts. |
| `mandelbulber2/mandelbulber2/src/settings.cpp:1041-1048` | `CheckSection()` | Recognizes exact bracketed section headers. |
| `mandelbulber2/mandelbulber2/src/settings.cpp:1051-1855` | compatibility and animation decoders | Implements name/value migrations, post-load migrations, material compatibility, animation CSV parsing, and locale normalization. |
| `mandelbulber2/mandelbulber2/src/old_settings.cpp:32-125` | `cOldSettings` | GUI-oriented importer for Mandelbulber v1.21 settings. |
| `mandelbulber2/mandelbulber2/src/render_window_menu.cpp:61-86` | `RenderWindow::slotImportOldSettings()` | Exposes the v1 importer through the GUI, not the investigated CLI load path. |

## Parameter registry and formula metadata

| Source | Symbol | Responsibility |
|---|---|---|
| `mandelbulber2/mandelbulber2/src/multi_val.hpp:41-105` | `enumVarType`, `cMultiVal` | Defines null, integer, double, string, vector3, vector4, RGB, and bool storage and string conversion. |
| `mandelbulber2/mandelbulber2/src/multi_val.cpp:87-128` | `cMultiVal::Store(QString)` | Converts textual values using locale, integer, vector, and hexadecimal RGB parsing. |
| `mandelbulber2/mandelbulber2/src/one_parameter.hpp:43-141` | parameter enums, `cOneParameter` | Holds actual/default/min/max values, ownership, morph type, container name, script, enum lookup, and limit state. |
| `mandelbulber2/mandelbulber2/src/one_parameter.cpp:53-187` | `Set()`, `LimitValue()`, enum conversion | Applies registered limits and maps enum names/numeric fallbacks. |
| `mandelbulber2/mandelbulber2/src/parameters.hpp:46-128` | `cParameterContainer` | Central map and API for adding, setting, getting, enumerating, resetting, and deleting parameters. |
| `mandelbulber2/mandelbulber2/src/parameters.cpp:487-493` | `GetListOfParameters()` | Returns a case-insensitively sorted name list. |
| `mandelbulber2/mandelbulber2/src/initparameters.cpp:55-747` | `InitParams()` | Registers main scene, camera, rendering, animation, file, OpenCL, UI, and application parameters. |
| `mandelbulber2/mandelbulber2/src/initparameters.cpp:750-1361` | `InitFractalParams()` | Registers the shared superset of formula/fractal-slot parameters and custom formula code. |
| `mandelbulber2/mandelbulber2/src/initparameters.cpp:1363-1511` | `InitPrimitiveParams()` | Dynamically registers a primitive instance's parameters. |
| `mandelbulber2/mandelbulber2/src/initparameters.cpp:1513-1902` | `InitMaterialParams()` | Dynamically registers a numbered material and marks gradient parameters. |
| `mandelbulber2/mandelbulber2/src/initparameters.cpp:1904 onward` | `InitLightParams()` | Dynamically registers a numbered light. |
| `mandelbulber2/mandelbulber2/src/fractal_enums.h:38` | `NUMBER_OF_FRACTALS` | Fixes the scene to nine fractal slots. |
| `mandelbulber2/mandelbulber2/formula/definition/abstract_fractal.h:73-124` | `cAbstractFractal` | Defines formula identity and distance-estimator/coloring metadata. |
| `mandelbulber2/mandelbulber2/formula/definition/all_fractal_list.cpp:39-48` | `newFractalList`, `DefineFractalList()` | Builds the available formula list; custom formula is conditional on OpenCL. |
| `mandelbulber2/mandelbulber2/formula/definition/fractal_mandelbulb.cpp:15-35` | `cFractalMandelbulb` | Example formula metadata and use of selected fields from the shared fractal structure. |

## Scripts, logging, and per-user state

| Source | Symbol | Responsibility |
|---|---|---|
| `mandelbulber2/mandelbulber2/src/scripts.cpp:50-291` | `EvaluateScript()`, `EvaluateParameter()`, `EvaluateAll()` | Substitutes parameter references and evaluates JavaScript with `QJSEngine`; logs script errors. |
| `mandelbulber2/mandelbulber2/src/interface.cpp:637-660` | `cInterface::StartRender()` | Evaluates all scripts before an interactive render. |
| `mandelbulber2/mandelbulber2/src/animation_keyframes.cpp:1099,2433` | animation script calls | Evaluates scripts during keyframe workflows. |
| `mandelbulber2/mandelbulber2/src/error_message.cpp:59-147` | `cErrorMessage::showMessage()` | Sends GUI warnings/errors to stderr but headless messages of all severities to stdout. |
| `mandelbulber2/mandelbulber2/src/system.cpp:447-488` | `myMessageOutput()` | Sends Qt info/debug/warning/critical messages to stderr when console output is enabled and appends them to the log. |
| `mandelbulber2/mandelbulber2/src/write_log.cpp:48-89` | `WriteLogCout()`, `WriteLog()` | Writes ordinary console messages and appends the application log subject to verbosity. |
| `mandelbulber2/mandelbulber2/src/system.cpp:80-84,190-228` | `InitSystem()` directory setup | Derives home/shared directories, truncates/creates the default log, detects CPU count, and chooses per-user data roots. |
| `mandelbulber2/mandelbulber2/src/main.cpp:157-172` | application-settings load | Loads a versioned per-user application settings file before CLI scene handling. |

**Confirmed.** Merely starting Mandelbulber can write a default log and create or
populate per-user directories before `--logfilepath` is processed. A standalone
server must run it with an isolated home/profile and controlled working directory;
otherwise a nominally read-only probe has host-side effects.

## Standalone MCP 0.11 implementation addendum

The tables above remain historical upstream 2.35-dev source evidence. The current
runtime target is the separately reviewed Mandelbulber 2.34 Windows adapter. These
standalone modules implement the finite video surface without calling
Mandelbulber's native animation or queue modes:

| MCP source | Symbol/responsibility |
|---|---|
| `src/animation-contracts.ts` | Strict 1–10 second, 6–12 FPS, even 64–512 pixel request and reviewed track schemas. |
| `src/animation-keyframes.ts` | Deterministic interpolation and byte-preserving per-frame camera/roll/light/material/Mandelbulb-power scene construction. |
| `src/animation-service.ts` | Persistent submit/status/cancel operations, idempotency, restart reconciliation, and terminal state handling. |
| `src/animation-runtime.ts` | SHA-256 binary admission, supervised CPU frame renders, PNG verification, fixed FFmpeg encoding, MP4 admission, and staging cleanup. |
| `src/animation-store.ts` | Versioned job records and crash-safe animation transaction persistence. |
| `src/mp4.ts` | ISO BMFF marker checks plus exact FFprobe codec, pixel format, dimensions, frame rate, frame count, duration, and size verification. |
| `src/manifest.ts`, `src/resource-service.ts` | Video artifact producer metadata and opaque, bounded, hash-checked MCP resource reads. |
| `scripts/real-complex-animation.mjs` | End-to-end stdio MCP acceptance harness for the verified 120-frame, 10-second render. |
