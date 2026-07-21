# Mandelbulber MCP compatibility matrix

Status: **authoritative compatibility summary**  
Last reconciled: **2026-07-21**  
Server release: **0.4.0**

The server never uses version ranges or a nearest-version fallback. An exact adapter must declare its CLI string, source commit/tag, settings ceiling, platform, catalog, operations, fixtures, and real-binary results.

## Engine adapters

| Adapter | CLI/source | Platform | Verified operations | Production readiness |
| --- | --- | --- | --- | --- |
| `mandelbulber-2.34-windows` | exact `Mandelbulber 2.34`; tag `2.34`; commit `109fd69ae62f81ef199575d201a7f381fa5a5744` | Windows x64 | probe, inspect/clone, three scalar edits, camera edit, static validation, synchronous still, persistent finite still | functionally verified; dedicated-account, privileged reparse-point, and crash-orphan gates remain |
| future Windows adapter | exact values required | Windows x64 | none | `pending` |
| `mandelbulber-2.34-linux` | same source baseline; separate binary evidence required | Linux x64 | none | `pending` |

The locally admitted executable has SHA-256 `234cd82629f47909e2aaa3446f10c691a2cccb081dfc093c962f0129e9892779`. This is evidence for the installed binary on this machine, not a universal official package allowlist.

## Capability/profile matrix

| Capability | preview | creative | production | advanced | restricted |
| --- | --- | --- | --- | --- | --- |
| Stable six tools | enabled | enabled | enabled | enabled | enabled |
| Template/workspace/schema/resources | enabled | enabled | enabled | enabled | enabled |
| Three reviewed typed scalar records | enabled | enabled | enabled | enabled | enabled |
| Semantic camera mutation | denied | enabled | enabled | enabled | enabled |
| Persistent finite CPU PNG jobs | denied | denied | enabled | enabled | enabled |
| Larger configurable production stills | no | no | pending | pending | pending |
| Lights/materials/formula stack | pending | pending | pending | pending | pending |
| Approved assets/animation/GPU/voxel | no | no | no | pending | pending |
| Netrender/trusted code-bearing templates | no | no | no | no | blocked-upstream |

Selecting a higher administrator ceiling does not register or enable a pending module.

## Settings-file compatibility

| Condition | Inspect | Clone | Mutate/validate/render |
| --- | --- | --- | --- |
| Valid v2 header with numeric version `<=2.34` | yes within lexical limits | trusted roots only | managed provenance and descriptor/profile policy only |
| Version newer than 2.34 | safe lexical rejection/report | no | no |
| Unknown record in unchanged trusted template | lexical metadata | clone permitted if static policy accepts template | never directly mutable; rendering may be rejected by the static subset |
| Unknown/malformed out-of-band delta | diagnostic | no | no |
| Scripts/custom formula/frames/keyframes | detected lexically | byte copy may be possible from trusted root | default/creative/production reject |
| Duplicate or scripted target record | inspect reports | byte copy | mutation rejects |

`fract_validate` remains an MCP `static-subset` result. Mandelbulber 2.34 has no authoritative validation-only CLI.

## Workspace compatibility

| Format | Read/status | Mutate | Upgrade |
| --- | --- | --- | --- |
| Manifest v1 | readable by compatible legacy paths | no new schema-driven mutation | explicit `workspace_upgrade` clones/replays into a new v2 workspace |
| Manifest v2/catalog v1 | current | hash/revision-gated while active | not needed |
| Unknown manifest/catalog | fail closed | fail closed | requires code and fixture review |

All new clones use manifest v2. The v2 manifest pins adapter/catalog, template/scene hashes, revisioned edits, lifecycle, and admitted artifacts. Its current `capabilityProfile: "preview"` is a format baseline, not authority to exceed the server's configured profile ceiling.

## MCP contract compatibility

- The original six tool names and shared envelope remain compatible through 1.x.
- Version 0.4 registers 20 tools; additions do not weaken the six stable contracts.
- Output evolution is additive. Inputs remain strict and reject unknown fields.
- Resources use versioned exact adapter/category values and opaque workspace/artifact IDs.
- Unknown engine, platform, adapter, manifest, catalog, profile, resource, or job record fails closed.
- Absolute host paths, raw argv/environment, scripts, custom code, and network endpoints are never compatibility escape hatches.

See [tool-reference.md](tool-reference.md) for exact current schemas and [implementation-plan.md](implementation-plan.md) for future adapter gates.
