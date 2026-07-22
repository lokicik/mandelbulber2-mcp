> [!IMPORTANT]
> **Historical source evidence.** Source anchors and version-specific statements in this
> document describe the inspected 2.35-dev checkout. The supported runtime is the
> exact 2.34 adapter. The authoritative product status and any overriding version or
> runtime decisions are in [implementation-plan.md](implementation-plan.md).

# Mandelbulber parameter system

Current implementation note (2026-07-22): candidate extraction plus human review now produces the checked-in 2.34 catalog v2 with 58 descriptors. The catalog—not runtime introspection—is policy authority; unsupported parameters remain inspect-only.

This document describes the pinned Mandelbulber `2.35-dev` source at commit
`2a0026ea53c54bfaa5325329802d1ca90d61f24c`.

## Central registry

**Confirmed.** Mandelbulber has a central parameter registry.
`cParameterContainer` owns a `QMap<QString, cOneParameter>` and exposes typed
registration, mutation, lookup, reset, enumeration, deletion, scripts, and
metadata access (`mandelbulber2/mandelbulber2/src/parameters.hpp:46-128`). `main()`
creates one global main container and a `cFractalContainer` containing nine
fractal parameter containers, then calls `InitParams()` and `InitFractalParams()`
for each slot (`src/main.cpp:133-152`; `src/fractal_enums.h:38`).

`cOneParameter` carries:

- actual, default, minimum, and maximum `cMultiVal` values;
- value type;
- parameter ownership;
- animation morph type;
- original container name;
- optional JavaScript text;
- optional enumeration lookup;
- gradient and empty-state markers;
- a private `limitsDefined` flag.

These fields and accessors are in `one_parameter.hpp:78-141`. Limit application
and enum conversion are in `one_parameter.cpp:53-187`.

## Types and ownership

`enumVarType` defines these storage types (`multi_val.hpp:41-53`):

| Value | Meaning |
|---|---|
| `typeNull` | No registered type/unknown parameter |
| `typeInt` | Integer |
| `typeDouble` | Floating point |
| `typeString` | String |
| `typeVector3` | Three doubles |
| `typeVector4` | Four doubles |
| `typeRgb` | Three 16-bit color components |
| `typeBool` | Boolean stored through integer state |

`enumParameterType` defines persistence/ownership behavior
(`one_parameter.hpp:43-51`):

| Value | Meaning in `cSettings::CreateOneLine()` |
|---|---|
| `paramStandard` | Included in normal full/condensed scene settings. |
| `paramApp` | Included in application settings, or selectively added to another format. |
| `paramNoSave` | Not emitted by the ordinary serializer. |
| `paramOnlyForNet` | Included with standard parameters only in netrender format. |

The selection is implemented in `settings.cpp:314-337`.

`enumMorphType` defines animation interpolation metadata including none, linear,
angle-aware linear, Catmull-Rom, Akima, cubic, and Steffen variants
(`one_parameter.hpp:53-66`). `CreateAnimationString()` serializes this metadata for
animated parameters (`settings.cpp:157-297`).

## Registration API and validation

`cParameterContainer::addParam()` has overloads for:

- default only, with morph type, ownership, and optional enum lookup;
- default plus minimum and maximum;
- indexed names for repeated slots;
- indexed names with limits.

The declarations are in `parameters.hpp:60-72`; implementations instantiate a
`cOneParameter`, set the metadata, and add it to the map in
`parameters.cpp:61-181`.

**Confirmed.** Registered integer and double limits are enforced by silently
clamping actual values in `cOneParameter::LimitValue()`
(`one_parameter.cpp:113-155`). RGB is always clamped to `0..65535`. Strings,
vectors, and booleans have no generic range enforcement there. Enum membership is
not strict: an unknown symbolic value falls back to integer parsing, and a failed
parse yields index zero after a log line (`one_parameter.cpp:171-187`).

The existence of limits is stored in private `limitsDefined`
(`one_parameter.hpp:128-141`). `GetMultiVal(valueMin/valueMax)` is public, but
there is no public `HasLimits()` accessor. A consumer cannot reliably distinguish
“no limits” from default/empty min and max values without changing or parsing the
implementation.

## Main categories

All main registrations are in `InitParams()`
(`initparameters.cpp:55-747`). The important category boundaries and examples are:

### Image dimensions and image configuration

- `image_width`: default `800`, range `5..65535`.
- `image_height`: default `600`, range `5..65535`.
- tiling and antialiasing follow in the same block.

Source: `initparameters.cpp:61-72`.

Application-level channel enablement, quality, postfixes, JPEG quality, stereo
splitting, and optional channel behavior are registered at
`initparameters.cpp:640-701`. `SaveImage()` reads those values when choosing
actual artifacts (`files.cpp:254-328`). These defaults can be replaced by the
per-user application settings file loaded at startup (`main.cpp:157-172`).

### Animation

Flight ranges, speed, movement, image type, and output directory are registered at
`initparameters.cpp:74-92`. Keyframe frames-per-keyframe, frame rate, ranges,
image type, output directory, collision threshold, and loop behavior are at
`:94-110`. Several have bounds; output directories are strings.

Animation table membership and morph modes live in `cAnimationFrames` and
`cKeyframes`, not solely in `InitParams`; serialization/loading is in
`cSettings::CreateAnimationString()`, `DecodeFramesHeader()`, and
`DecodeFramesLine()` (`settings.cpp:157-297,1554-1847`).

### Camera

`camera`, `target`, `camera_top`, `camera_rotation`,
`camera_distance_to_target`, `fov`, `perspective_type`, and sweet-spot angles are
registered at `initparameters.cpp:112-125`. `perspective_type` demonstrates a
symbolic enum lookup: `three_point`, `fish_eye`, `equirectangular`, and
`fish_eye_cut`.

### Formula selection and transforms

The main container owns indexed formula IDs, iteration counts, enablement,
weights, Julia values, constant factors, transforms, material IDs, and per-formula
iteration ranges (`initparameters.cpp:127-172`). Formula IDs themselves are
integers based on `fractal::enumFractalFormula`, not a registered string lookup in
these calls.

### General rendering and fractal engine

General Julia state, maximum iterations (`N`), detail level, distance-estimator
thresholds, and related engine settings begin at `initparameters.cpp:174`.
`detail_level` is registered as a double with default `1.0` and range
`1e-8..1e8` at line 180. Lighting, fog, backgrounds, stereo, Monte Carlo,
post-processing, paths, and many other render settings continue through
`InitParams()`.

### CPU, OpenCL, and logging application state

`limit_CPU_cores` is a `paramApp` integer whose default and maximum are derived
from `get_cpu_count()` (`initparameters.cpp:632`). Logging and OpenCL application
settings are registered at `:699-717`. `InitSystem()` sets
`systemData.numberOfThreads` directly to detected CPU count before CLI overrides
(`system.cpp:207-212`); the direct headless still path does not copy an overridden
`limit_CPU_cores` into that field. OS-level process/resource controls are therefore
needed for the MVP.

## Materials, lights, and primitives

These categories are dynamic rather than fully instantiated at startup.

- `InitPrimitiveParams()` registers names derived from a primitive type and index
  (`initparameters.cpp:1363-1511`).
- `InitMaterialParams(materialId)` derives names through `cMaterial::Name()` and
  registers texture paths, color/gradient, shading, reflectance, transparency,
  displacement, and related values (`initparameters.cpp:1513-1902`).
- `InitLightParams(lightId)` registers numbered light position, intensity, color,
  visibility, projection, and related values (`initparameters.cpp:1904 onward`).

During `.fract` decoding, an unknown `primitive_*`, `matN_*`, or `lightN_*` name
can trigger the corresponding registrar if its object/suffix is recognized
(`settings.cpp:907-968`). Unknown material or light suffixes are rejected.

The `--list` implementation calls only `InitMaterialParams(1)` before listing the
main container (`command_line_interface.cpp:613-638`). It therefore includes one
material's names but is not a complete enumeration of all dynamically possible
numbered objects.

## Fractal and formula-specific parameters

`InitFractalParams()` registers a large shared superset in every one of the nine
fractal containers (`initparameters.cpp:750-1361`). Examples at its start include
`power`, angle offsets, and numerous lookup lists (`:754-770`). Custom OpenCL
formula source is stored as the `formula_code` string at `:1350-1358`.

Formula implementations derive from `cAbstractFractal`. Each class records:

- UI and internal names;
- numeric formula ID;
- distance-estimator type/function;
- C-pixel behavior;
- default bailout;
- analytic and coloring functions.

Source: `formula/definition/abstract_fractal.h:73-124`. The formula list is built
by `DefineFractalList()` (`formula/definition/all_fractal_list.cpp:39 onward`),
with the custom formula conditional on `USE_OPENCL` at lines 45-48. For example,
`cFractalMandelbulb` defines metadata and reads selected fields such as
`fractal->bulb.power` in
`formula/definition/fractal_mandelbulb.cpp:15-35`.

**Confirmed limitation.** The registry does not attach a formula identifier or
“applicable formulas” set to each `cOneParameter`. Formula classes read fields
from the compiled `sFractal` structure, while the shared registry contains the
superset. UI files and implementation field access imply which controls belong to
a formula, but there is no single source-level mapping suitable as a complete,
machine-readable formula schema.

## Runtime scripts and overrides

Parameter scripts are serialized on individual records and evaluated through a
fresh `QJSEngine` (`scripts.cpp:50-67`). Script text can reference quoted main or
fractal parameter names; `EvaluateParameter()` substitutes their current values,
adds `Math.` prefixes for supported functions, and recursively evaluates
dependencies (`scripts.cpp:69-258`). There is no execution-time limit in this
code, so an untrusted script can cause unbounded computation. Scripts are excluded
from the MVP.

CLI overrides are not a schema API. `handleOverrideParameters()` accepts textual
assignments and calls the same container `Set()` path
(`command_line_interface.cpp:920-953`). It does not return per-key success,
does not reject unknown names at CLI level, and does not report coercion or
clamping. The dedicated `--res` parser is safer for preview dimensions because it
has explicit syntax checks, although the server must enforce much smaller limits.

## Schema extraction feasibility

### What can be extracted

**Confirmed.** A helper built against this exact source could initialize the
containers and use public methods to enumerate:

- name and container;
- actual and default value;
- value type;
- ownership type;
- morph type;
- enum lookup;
- script/gradient state;
- raw min/max storage.

The relevant public API is in `parameters.hpp:74-113` and
`one_parameter.hpp:83-125`.

The CLI's existing `--list` provides only sorted `name=default` lines for main
parameters and fractal slot 1 (`command_line_interface.cpp:613-638`). It omits
types, limits, enum lists, ownership, morph metadata, dynamic multiplicity, and
formula applicability.

### Why a complete automatic schema is not currently available

1. `limitsDefined` has no public accessor.
2. Some defaults and maxima depend on CPU count, directories, fonts, and other
   runtime environment state (`initparameters.cpp:621-632`).
3. Materials, lights, and primitives are instantiated dynamically from IDs found
   in a scene.
4. The fractal registry is a superset without per-formula ownership.
5. Formula availability changes with `USE_OPENCL`.
6. Animation tables add scene-specific parameter membership and morph metadata.
7. `.fract` compatibility code accepts historic aliases not present in the
   current registry.

### Conclusion

**Confirmed/inference.** Partial schema extraction is feasible for a pinned build;
a stable, complete public schema is not. Parsing `addParam()` source calls would
also be brittle because of loops, generated names, dynamic defaults, and helper
functions. The MVP should use a small reviewed allowlist. The preferred long-term
solution is a versioned upstream CLI/API operation that emits registry metadata,
dynamic-object templates, formula applicability, and explicit limit presence in a
machine-readable format.
