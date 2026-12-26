import assert from "node:assert/strict";
import test from "node:test";
import { canMove, choices, kinds } from "../src/pick.ts";

const clip = (url, seconds, kind = "video") => ({ id: url, kind, seconds, thumb: "", alt: "", credit: { url } });

test("clips that last the whole scene come first, then the longest", () => {
  const found = [clip("a", 4), clip("b", 12), clip("c", 6), clip("d", 9)];
  assert.deepEqual(choices(found, 8, new Set()).map((f) => f.id), ["b", "d", "c", "a"]);
  assert.deepEqual(choices(found, 8, new Set(["b", undefined])).map((f) => f.id), ["d", "c", "a"]);
});
test("photos keep the order of the search", () => {
  assert.deepEqual(choices([clip("a", 0, "image"), clip("b", 0, "image")], 8, new Set()).map((f) => f.id), ["a", "b"]);
});
test("only photos from a search are swapped for clips", () => {
  const credit = { url: "a" };
  assert.equal(canMove({ keyword: "sea", media: { kind: "image", credit } }), true);
  assert.equal(canMove({ keyword: "sea", media: { kind: "image", credit: null } }), false);
  assert.equal(canMove({ keyword: "sea", media: { kind: "video", credit } }), false);
  assert.equal(canMove({ keyword: " ", media: { kind: "image", credit } }), false);
  assert.equal(canMove({ keyword: "sea", media: null }), false);
});
test("a scene without a clip gets a photo, but a swap keeps the photo it has", () => {
  assert.deepEqual(kinds("video", false), ["video", "image"]);
  assert.deepEqual(kinds("image", false), ["image"]);
  assert.deepEqual(kinds("video", true), ["video"]);
});
