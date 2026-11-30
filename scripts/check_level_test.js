const assert = require("node:assert/strict");
const { statSync } = require("node:fs");
const { join } = require("node:path");
require("../js/level-test-content.js");

const { sections, clips, score } = globalThis.LesichiLevelTest;
const questions = sections.flatMap(section => section.questions);

assert.deepEqual(sections.map(section => section.id), ["reading", "listening"]);
for (const section of sections) {
  assert.equal(section.questions.length, 10);
  assert.deepEqual([1, 2, 3].map(difficulty =>
    section.questions.filter(question => question.difficulty === difficulty).length
  ), [4, 3, 3]);
  for (const question of section.questions) {
    assert.ok(question.prompt && question.explanation);
    assert.equal(new Set(question.options).size, 4);
    assert.ok(Number.isInteger(question.correct) && Boolean(question.options[question.correct]));
    assert.equal(Boolean(question.clip), section.id === "listening");
    if (question.clip) assert.ok(Object.hasOwn(clips, question.clip));
  }
}

const correct = questions.map(question => question.correct);
const wrong = questions.map(question => (question.correct + 1) % question.options.length);
assert.equal(score(correct).band.key, "advanced");
assert.equal(score(correct).correct, 20);
assert.equal(score(wrong).band.key, "beginner");
assert.equal(score(wrong).correct, 0);

const intermediate = questions.map((question, index) => question.difficulty <= 2 ? correct[index] : wrong[index]);
assert.equal(score(intermediate).band.key, "intermediate");
assert.deepEqual(score(intermediate).breakdown.map(section => section.correct), [7, 7]);

const split = [...correct.slice(0, 10), ...wrong.slice(10)];
assert.deepEqual(score(split).breakdown.map(section => section.correct), [10, 0]);
assert.equal(score(split).band.key, "beginner");

let bytes = 0;
assert.equal(Object.keys(clips).length, 5);
for (const [name, clip] of Object.entries(clips)) {
  assert.ok(clip.label && clip.lines.length && clip.lines.every(line => line.length === 2 && line.every(Boolean)));
  const indexes = questions.flatMap((question, index) => question.clip === name ? [index] : []);
  assert.deepEqual(indexes, [indexes[0], indexes[0] + 1], name);
  const file = statSync(join(__dirname, "..", "audio", "level-test", name + ".mp3"));
  assert.ok(file.isFile() && file.size > 20000, name);
  bytes += file.size;
}
assert.ok(bytes <= 800 * 1024, `Listening audio weighs ${bytes} bytes`);
console.log("Level quiz questions, scoring and audio assets passed.");
