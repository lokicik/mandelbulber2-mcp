# Compatibility matrix

Last reconciled: **2026-08-09**
Server release: **0.11.0**

## Engine adapters

| Adapter | Platform | CLI identity | Settings ceiling | Source baseline | Status |
| --- | --- | --- | ---: | --- | --- |
| `mandelbulber-2.34-windows` | Windows x64 | exact `Mandelbulber 2.34` | 2.34 | tag `2.34`, commit `109fd69ae62f81ef199575d201a7f381fa5a5744` | implemented/verified |
| any other Mandelbulber version | any | none | none | none | unsupported; fails closed |
| Linux 2.34 | Linux | none | none | same source not sufficient | pending separate 1.5 adapter |

Compatibility is never inferred from a version range. A new adapter needs source review, catalog/fixtures, exact CLI/hash evidence, filesystem/process tests, and real render acceptance.

## Installed Windows evidence

| Item | Value |
| --- | --- |
| executable | administrator-configured; public APIs expose only an opaque path ID |
| local file/product version | `2.34.1.0` |
| admitted local SHA-256 | `234cd82629f47909e2aaa3446f10c691a2cccb081dfc093c962f0129e9892779` |
| native helper protocol | 1 |
| development helper SHA-256 | `65d1e0201cf25eb41fe530a92d1b5b39aad721264a8f9b02ff16b26622f7e7c7` |
| helper signing | development-unsigned; 1.0 blocked |
| local FFmpeg / FFprobe | `7.1-full_build-www.gyan.dev`; exact deployment hashes required for animation |

These hashes are deployment evidence for this machine, not universal Mandelbulber distribution hashes.

## Public contract compatibility

The original six tool names and shared result envelope are stable through `1.x`:

`mandelbulber_probe`, `fract_inspect`, `fract_clone`, `fract_patch_safe`, `fract_validate`, and `fract_render_preview`.

The current release registers 26 strict tools and three resource templates. Additions do not permit unknown fields or weaken the six stable inputs.

## Persistence compatibility

| Stored format | Read | Mutate | Upgrade |
| --- | --- | --- | --- |
| manifest v1 | yes | legacy-safe behavior only | explicit clone via `workspace_upgrade` |
| manifest v2/catalog v1 | yes | blocked with `WORKSPACE_UPGRADE_REQUIRED` | explicit clone to catalog v2 |
| manifest v2/catalog v2 | yes | current hash/revision policy | current |
| job record v1 | yes | recovery/status only | not rewritten in place |
| job record v2 | yes | current jobs/transactions/idempotency | current |
| animation job/transaction v1 | yes | current finite animation jobs/idempotency/recovery | current |

No workspace or job is silently rewritten during startup.

## Capability compatibility

| Capability | 2.34 Windows |
| --- | --- |
| fixed CPU PNG preview | verified |
| administrator-bounded CPU production still | implemented; policy/artifact path verified before the final host gate; restricted deployment blocked |
| camera, reviewed quality, lights/materials, curated formulas | verified real renders |
| 1–10 s camera/roll/light/material/Mandelbulb-power animation, H.264 MP4 | verified real 120-frame complex morph run; exact encoder/helper config required |
| longer animations/assets/voxel/GPU | not registered; future modules |
| netrender/scripts/custom formula source | blocked/excluded |
| GUI/common queue/arbitrary CLI | excluded |

See [implementation-plan.md](implementation-plan.md) for statuses and [unresolved-tests.md](unresolved-tests.md) for runtime evidence.
