import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { explain } from "../src/api.ts";
import { begin, change } from "../src/history.ts";
import { captionLines, clock, credits, layout, voiceIsOld } from "../src/timing.ts";

const cases = JSON.parse(readFileSync(new URL("../../shared/timeline.json", import.meta.url), "utf8"));

cases.forEach(({ project, expect }, i) => {
  test(`the preview is timed like the export, case ${i + 1}`, () => {
    assert.deepEqual(layout(project), { spans: expect.spans, total: expect.total });
    const lines = captionLines(project);
    assert.deepEqual(lines.map((l) => l.words.map((w) => w.text)), expect.lines.map((l) => l.words.map((w) => w.text)));
    lines.forEach((line, n) => {
      assert.ok(Math.abs(line.start - expect.lines[n].start) < 1e-6);
      assert.ok(Math.abs(line.end - expect.lines[n].end) < 1e-6);
    });
  });
});

test("clock", () => {
  assert.equal(clock(59.6), "1:00");
  assert.equal(clock(59.96, true), "0:59.9");
  assert.equal(clock(65.25, true), "1:05.2");
});

test("a voice is old after the words or the speaker change", () => {
  const scene = { narration: "Hi  there", voice: { text: "Hi there", source: "made", speaker: "a", speed: 1 } };
  assert.equal(voiceIsOld(scene, { speaker: "a", speed: 1 }), false);
  assert.equal(voiceIsOld(scene, { speaker: "b", speed: 1 }), true);
  assert.equal(voiceIsOld({ ...scene, narration: "Hello" }, { speaker: "a", speed: 1 }), true);
  const mine = { ...scene, voice: { ...scene.voice, source: "recorded" } };
  assert.equal(voiceIsOld(mine, { speaker: "b", speed: 1 }), false);
});

test("credits list each photo once", () => {
  const media = { credit: { author: "A", source: "Flickr", license: "CC BY 2.0", url: "u" } };
  assert.equal(credits({ scenes: [{ media }, { media }, { media: null }] }), "Pictures\nA, Flickr, CC BY 2.0: u");
  assert.equal(credits({ scenes: [] }), "");
});

test("undo joins typing, and keeps pictures that arrived later", () => {
  let h = begin({ title: "a", scenes: [] });
  h = change(h, { type: "edit", make: (p) => ({ ...p, title: "ab" }), tag: "title", at: 100 });
  h = change(h, { type: "edit", make: (p) => ({ ...p, title: "abc" }), tag: "title", at: 200 });
  h = change(h, { type: "quiet", make: (p) => ({ ...p, scenes: ["photo"] }) });
  h = change(h, { type: "undo" });
  assert.deepEqual(h.now, { title: "a", scenes: ["photo"] });
  h = change(h, { type: "redo" });
  assert.equal(h.now.title, "abc");
});

test("server messages reach the person", () => {
  assert.equal(explain(400, { detail: "Too big." }), "Too big.");
  assert.equal(explain(422, { detail: [{ msg: "Bad shape." }] }), "Bad shape.");
  assert.match(explain(502, null), /not running/);
});
