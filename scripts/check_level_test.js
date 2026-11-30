const assert = require("node:assert/strict");
const { statSync } = require("node:fs");
const { join } = require("node:path");
require("../js/level-test-content.js");

const { clips, tasks, score } = globalThis.LesichiSpeakingTest;
const choices = [
  ["movies", "We could watch a film", "I would pick the quiz"],
  ["travel", "I would take a walking tour", "Let's go to the museum"],
  ["tech", "Let's try an app", "I would choose the debate"]
];

for (const [topic, first, second] of choices) {
  for (const [reply, expected] of [[first, topic + "-first"], [second, topic + "-second"], ["I don't know", "shared-change"]]) {
    const steps = tasks(topic, ["", "", reply]);
    assert.equal(steps.length, 4);
    assert.ok(steps[1].audioOnly);
    assert.equal(steps[3].clip, expected);
    for (const step of steps) assert.ok(clips[step.clip], step.clip);
  }
}

assert.equal(score(["I like films", "Seven thirty, at the entrance", "Quiz", "Maybe another day"]).key, "beginner");
assert.equal(score([
  "I watched a comedy last Friday because I needed to relax.",
  "Meet at the main entrance.",
  "I would watch a film because everyone can talk about the story afterwards.",
  "We could do a quiz instead and give everyone some time to answer."
]).key, "intermediate");

const extended = [
  "Last weekend I watched a film about three friends who planned a trip together. I enjoyed it because the characters were believable and their final decision surprised me.",
  "Let's meet at the main entrance at half past seven.",
  "I would watch a film because everyone can take part and talk about it afterwards. Could we choose the film together before the meeting",
  "We could run a quiz instead because it encourages everyone to speak and share what they know. However, the downside is that quieter members might find it harder to answer quickly."
];
assert.equal(score(extended).key, "advanced");
assert.equal(score([extended[0], "At eight, at the entrance.", ...extended.slice(2)]).key, "intermediate");

let clipBytes = 0;
for (const name of Object.keys(clips)) {
  const file = statSync(join(__dirname, "..", "audio", "level-test", name + ".mp3"));
  assert.ok(file.isFile() && file.size > 0, name);
  clipBytes += file.size;
}
assert.ok(clipBytes <= 650 * 1024, `Test prompts weigh ${clipBytes} bytes`);
console.log("Speaking test branches, recommendations and prompt assets passed.");
