import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { test } from "node:test";

test("README screenshots have descriptions and point to image files", () => {
  const readme = new URL("../README.md", import.meta.url);
  const markdown = readFileSync(readme, "utf8");
  const images = [...markdown.matchAll(/!\[([^\]]*)\]\((docs\/screenshots\/[^)]+)\)/g)];
  assert.ok(images.length, "No README screenshots found");
  for (const [, description, path] of images) {
    assert.ok(description.trim(), path + " needs alt text");
    const file = new URL(path, readme);
    assert.ok(statSync(file).isFile(), path);
    const bytes = readFileSync(file);
    assert.ok(
      bytes.subarray(0, 8).toString("hex") === "89504e470d0a1a0a" ||
        bytes.subarray(0, 3).toString("hex") === "ffd8ff",
      path + " must contain a PNG or JPEG",
    );
  }
});
