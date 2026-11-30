(function () {
  "use strict";

  const { sections, clips, score } = window.LesichiLevelTest;
  const questions = sections.flatMap(section => section.questions);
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
  const storageKey = "lesichi-level-quiz-v2";

  const memes = {
    reading: [
      ["qwestion.webp", "Когда фраза знакомая, а варианты — слишком убедительные", "peach"],
      ["working.webp", "Лесик подключил все вкладки мозга", "lilac"],
      ["coffe_time.webp", "Уже почти понял текст. Теперь можно прочитать вопрос", "peach"]
    ],
    listening: [
      ["wow.webp", "Когда услышал знакомое слово и дальше всё стало понятно", "lilac"],
      ["working.webp", "На аудировании Лесик включает уши на полную", "peach"],
      ["just_chill.webp", "Когда переслушал и понял, о чём они спорили", "lilac"]
    ]
  };

  function emptyProgress() {
    return { index: 0, answers: [], heard: [], complete: false };
  }

  function restore() {
    try {
      const saved = JSON.parse(sessionStorage.getItem(storageKey));
      if (saved && Array.isArray(saved.answers) && saved.answers.length <= questions.length &&
          saved.answers.every((value, index) => Number.isInteger(value) && value >= 0 && value < questions[index].options.length) &&
          Number.isInteger(saved.index) && saved.index >= 0 && saved.index < questions.length && saved.index <= saved.answers.length) {
        return {
          index: saved.index,
          answers: saved.answers,
          heard: Array.isArray(saved.heard) ? saved.heard.filter(clip => Object.hasOwn(clips, clip)) : [],
          complete: saved.complete === true && saved.answers.length === questions.length
        };
      }
    } catch { /* The test can also run without session storage. */ }
    return emptyProgress();
  }

  let state = restore();
  let loadedClip;
  let playAttempt = 0;
  const mapButtons = [];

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
    const resolved = state.answers.length;
    byId("quiz-start-label").textContent = resolved ? "Продолжить тест" : "Начать тест";
    byId("quiz-resume").textContent = resolved
      ? "Сохранено " + resolved + " из " + questions.length + " ответов."
      : "Для аудирования понадобится звук.";
    show(intro, focus ? byId("quiz-title") : null);
  }

  function buildMap() {
    const groups = byId("quiz-map-steps");
    for (const section of sections) {
      const title = document.createElement("h2");
      title.textContent = section.label;
      const grid = document.createElement("div");
      grid.className = "quiz-map-grid";
      section.questions.forEach(() => {
        const index = mapButtons.length;
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = index + 1;
        button.addEventListener("click", () => showQuestion(index));
        grid.append(button);
        mapButtons.push(button);
      });
      groups.append(title, grid);
    }
  }

  function updateControls() {
    const { clip } = questions[state.index];
    options.disabled = Boolean(clip && !state.heard.includes(clip));
    next.disabled = options.disabled || state.answers[state.index] === undefined;
    back.disabled = state.index === 0;
    byId("quiz-progress").value = state.answers.length;
    mapButtons.forEach((button, index) => {
      const answered = state.answers[index] !== undefined;
      button.dataset.answered = String(answered);
      button.disabled = index > state.answers.length;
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
    const clip = questions[state.index].clip;
    const current = loadedClip === clip;
    const playing = current && !audio.paused && !audio.ended;
    const action = playing ? "Пауза" : state.heard.includes(clip) ? "Послушать ещё раз" : "Послушать аудио";
    play.setAttribute("aria-label", action);
    play.firstElementChild.textContent = playing ? "Ⅱ" : "▶";
    audioProgress.max = current && Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : 1;
    audioProgress.value = current ? audio.currentTime : 0;
  }

  function showQuestion(index) {
    if (index < 0 || index >= questions.length || index > state.answers.length) return;
    stopAudio();
    state.index = index;
    save();
    const question = questions[index];
    const { clip } = question;
    byId("quiz-step").textContent = "Задание " + (index + 1) + " из " + questions.length + " · " +
      (clip ? "Аудирование" : question.type);
    prompt.textContent = question.prompt;
    context.hidden = !question.context;
    context.textContent = question.context || "";
    next.textContent = index === questions.length - 1 ? "Узнать результат" : "Дальше";
    choices.replaceChildren(...question.options.map((text, option) => {
      const label = document.createElement("label");
      label.className = "quiz-choice";
      const radio = document.createElement("input");
      radio.type = "radio";
      radio.name = "answer";
      radio.value = option;
      radio.checked = state.answers[index] === option;
      label.append(radio, text);
      return label;
    }));
    player.hidden = !clip;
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

  function renderReview() {
    const included = new Set();
    byId("quiz-review-list").replaceChildren(...questions.map((question, index) => {
      const row = document.createElement("li");
      const title = document.createElement("h2");
      title.lang = "en";
      title.textContent = question.prompt;
      const status = document.createElement("p");
      const selected = state.answers[index];
      status.className = "quiz-review-status";
      status.dataset.correct = String(selected === question.correct);
      status.textContent = selected === question.correct ? "Верно" : "Твой ответ — " + question.options[selected];
      const answer = document.createElement("p");
      answer.textContent = "Правильный ответ — " + question.options[question.correct];
      const explanation = document.createElement("p");
      explanation.textContent = question.explanation;
      row.append(title);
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

  function showResult(focus) {
    stopAudio();
    const { band, correct, breakdown } = score(state.answers);
    byId("quiz-band").textContent = band.label;
    byId("quiz-result-summary").textContent = band.summary;
    byId("quiz-total").textContent = correct + " из " + questions.length + " правильных ответов";
    byId("quiz-apply").href = "apply.html?level=" + encodeURIComponent(band.key);
    byId("quiz-breakdown").replaceChildren(...breakdown.map(section => {
      const block = document.createElement("div");
      block.className = "quiz-skill";
      const label = document.createElement("h2");
      label.textContent = section.label;
      const points = document.createElement("p");
      points.textContent = section.correct + " / " + section.total;
      block.append(label, points);
      return block;
    }));
    renderReview();
    byId("quiz-review").open = false;
    show(result, focus ? byId("quiz-result-title") : null);
  }

  start.disabled = false;
  start.addEventListener("click", () => showQuestion(state.index));
  byId("quiz-exit").addEventListener("click", () => showIntro(true));
  back.addEventListener("click", () => showQuestion(state.index - 1));
  byId("quiz-again").addEventListener("click", () => {
    state = emptyProgress();
    save();
    showIntro(true);
  });
  choices.addEventListener("change", event => {
    if (options.disabled || event.target.name !== "answer") return;
    state.answers[state.index] = Number(event.target.value);
    save();
    updateControls();
  });
  byId("quiz-form").addEventListener("submit", event => {
    event.preventDefault();
    if (next.disabled) return;
    if (state.index + 1 < questions.length) {
      showQuestion(state.index + 1);
    } else {
      state.complete = true;
      save();
      showResult(true);
    }
  });

  play.addEventListener("click", async () => {
    const { clip } = questions[state.index];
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
    if (!stage.hidden && questions[state.index].clip === loadedClip) {
      audioStatus.textContent = "Запись не загрузилась. Попробуй ещё раз.";
      updatePlayer();
    }
  });
  audio.addEventListener("ended", () => {
    const { clip } = questions[state.index];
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
