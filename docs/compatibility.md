# Mandelbulber MCP compatibility matrix

Status: **authoritative compatibility summary**
Last reconciled: **2026-07-21**

The server never assumes compatibility by version range. An exact adapter must
admit the executable version, source baseline, settings ceiling, platform, and
operation before it is exposed.

## Engine adapters

| Adapter | CLI version | Source | Platform | Profiles | Status |
| --- | --- | --- | --- | --- | --- |
| `mandelbulber-2.34-windows` | exact `2.34` | tag `2.34`, commit `109fd69ae62f81ef199575d201a7f381fa5a5744` | Windows x64 | preview | `verified` |
| Future 2.x adapter | exact version required | exact tag/commit required | Windows x64 | none until verified | `pending` |
| `mandelbulber-2.34-linux` | exact `2.34` | same source baseline | Linux x64 | none | `pending` |

The locally admitted Windows executable currently has SHA-256
`234cd82629f47909e2aaa3446f10c691a2cccb081dfc093c962f0129e9892779`.
That hash is machine/deployment evidence, not a universal package allowlist.

## Settings files

| Condition | Inspect | Clone | Patch/validate/render |
| --- | --- | --- | --- |
| Valid Mandelbulber header, version `<=2.34` | yes | trusted roots only | managed provenance only |
| Version newer than adapter ceiling | lexical report only where safe | no | no |
| Unknown parameter in unchanged trusted template | lexical report | yes after lexical limits | only if complete provenance and profile policy pass |
| Unknown or malformed out-of-band delta | report diagnostic | no | no |
| Runtime script, custom formula, frames, or keyframes | lexical detection | trusted template may be copied | default profile rejects |

`fract_validate` is a conservative MCP subset. Mandelbulber 2.34 has no
authoritative validation-only CLI.

## MCP contract compatibility

- The six 0.1 tools and their result envelope remain supported through 1.x.
- New output fields are additive and optional for older clients.
- Manifest v1 remains readable. Manifest v2 is created only after the 0.2
  migration ships.
- Old workspaces are upgraded only by explicit clone-and-replay into a new
  workspace.
- Unknown engine versions, manifest versions, descriptor catalogs, or capability
  profiles fail closed.

See [`implementation-plan.md`](implementation-plan.md) for adapter acceptance and
future-version gates.
