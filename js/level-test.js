(function () {
  "use strict";

  const { sections } = window.LesichiLevelTest;
  const { clips } = window.LesichiAdaptiveBank;
  const { allQuestions, legacyQuestions, questionsPerSection, plan } = window.LesichiQuizRouting;
  const byId = id => document.getElementById(id);
  const intro = byId("quiz-intro");
  const stage = byId("quiz-stage");
  const result = byId("quiz-result");
  const prompt = byId("quiz-prompt");
  const next = byId("quiz-next");
  const back = byId("quiz-back");
  const context = byId("quiz-context");
  const choices = byId("quiz-choices");
  const options = byId("quiz-options");
  const start = byId("quiz-start");
  const audio = byId("quiz-audio");
  const audioProgress = byId("quiz-audio-progress");
  const audioStatus = byId("quiz-audio-status");
  const player = byId("quiz-player");
  const play = byId("quiz-play");
  const meme = byId("quiz-meme");
  const memeImage = byId("quiz-meme-image");
  const readingOnly = byId("quiz-reading-only");
  const resumeAudio = byId("quiz-resume-audio");
  const resultNote = byId("quiz-result-note");
  const fullResultNote = resultNote.textContent;
  let partial = false;
  const storageKey = "lesichi-level-quiz-v3";

  const memes = {
    reading: [
      ["quiz-lesich-question.webp", "Когда фраза знакомая, а варианты — слишком убедительные", "peach"],
      ["quiz-lesich-focus.webp", "Лесич подключил все вкладки мозга", "lilac"],
      ["quiz-lesich-coffee.webp", "Уже почти понял текст. Теперь можно прочитать вопрос", "peach"]
    ],
    listening: [
      ["lesich-study.webp", "Когда услышал знакомое слово и дальше всё стало понятно", "lilac"],
      ["quiz-lesich-listening.webp", "На аудировании Лесич включает уши на полную", "peach"],
      ["quiz-lesich-replay.webp", "Когда переслушал и понял, о чём они спорили", "lilac"]
    ]
  };

  function emptyProgress() {
    return { index: 0, answers: {}, heard: [], complete: false, legacy: false };
  }

  function restore() {
    try {
      const current = sessionStorage.getItem(storageKey);
      let saved = JSON.parse(current);
      if (!current) {
        const previous = JSON.parse(sessionStorage.getItem("lesichi-level-quiz-v2"));
        if (previous?.answers?.length && Array.isArray(previous.answers)) {
          const answers = Object.fromEntries(previous.answers.slice(0, legacyQuestions.length)
            .map((answer, index) => [legacyQuestions[index].id, answer]));
          saved = { ...previous, legacy: true, answers };
        }
      }
      if (!saved?.answers || typeof saved.answers !== "object") return emptyProgress();
      const answers = Object.fromEntries(Object.entries(saved.answers).filter(([id, value]) => {
        const question = allQuestions.get(id);
        return question && Number.isInteger(value) && value >= 0 && value < question.options.length;
      }));
      const legacy = saved.legacy === true;
      const restored = plan(answers, legacy);
      return {
        index: Number.isInteger(saved.index) ? Math.min(Math.max(0, saved.index), restored.questions.length - 1) : 0,
        answers,
        heard: Array.isArray(saved.heard) ? saved.heard.filter(clip => typeof clip === "string" && Object.hasOwn(clips, clip)) : [],
        complete: saved.complete === true && Boolean(restored.result),
        legacy
      };
    } catch { /* The test can also run without session storage. */ }
    return emptyProgress();
  }

  let state = restore();
  let journey = plan(state.answers, state.legacy);
  let loadedClip;
  let playAttempt = 0;
  const mapButtons = [];

  function sectionSize() {
    return state.legacy ? sections[0].questions.length : questionsPerSection;
  }

  function answeredCount() {
    return journey.questions.filter(question => Object.hasOwn(state.answers, question.id)).length;
  }

  function save() {
    try { sessionStorage.setItem(storageKey, JSON.stringify(state)); }
    catch { /* The in-memory attempt remains available. */ }
  }

  function show(panel, heading) {
    for (const element of [intro, stage, result]) element.hidden = element !== panel;
    if (heading) {
      heading.focus({ preventScroll: true });
      byId("main").scrollIntoView();
    }
  }

  function showIntro(focus) {
    stopAudio();
    const resolved = answeredCount();
    const total = sectionSize() * sections.length;
    byId("quiz-meta").textContent = state.legacy ? "20 заданий · около 10 минут" : "24 задания · около 10–12 минут";
    byId("quiz-start-label").textContent = resolved ? "Продолжить тест" : "Начать тест";
    byId("quiz-resume").textContent = resolved
      ? "Сохранено " + resolved + " из " + total + " ответов."
      : "Для аудирования понадобится звук.";
    show(intro, focus ? byId("quiz-title") : null);
  }

  function buildMap() {
    const groups = byId("quiz-map-steps");
    groups.replaceChildren();
    mapButtons.length = 0;
    const length = sectionSize();
    byId("quiz-progress").max = length * sections.length;
    for (const section of sections) {
      const title = document.createElement("h2");
      title.textContent = section.label;
      const grid = document.createElement("div");
      grid.className = "quiz-map-grid";
      for (let step = 0; step < length; step += 1) {
        const index = mapButtons.length;
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = index + 1;
        button.addEventListener("click", () => showQuestion(index));
        grid.append(button);
        mapButtons.push(button);
      }
      groups.append(title, grid);
    }
  }

  function updateControls() {
    const { id, clip } = journey.questions[state.index];
    options.disabled = Boolean(clip && !state.heard.includes(clip));
    next.disabled = options.disabled || !Object.hasOwn(state.answers, id);
    back.disabled = state.index === 0;
    byId("quiz-progress").value = answeredCount();
    mapButtons.forEach((button, index) => {
      const question = journey.questions[index];
      const answered = Boolean(question && Object.hasOwn(state.answers, question.id));
      button.dataset.answered = String(answered);
      button.disabled = !question;
      button.setAttribute("aria-label", "Задание " + (index + 1) + (answered ? ", есть ответ" : ""));
      if (index === state.index) button.setAttribute("aria-current", "step");
      else button.removeAttribute("aria-current");
    });
  }

  function stopAudio() {
    playAttempt += 1;
    audio.pause();
    if (audio.readyState) audio.currentTime = 0;
  }

  function updatePlayer() {
    const { clip } = journey.questions[state.index];
    const current = loadedClip === clip;
    const playing = current && !audio.paused && !audio.ended;
    const action = playing ? "Пауза" : state.heard.includes(clip) ? "Послушать ещё раз" : "Послушать аудио";
    play.setAttribute("aria-label", action);
    play.firstElementChild.textContent = playing ? "Ⅱ" : "▶";
    audioProgress.max = current && Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : 1;
    audioProgress.value = current ? audio.currentTime : 0;
  }

  function showQuestion(index) {
    const question = journey.questions[index];
    if (!question) return;
    stopAudio();
    state.index = index;
    save();
    const { clip } = question;
    const total = sectionSize() * sections.length;
    byId("quiz-step").textContent = "Задание " + (index + 1) + " из " + total + " · " +
      (clip ? "Аудирование" : question.type);
    prompt.textContent = question.prompt;
    context.hidden = !question.context;
    context.textContent = question.context || "";
    next.textContent = index === total - 1 ? "Узнать результат" : "Дальше";
    choices.replaceChildren(...question.options.map((text, option) => {
      const label = document.createElement("label");
      label.className = "quiz-choice";
      const radio = document.createElement("input");
      radio.type = "radio";
      radio.name = "answer";
      radio.value = option;
      radio.checked = state.answers[question.id] === option;
      label.append(radio, text);
      return label;
    }));
    player.hidden = !clip;
    readingOnly.hidden = !clip;
    if (clip) {
      byId("quiz-audio-title").textContent = clips[clip].label;
      audioStatus.textContent = state.heard.includes(clip)
        ? "Можно прослушать ещё раз."
        : "Дослушай запись, чтобы выбрать ответ.";
      updatePlayer();
    }
    const [image, caption, tone] = memes[clip ? "listening" : "reading"][question.difficulty - 1];
    memeImage.src = "image/stickers/" + image;
    byId("quiz-meme-text").textContent = caption;
    meme.dataset.tone = tone;
    updateControls();
    show(stage, prompt);
  }

  function renderReview(errorsOnly) {
    const errorsButton = byId("quiz-errors");
    const allButton = byId("quiz-all");
    const reviewed = partial ? journey.questions.slice(0, sectionSize()) : journey.questions;
    const mistakes = reviewed.filter(question => state.answers[question.id] !== question.correct).length;
    errorsButton.textContent = "С ошибками (" + mistakes + ")";
    allButton.textContent = "Все задания (" + reviewed.length + ")";
    for (const [button, selected] of [[errorsButton, errorsOnly], [allButton, !errorsOnly]]) {
      button.classList.toggle("on", selected);
      button.setAttribute("aria-pressed", String(selected));
    }
    byId("quiz-review-note").textContent = errorsOnly && !mistakes ? "Все ответы верные." : "";
    const included = new Set();
    byId("quiz-review-list").replaceChildren(...reviewed.flatMap((question, index) => {
      const selected = state.answers[question.id];
      const correct = selected === question.correct;
      if (errorsOnly && correct) return [];
      const row = document.createElement("li");
      row.value = index + 1;
      row.dataset.error = String(!correct);
      const kind = document.createElement("p");
      kind.className = "quiz-review-kind";
      kind.textContent = (question.clip ? "Аудирование" : question.type) + " · " + question.level;
      const title = document.createElement("h3");
      title.lang = "en";
      title.textContent = question.prompt;
      const status = document.createElement("p");
      status.className = "quiz-review-status";
      status.dataset.correct = String(correct);
      status.textContent = correct ? "Верно" : "Твой ответ — " + question.options[selected];
      const answer = document.createElement("p");
      answer.textContent = "Правильный ответ — " + question.options[question.correct];
      const explanation = document.createElement("p");
      explanation.textContent = question.explanation;
      row.append(kind, title);
      if (question.context) {
        const excerpt = document.createElement("p");
        excerpt.className = "quiz-review-context";
        excerpt.lang = "en";
        excerpt.textContent = question.context;
        row.append(excerpt);
      }
      row.append(status, answer, explanation);
      if (question.clip && !included.has(question.clip)) {
        included.add(question.clip);
        const transcript = document.createElement("details");
        const summary = document.createElement("summary");
        summary.textContent = "Текст аудио · " + clips[question.clip].label;
        transcript.append(summary);
        for (const [speaker, text] of clips[question.clip].lines) {
          const line = document.createElement("p");
          line.lang = "en";
          line.textContent = speaker + " — " + text;
          transcript.append(line);
        }
        row.append(transcript);
      }
      return row;
    }));
  }

  function showResult(focus, reading = false) {
    stopAudio();
    partial = reading;
    const written = journey.questions.slice(0, sectionSize());
    const { band, correct, breakdown } = partial ? {
      band: { label: "Чтение и язык", summary: "Частичный результат без оценки аудирования." },
      correct: written.filter(question => state.answers[question.id] === question.correct).length,
      breakdown: []
    } : journey.result;
    resultNote.textContent = partial
      ? "Для рекомендации уровня группы нужно пройти аудирование. Твои ответы сохранятся."
      : fullResultNote;
    resumeAudio.hidden = !partial;
    byId("quiz-profile-level").hidden = partial;
    byId("quiz-band").textContent = band.label;
    const level = band.label.match(/^[ABC][12]/)?.[0];
    byId("quiz-schedule").href = "schedule.html" + (level ? "?level=" + level : "") + "#schedule-matches";
    byId("quiz-profile-level").href = "profile.html" + (level ? "?level=" + level : "") + "#settings";
    byId("quiz-result-summary").textContent = band.summary;
    byId("quiz-total").textContent = correct + " из " + (partial ? written.length : journey.questions.length) + " правильных ответов";
    byId("quiz-breakdown").replaceChildren(...breakdown.map(section => {
      const block = document.createElement("div");
      block.className = "quiz-skill";
      const label = document.createElement("h2");
      label.textContent = section.label;
      const points = document.createElement("p");
      points.textContent = section.level + " · " + section.correct + " / " + section.total;
      block.append(label, points);
      return block;
    }));
    renderReview(true);
    show(result, focus ? byId("quiz-result-title") : null);
  }

  readingOnly.addEventListener("click", () => {
    if (journey.questions[state.index]?.clip) showResult(true, true);
  });
  resumeAudio.addEventListener("click", () => showQuestion(state.index));
  start.disabled = false;
  start.addEventListener("click", () => showQuestion(state.index));
  byId("quiz-exit").addEventListener("click", () => showIntro(true));
  back.addEventListener("click", () => showQuestion(state.index - 1));
  byId("quiz-again").addEventListener("click", () => {
    state = emptyProgress();
    journey = plan(state.answers);
    save();
    buildMap();
    showIntro(true);
  });
  byId("quiz-errors").addEventListener("click", () => renderReview(true));
  byId("quiz-all").addEventListener("click", () => renderReview(false));
  choices.addEventListener("change", event => {
    if (options.disabled || event.target.name !== "answer") return;
    const { id } = journey.questions[state.index];
    state.answers[id] = Number(event.target.value);
    journey = plan(state.answers, state.legacy);
    save();
    updateControls();
  });
  byId("quiz-form").addEventListener("submit", event => {
    event.preventDefault();
    if (next.disabled) return;
    const following = state.index + 1;
    if (journey.questions[following]) {
      showQuestion(following);
    } else if (journey.result) {
      state.complete = true;
      save();
      showResult(true);
    }
  });

  play.addEventListener("click", async () => {
    const { clip } = journey.questions[state.index];
    if (!clip) return;
    const attempt = ++playAttempt;
    if (loadedClip === clip && !audio.paused && !audio.ended) {
      audio.pause();
      audioStatus.textContent = "Запись на паузе.";
      return;
    }
    if (loadedClip !== clip || audio.error) {
      loadedClip = clip;
      audio.src = "audio/level-test/" + clip + ".mp3";
    }
    audioStatus.textContent = "Загружаем запись…";
    try {
      await audio.play();
      if (attempt === playAttempt) audioStatus.textContent = "Запись звучит.";
    } catch {
      if (attempt === playAttempt) audioStatus.textContent = "Запись не загрузилась. Попробуй ещё раз.";
    }
    if (attempt === playAttempt) updatePlayer();
  });
  for (const event of ["loadedmetadata", "timeupdate", "play", "pause"]) audio.addEventListener(event, updatePlayer);
  audio.addEventListener("error", () => {
    if (!stage.hidden && journey.questions[state.index].clip === loadedClip) {
      audioStatus.textContent = "Запись не загрузилась. Попробуй ещё раз.";
      updatePlayer();
    }
  });
  audio.addEventListener("ended", () => {
    const { clip } = journey.questions[state.index];
    if (stage.hidden || clip !== loadedClip) return;
    if (!state.heard.includes(clip)) state.heard.push(clip);
    save();
    audioStatus.textContent = "Можно ответить или послушать ещё раз.";
    updatePlayer();
    updateControls();
  });
  window.addEventListener("pagehide", stopAudio);

  buildMap();
  if (state.complete) showResult(false);
  else showIntro(false);
})();
