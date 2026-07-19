import assert from "node:assert/strict";
import test from "node:test";
import { applySafeEdits, FractError, parseFract, validateForMvp } from "../src/fract.js";

const scene = Buffer.from(
  "# Mandelbulber settings file\r\n# version 2.34\r\n# only modified parameters\r\n[main_parameters]\r\ndetail_level 2;\r\nimage_width 800;\r\nimage_height 600;\r\n[fractal_1]\r\npower 8;\r\n",
);

test("parses the header, sections, records, and byte spans", () => {
  const parsed = parseFract(scene);
  assert.equal(parsed.header.fileVersion, 2.34);
  assert.equal(parsed.header.format, "condensed");
  assert.equal(parsed.newline, "crlf");
  assert.deepEqual(parsed.sections.map((section) => section.name), ["main_parameters", "fractal_1"]);
  assert.equal(parsed.records[0]?.rawValue, "2");
  assert.deepEqual(parsed.duplicateKeys, []);
});

test("safe editing changes only the selected value bytes", () => {
  const result = applySafeEdits(parseFract(scene), [{ section: "main_parameters", name: "detail_level", value: 1 }]);
  assert.equal(result.bytes.toString(), scene.toString().replace("detail_level 2;", "detail_level 1;"));
  assert.deepEqual(result.edits, [{ section: "main_parameters", name: "detail_level", before: "2", after: "1" }]);
});

test("rejects malformed records, mixed newlines, duplicate patch targets, and scripts", () => {
  assert.throws(() => parseFract(Buffer.from("# Mandelbulber settings file\n# version 2.34\n# only modified parameters\n[main_parameters]\nbroken\n")), FractError);
  assert.throws(() => parseFract(Buffer.from("# Mandelbulber settings file\r\n# version 2.34\n# only modified parameters\r\n")), FractError);
  const duplicate = Buffer.from(scene.toString().replace("detail_level 2;", "detail_level 2;\r\ndetail_level 1;"));
  assert.throws(() => applySafeEdits(parseFract(duplicate), [{ section: "main_parameters", name: "detail_level", value: 1 }]), FractError);
  const scripted = Buffer.from(scene.toString().replace("detail_level 2;", "detail_level 2;2+2;"));
  assert.throws(() => applySafeEdits(parseFract(scripted), [{ section: "main_parameters", name: "detail_level", value: 1 }]), FractError);
});

test("MVP validation rejects animation sections and formula code", () => {
  const unsafe = Buffer.from(`${scene.toString()}[frames]\r\nframe;\r\n`);
  assert.equal(validateForMvp(parseFract(unsafe)).find((check) => check.name === "sections-allowed-for-still-preview")?.passed, false);
  const code = Buffer.from(scene.toString().replace("power 8;", "formula_code abc;"));
  assert.equal(validateForMvp(parseFract(code)).find((check) => check.name === "no-custom-formula-code")?.passed, false);
});
