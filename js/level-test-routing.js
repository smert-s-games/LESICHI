(function () {
  "use strict";

  const { sections, score: legacyScore } = globalThis.LesichiLevelTest;
  const { levels, banks } = globalThis.LesichiAdaptiveBank;
  const questionsPerSection = 12;

  const legacyQuestions = sections.flatMap((section, block) => section.questions.map((question, index) => ({
    ...question,
    id: "original-" + block + "-" + index,
    level: ["A1–A2", "B1", "B2+"][question.difficulty - 1]
  })));
  const allQuestions = new Map([
    ...legacyQuestions,
    ...banks.flatMap(bank => bank.tiers.flat())
  ].map(question => [question.id, question]));

  const beginner = "Попробуй встречи с короткими репликами, знакомыми темами и временем на ответ.";
  const intermediate = "Попробуй группу, где обсуждают повседневные темы, уточняют детали и объясняют своё мнение.";
  const advanced = "Попробуй группу со свободными обсуждениями, аргументами и разными точками зрения.";

  function plan(answers, legacy = false) {
    if (legacy) {
      const missing = legacyQuestions.findIndex(question => !Object.hasOwn(answers, question.id));
      const questions = missing < 0 ? legacyQuestions : legacyQuestions.slice(0, missing + 1);
      if (missing >= 0) return { questions };
      const result = legacyScore(legacyQuestions.map(question => answers[question.id]));
      return {
        questions,
        result: {
          ...result,
          breakdown: result.breakdown.map(section => ({
            ...section,
            level: ["A1–A2", "B1", "B2+"][section.level]
          }))
        }
      };
    }

    const questions = [];
    const breakdown = [];
    let recommended = levels.length - 1;
    let totalCorrect = 0;
    for (const bank of banks) {
      const used = levels.map(() => 0);
      let level = 0;
      let confirmed = 0;
      let locked = false;
      let right = 0;
      let wrong = 0;
      let correct = 0;

      // Decide after both questions so a listening clip is never split by a level change.
      for (let index = 0; index < questionsPerSection; index += 2) {
        const start = used[level];
        const pair = bank.tiers[level].slice(start, start + 2);
        used[level] += 2;
        for (const question of pair) {
          questions.push(question);
          if (!Object.hasOwn(answers, question.id)) return { questions };
          if (answers[question.id] === question.correct) {
            right += 1;
            correct += 1;
          } else {
            wrong += 1;
          }
        }
        if (locked) continue;
        if (wrong >= 2) {
          level = confirmed;
          locked = true;
        } else if (right >= 2) {
          confirmed = level;
          if (level < levels.length - 1) {
            level += 1;
            right = 0;
            wrong = 0;
          }
        }
      }

      recommended = Math.min(recommended, confirmed);
      totalCorrect += correct;
      breakdown.push({
        label: bank.label,
        total: questionsPerSection,
        correct,
        level: levels[confirmed]
      });
    }

    const key = recommended < 2 ? "beginner" : recommended === 2 ? "intermediate" : "advanced";
    const summary = { beginner, intermediate, advanced }[key];
    return {
      questions,
      result: { band: { label: levels[recommended], key, summary }, breakdown, correct: totalCorrect }
    };
  }

  globalThis.LesichiQuizRouting = { allQuestions, legacyQuestions, questionsPerSection, plan };
})();
