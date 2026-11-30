const assert = require("node:assert/strict");
const { statSync } = require("node:fs");
const { join } = require("node:path");
require("../js/level-test-content.js");
require("../js/level-test-bank.js");
require("../js/level-test-routing.js");

const { banks, levels, clips } = globalThis.LesichiAdaptiveBank;
const { plan, legacyQuestions, questionsPerSection } = globalThis.LesichiQuizRouting;

assert.deepEqual(banks.map(section => section.id), ["reading", "listening"]);
for (const bank of banks) {
  for (const [index, tier] of bank.tiers.entries()) {
    assert.equal(tier.length, questionsPerSection - index * 2);
    for (const question of tier) {
      assert.equal(question.level, levels[index]);
      assert.ok(question.prompt && question.explanation);
      assert.equal(new Set(question.options).size, 4);
      assert.ok(Number.isInteger(question.correct) && Boolean(question.options[question.correct]));
      assert.equal(Boolean(question.clip), bank.id === "listening");
      if (question.clip) assert.ok(Object.hasOwn(clips, question.clip));
    }
    if (bank.id === "listening") {
      for (let position = 0; position < tier.length; position += 2) {
        assert.equal(tier[position].clip, tier[position + 1].clip);
      }
    }
  }
}

function finish(pick) {
  const answers = {};
  for (let index = 0; index < questionsPerSection * banks.length; index += 1) {
    const journey = plan(answers);
    assert.equal(journey.questions.length, index + 1);
    const question = journey.questions[index];
    answers[question.id] = pick(question, index) ? question.correct : (question.correct + 1) % question.options.length;
  }
  const journey = plan(answers);
  assert.equal(new Set(journey.questions.map(question => question.id)).size, questionsPerSection * banks.length);
  return { ...journey, answers };
}

function levelsOf(journey, section = 0) {
  return journey.questions.slice(section * questionsPerSection, (section + 1) * questionsPerSection)
    .map(question => question.level);
}

const full = finish(() => true);
assert.deepEqual(levelsOf(full), levels.flatMap(level => [level, level]));
assert.deepEqual(levelsOf(full, 1), levelsOf(full));
assert.equal(full.result.band.label, "C2");
assert.equal(full.result.band.key, "advanced");
assert.equal(full.result.correct, 24);

const basics = finish(() => false);
assert.ok(basics.questions.every(question => question.level === "A1"));
assert.equal(basics.result.band.label, "A1");
assert.equal(basics.result.correct, 0);

const fallback = finish((question, index) => index >= 12 || question.level !== "B1");
assert.deepEqual(levelsOf(fallback), ["A1", "A1", "A2", "A2", "B1", "B1", "A2", "A2", "A2", "A2", "A2", "A2"]);
assert.deepEqual(fallback.result.breakdown.map(section => section.level), ["A2", "C2"]);
assert.equal(fallback.result.band.key, "beginner");

const secondChance = finish((question, index) => index !== 2);
assert.deepEqual(levelsOf(secondChance).slice(0, 8), ["A1", "A1", "A2", "A2", "A2", "A2", "B1", "B1"]);
assert.equal(secondChance.result.band.label, "C1");
const twoMisses = finish((question, index) => index !== 2 && index !== 5);
assert.equal(levelsOf(twoMisses)[6], "A1");

const revised = { ...full.answers, [full.questions[0].id]: (full.questions[0].correct + 1) % 4 };
const changed = plan(revised);
assert.equal(changed.questions.length, 3);
assert.equal(changed.questions[2].id, banks[0].tiers[0][2].id);
assert.equal(revised[full.questions[12].id], full.questions[12].correct);

const old = plan(Object.fromEntries(legacyQuestions.map(question => [question.id, question.correct])), true);
assert.equal(old.questions.length, 20);
assert.equal(old.result.band.label, "B2+");

let bytes = 0;
assert.equal(Object.keys(clips).length, 21);
for (const [name, clip] of Object.entries(clips)) {
  assert.ok(clip.label && clip.lines.length && clip.lines.every(line => line.length === 2 && line.every(Boolean)));
  assert.equal(banks[1].tiers.flat().filter(question => question.clip === name).length, 2);
  const file = statSync(join(__dirname, "..", "audio", "level-test", name + ".mp3"));
  assert.ok(file.isFile() && file.size > 20000, name);
  bytes += file.size;
}
assert.ok(bytes <= 3 * 1024 * 1024, `Listening audio weighs ${bytes} bytes`);
console.log("Level quiz routing, error recovery, legacy attempts and audio assets passed.");
