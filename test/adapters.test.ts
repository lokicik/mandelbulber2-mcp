import assert from "node:assert/strict";
import test from "node:test";
import {
  ADAPTER_ID,
  CATALOG_VERSION,
  ENGINE_ADAPTERS,
  MANDELBULBER_234_WINDOWS_ADAPTER,
  descriptorCatalog,
  getAdapter,
} from "../src/adapters.js";

test("the adapter registry admits one exact reviewed 2.34 Windows adapter", () => {
  assert.equal(ENGINE_ADAPTERS.length, 1);
  assert.equal(getAdapter(ADAPTER_ID), MANDELBULBER_234_WINDOWS_ADAPTER);
  assert.equal(MANDELBULBER_234_WINDOWS_ADAPTER.cliVersion, "2.34");
  assert.equal(MANDELBULBER_234_WINDOWS_ADAPTER.sourceCommit, "109fd69ae62f81ef199575d201a7f381fa5a5744");
  assert.equal(MANDELBULBER_234_WINDOWS_ADAPTER.catalogVersion, CATALOG_VERSION);
  assert.throws(() => getAdapter("2.34"), /POLICY_UNSUPPORTED_CAPABILITY/);
});

test("catalog v2 is reviewed, source anchored, and preserves upstream versus MCP bounds", () => {
  const descriptors = descriptorCatalog({ adapterId: ADAPTER_ID });
  assert.equal(CATALOG_VERSION, 2);
  assert.ok(descriptors.length >= 50);
  assert.deepEqual(descriptorCatalog({ adapterId: ADAPTER_ID, category: "render-quality" }).map((item) => item.canonicalName), [
    "detail_level", "DE_factor", "ambient_occlusion_quality", "ambient_occlusion_enabled",
    "raytraced_reflections", "reflections_max",
  ]);
  assert.equal(descriptorCatalog({ adapterId: ADAPTER_ID, category: "camera" }).length, 7);
  assert.equal(descriptorCatalog({ adapterId: ADAPTER_ID, category: "light" }).length, 25);
  assert.equal(descriptorCatalog({ adapterId: ADAPTER_ID, category: "material" }).length, 16);
  assert.deepEqual(descriptorCatalog({ adapterId: ADAPTER_ID, formula: "mandelbox", category: "formula-parameter" }), []);
  assert.equal(descriptorCatalog({ adapterId: ADAPTER_ID, formula: "mandelbulb", category: "formula-parameter" })[0]?.canonicalName, "power");
  for (const descriptor of descriptors) {
    assert.ok(descriptor.realRenderEvidenceIds.length > 0);
    assert.ok(descriptor.sourceAnchors[0]?.path.startsWith("mandelbulber2/"));
    if (descriptor.mcpBounds !== null && descriptor.upstreamBounds !== null) {
      assert.ok(descriptor.mcpBounds.minimum >= descriptor.upstreamBounds.minimum);
      assert.ok(descriptor.mcpBounds.maximum <= descriptor.upstreamBounds.maximum);
    }
  }
});