import assert from "node:assert/strict";
import test from "node:test";
import { chapterProblem, chapterTimes, fitText, fullDescription, thumbnailOf } from "../src/upload.ts";

const scene = (id, seconds) => ({ id, seconds, narration: "", voice: null, media: null });
const project = {
  title: "One two three four five six seven", transition: "cut", captions: "none", aspect: "16:9", thumbnail: null,
  scenes: [scene("a", 12), scene("b", 15), scene("c", 20)],
  details: {
    title: "T", description: "About.", tags: [],
    chapters: [{ scene: "a", title: "Start" }, { scene: "b", title: "Middle" }, { scene: "c", title: "End" }],
  },
};

test("chapters follow the scenes when they move or go", () => {
  assert.equal(fullDescription(project), "About.\n\n0:00 Start\n0:12 Middle\n0:27 End");
  const moved = { ...project, scenes: [project.scenes[2], project.scenes[0]] };
  assert.deepEqual(chapterTimes(moved).map((c) => [c.title, c.at]), [["End", 0], ["Start", 20]]);
  assert.match(chapterProblem(chapterTimes(moved), 32), /three/);
});

test("a short chapter is pointed out", () => {
  assert.equal(chapterProblem(chapterTimes(project), 47), "");
  assert.match(chapterProblem(chapterTimes(project), 30), /"End" is under 10/);
});

test("times over an hour have hours", () => {
  const long = { ...project, scenes: [scene("a", 3660), scene("b", 15), scene("c", 20)] };
  assert.match(fullDescription(long), /0:00:00 Start\n1:01:00 Middle/);
});

test("thumbnail words fit their box", () => {
  const measure = (t, size) => t.length * size * 0.5;
  const { size, lines } = fitText("Coffee takes a whole year to grow", 600, 500, 1.1, 200, measure);
  assert.ok(lines.every((l) => measure(l, size) <= 600) && lines.length * size * 1.1 <= 500);
  assert.equal(lines.join(" "), "Coffee takes a whole year to grow");
  assert.equal(fitText("x".repeat(300), 600, 500, 1.1, 200, measure).size, 24);
});

test("a thumbnail starts from the title and the first picture", () => {
  assert.equal(thumbnailOf(project).text, "One two three four five six");
  const some = { ...project, scenes: [scene("a", 1), { ...scene("b", 1), media: {} }] };
  assert.equal(thumbnailOf(some).scene, "b");
});
