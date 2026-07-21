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

test("the initial catalog is source anchored and preserves upstream versus MCP bounds", () => {
  const descriptors = descriptorCatalog({ adapterId: ADAPTER_ID });
  assert.deepEqual(descriptors.map((descriptor) => descriptor.canonicalName), [
    "image_width", "image_height", "detail_level", "camera", "target", "camera_top",
    "camera_rotation", "camera_distance_to_target", "fov", "perspective_type",
  ]);
  for (const descriptor of descriptors) {
    assert.equal(descriptor.section, "main_parameters");
    assert.equal(descriptor.sourceAnchors[0]?.path, "mandelbulber2/src/initparameters.cpp");
    assert.equal(descriptor.mutability, descriptor.riskTier === "preview" ? "existing-unique-unscripted" : "semantic-camera-only");
    if (descriptor.mcpBounds !== null && descriptor.upstreamBounds !== null) {
      assert.ok(descriptor.mcpBounds.minimum >= descriptor.upstreamBounds.minimum);
      assert.ok(descriptor.mcpBounds.maximum <= descriptor.upstreamBounds.maximum);
    }
  }
  assert.deepEqual(
    descriptorCatalog({ adapterId: ADAPTER_ID, category: "render-quality" }).map((item) => item.canonicalName),
    ["detail_level"],
  );
  assert.equal(descriptorCatalog({ adapterId: ADAPTER_ID, category: "camera" }).length, 7);
});
