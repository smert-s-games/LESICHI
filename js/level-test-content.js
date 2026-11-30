(function () {
  "use strict";

  const clips = {
    "movies-warmup": "Tell me about a film or series you enjoyed. What happened in it, and why did you like it?",
    "travel-warmup": "Tell me about a place you have visited, or a place you would like to visit. What makes it interesting?",
    "tech-warmup": "Tell me about an app or device you use often. How does it help you, and what would you change about it?",
    listening: "We changed the plan for tonight. Meet me at the main entrance at half past seven. I will wait outside. What time should we meet, and where?",
    "movies-plan": "For our club evening, we could watch a film together or run a film quiz. Which would you choose and why? Ask me one question about your plan.",
    "travel-plan": "For our club outing, we could go on a walking tour or visit a museum. Which would you choose and why? Ask me one question about your plan.",
    "tech-plan": "For our club evening, we could try a new app together or host a debate about technology. Which would you choose and why? Ask me one question about your plan.",
    "movies-first": "The projector has stopped working. What could we do instead? Tell me one advantage and one drawback of your new plan.",
    "movies-second": "Half the group has never seen the film. How could we adapt the quiz? Tell me one advantage and one drawback of your new plan.",
    "travel-first": "It has just started raining heavily. What could we do instead? Tell me one advantage and one drawback of your new plan.",
    "travel-second": "The museum closes in ten minutes. What could we do instead? Tell me one advantage and one drawback of your new plan.",
    "tech-first": "The internet in the room has stopped working. What could we do instead? Tell me one advantage and one drawback of your new plan.",
    "tech-second": "Two people are nervous about speaking in a debate. How could we change the activity? Tell me one advantage and one drawback of your new plan.",
    "shared-change": "We have only thirty minutes before the room closes. How could we change the plan? Tell me one advantage and one drawback."
  };

  const themes = {
    movies: { label: "Кино", first: /\b(watch|screening|projector|cinema)\b/i, second: /\b(quiz|trivia|questions about the film)\b/i },
    travel: { label: "Путешествия", first: /\b(walk|walking|walk around|tour outside)\b/i, second: /\b(museum|gallery|exhibition)\b/i },
    tech: { label: "Технологии", first: /\b(app|application|software|download)\b/i, second: /\b(debate|discussion|discuss|argue)\b/i }
  };

  function branch(topic, reply) {
    const theme = themes[topic];
    const topicChoice = String(reply || "").split(/(?:\?|[.!]\s)/, 1)[0].split(/\bbecause\b/i, 1)[0];
    const first = theme.first.test(topicChoice);
    const second = theme.second.test(topicChoice);
    return first === second ? "shared-change" : topic + (first ? "-first" : "-second");
  }

  function tasks(topic, answers) {
    return [
      { title: "Расскажи о себе", instruction: "Дай ответ на английском. Добавь пример или объясни, почему ты так думаешь.", clip: topic + "-warmup" },
      { title: "Поймай детали на слух", instruction: "Послушай реплику. Назови голосом новое время и место встречи.", clip: "listening", audioOnly: true },
      { title: "Предложи план", instruction: "Выбери вариант, объясни свой выбор и задай Лесику один вопрос по ситуации.", clip: topic + "-plan" },
      { title: "Планы изменились", instruction: "Предложи новый вариант. Назови его плюс и минус.", clip: branch(topic, answers[2]) }
    ];
  }

  function score(answers) {
    const [warmup, listening, plan, adjustment] = answers.map(answer =>
      String(answer || "").toLowerCase().replace(/[’‘]/g, "'").trim()
    );
    const words = text => (text.match(/[a-z]+(?:'[a-z]+)?|\d+/g) || []).filter(word => !/^(?:um|uh|erm|hmm)$/.test(word));
    const time = /\b(?:7[:. ]30|07[:. ]30|19[:. ]30|seven thirty|half past (?:seven|7)|half an hour (?:after|past) seven|nineteen thirty)\b/.test(listening);
    const place = /\b(?:entrance|front door|front gate|main doors?)\b/.test(listening);
    const question = /\?|\b(?:what|when|where|why|which|who|how)\s+(?:can|could|do|does|did|is|are|should|would|will|many|much|long|time)\b|\b(?:can|could|shall|should|do|did|would|will|are|is)\s+(?:you|we|i|it|there|everyone)\b/.test(plan);
    const reasons = /\b(?:because|so that|that's why|since|for example|which means|in order to|this way)\b/;
    const contrast = /\b(?:but|although|however|on the other hand|whereas|downside|drawback|disadvantage|the problem is)\b/;
    const alternative = /\b(?:instead|another|change|adapt|switch|different|shorten|reschedule|move|skip|try|could|we can|i suggest|let's)\b/;
    const warmConnections = words(warmup).length >= 11 && (reasons.test(warmup) || /\b(?:and then|after|when|but|first|finally)\b/.test(warmup));
    const planned = words(plan).length >= 11 && (reasons.test(plan) || question);
    const adjusted = words(adjustment).length >= 11 && (alternative.test(adjustment) || reasons.test(adjustment) || contrast.test(adjustment));
    const tradeoff = contrast.test(adjustment) && (reasons.test(adjustment) || /\b(?:advantage|benefit|easier|better|cheaper|faster|help)\b/.test(adjustment));

    const confidence = words(warmup).length + words(plan).length + words(adjustment).length;
    const independent = planned && (adjusted || warmConnections) && (time || place || (adjusted && warmConnections));
    const extended = independent && time && place && question && warmConnections && adjusted && tradeoff &&
      words(adjustment).length >= 21 && confidence >= 62;

    const feedback = [
      { title: "На слух", text: time && place ? "Ты уловил время и место встречи."
        : (time || place) ? "Ты уловил одну деталь. На встрече пригодится привычка переспрашивать вторую."
        : "В ответе трудно было найти время и место. На встрече попробуй повторить услышанные детали вслух." },
      { title: "Диалог", text: question ? "Ты задал встречный вопрос и продолжил разговор."
        : "Попробуй добавлять к своему ответу один вопрос собеседнику." },
      { title: "Новый план", text: tradeoff && adjusted ? "Ты предложил вариант и объяснил его плюсы и минусы."
        : adjusted ? "Ты смог предложить вариант после изменения условий."
        : "При неожиданном уточнении попробуй начать с «We could … instead» и добавить причину." }
    ];

    if (extended) return { band: "B2+", key: "advanced", summary: "Попробуй группу с более свободными обсуждениями и разными точками зрения.", feedback };
    if (independent) return { band: "B1", key: "intermediate", summary: "Попробуй группу, где можно обсуждать знакомые темы, задавать вопросы и объяснять своё мнение.", feedback };
    return { band: "A1–A2", key: "beginner", summary: "Начни с группы, где есть короткие вопросы, простые темы и поддержка спикера.", feedback };
  }

  globalThis.LesichiSpeakingTest = { themes, clips, tasks, score };
})();
