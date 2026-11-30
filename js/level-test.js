(function () {
  "use strict";

  const content = window.LesichiSpeakingTest;
  const speech = window.LesichiSpeech;
  const byId = id => document.getElementById(id);
  const setup = byId("test-setup");
  const stage = byId("test-stage");
  const result = byId("test-result");
  const audio = byId("cue-audio");
  const play = byId("cue-play");
  const record = byId("answer-record");
  const next = byId("answer-next");
  const local = byId("answer-local");
  const answer = byId("answer-text");
  const answerBox = byId("answer-box");
  const voiceStatus = byId("voice-status");
  const start = byId("test-start");
  const themeButtons = Array.from(document.querySelectorAll("[data-topic]"));

  let topic;
  let index = 0;
  let task;
  let answers = [];
  let approved = "";
  let playing = false;
  let listened = false;
  let mode = speech.hasNative ? "native" : "local";
  let offerLocal = false;
  let phase = "idle";
  let capture;
  let captureTimer;
  let captureId = 0;
  let cueId = 0;

  const errors = {
    "not-allowed": "Разреши доступ к микрофону в браузере и попробуй снова.",
    "audio-capture": "Проверь, подключён ли микрофон и выбран ли он в настройках браузера.",
    "no-speech": "Речь не удалось распознать. Попробуй сказать ответ ближе к микрофону.",
    "model-unavailable": "Распознаватель не загрузился. Проверь интернет и попробуй ещё раз.",
    "network": "Браузерный распознаватель недоступен. Можно запустить распознавание на устройстве.",
    "service-not-allowed": "Браузерный распознаватель недоступен. Можно запустить распознавание на устройстве."
  };

  function show(panel) {
    byId("test-hero").hidden = panel !== setup;
    for (const element of [setup, stage, result]) element.hidden = element !== panel;
  }

  function showAnswer(text) {
    answer.textContent = text;
    answerBox.hidden = !text;
  }

  function paint() {
    const needAudio = task?.audioOnly && !listened;
    const busy = phase !== "idle";
    play.disabled = busy || playing;
    play.textContent = playing ? "Реплика звучит…" : listened ? "Послушать ещё раз" : "Послушать реплику";
    record.disabled = playing || needAudio || (busy && phase !== "recording");
    record.textContent = phase === "recording" ? "Завершить ответ"
      : busy ? "Распознаём…" : approved ? "Перезаписать" : "Ответить голосом";
    record.dataset.recording = String(phase === "recording");
    next.disabled = busy || !approved || playing;
    local.hidden = !offerLocal || !speech.hasLocal;
    local.disabled = busy || playing || needAudio;
  }

  function stopCue() {
    cueId += 1;
    audio.pause();
    audio.removeAttribute("src");
    audio.load();
    playing = false;
  }

  function stopCapture() {
    captureId += 1;
    clearTimeout(captureTimer);
    capture?.cancel();
    capture = null;
    phase = "idle";
  }

  function showStep() {
    stopCapture();
    stopCue();
    task = content.tasks(topic, answers)[index];
    approved = "";
    listened = false;
    offerLocal = false;
    showAnswer("");
    byId("step-text").textContent = "Задание " + (index + 1) + " из 4 · " + content.themes[topic].label;
    byId("test-progress").value = index;
    byId("task-title").textContent = task.title;
    byId("task-instructions").textContent = task.instruction;
    const prompt = byId("cue-text");
    prompt.hidden = Boolean(task.audioOnly);
    prompt.textContent = task.audioOnly ? "" : content.clips[task.clip];
    audio.src = "audio/level-test/" + task.clip + ".mp3";
    voiceStatus.textContent = "";
    next.textContent = index === 3 ? "Узнать уровень" : "Дальше";
    show(stage);
    paint();
    byId("task-title").focus();
  }

  function showSetup() {
    stopCapture();
    stopCue();
    index = 0;
    answers = [];
    show(setup);
    themeButtons[0].focus();
  }

  function showResult() {
    const summary = content.score(answers);
    byId("result-band").textContent = summary.band;
    byId("result-summary").textContent = summary.summary;
    const list = byId("result-feedback");
    list.replaceChildren(...summary.feedback.map(item => {
      const row = document.createElement("li");
      const title = document.createElement("strong");
      title.textContent = item.title + " · ";
      row.append(title, item.text);
      return row;
    }));
    byId("result-apply").href = "apply.html?level=" + encodeURIComponent(summary.key);
    show(result);
    byId("result-title").focus();
  }

  function endAnswer() {
    if (phase !== "recording") return;
    clearTimeout(captureTimer);
    phase = "finishing";
    voiceStatus.textContent = "Завершаем распознавание…";
    paint();
    capture?.stop();
  }

  function startAnswer(engine) {
    if (phase !== "idle" || playing || (task.audioOnly && !listened)) return;
    const activeId = ++captureId;
    const previous = approved;
    phase = "starting";
    voiceStatus.textContent = engine === "local"
      ? "Подготавливаем распознавание на устройстве. При первом запуске скачивается около 45 МБ."
      : "Подключаем микрофон…";
    paint();
    capture = speech.start(engine, {
      ready() {
        if (captureId !== activeId) return;
        mode = engine;
        phase = "recording";
        offerLocal = false;
        showAnswer("");
        voiceStatus.textContent = "Говори по-английски. Когда закончишь, нажми «Завершить ответ».";
        captureTimer = setTimeout(endAnswer, 75000);
        paint();
      },
      text(value) {
        if (captureId === activeId) showAnswer(value);
      },
      finish(error, transcript) {
        if (captureId !== activeId) return;
        clearTimeout(captureTimer);
        capture = null;
        phase = "idle";
        const heard = /[a-z]/i.test(transcript);
        if (!error && heard) {
          approved = transcript;
          voiceStatus.textContent = "Ответ распознан. Посмотри текст и выбери, идти дальше или перезаписать.";
        } else {
          approved = previous;
          offerLocal = engine === "native" && ["network", "service-not-allowed", "language-not-supported", "no-speech"].includes(error || "no-speech");
          voiceStatus.textContent = errors[error || "no-speech"]
            || "Не удалось распознать ответ. Попробуй ещё раз.";
          if (!speech.hasLocal && offerLocal) voiceStatus.textContent = "Распознавание в браузере недоступно. Попробуй открыть тест в Chrome, Edge или Safari.";
        }
        showAnswer(approved);
        paint();
      }
    });
  }

  themeButtons.forEach(button => button.addEventListener("click", () => {
    topic = button.dataset.topic;
    themeButtons.forEach(item => item.setAttribute("aria-pressed", String(item === button)));
    start.disabled = !speech.hasNative && !speech.hasLocal;
  }));

  if (!speech.hasNative && !speech.hasLocal) {
    byId("setup-status").textContent = "Открой тест в Chrome, Edge или Safari с доступом к микрофону.";
  }

  start.addEventListener("click", () => {
    if (topic) showStep();
  });
  byId("test-again").addEventListener("click", showSetup);
  byId("test-back").addEventListener("click", showSetup);

  play.addEventListener("click", async () => {
    if (phase !== "idle" || playing) return;
    const activeCue = ++cueId;
    playing = true;
    voiceStatus.textContent = "";
    paint();
    try { await audio.play(); }
    catch {
      if (activeCue !== cueId) return;
      playing = false;
      voiceStatus.textContent = "Реплика не загрузилась. Попробуй послушать ещё раз.";
      paint();
    }
  });

  audio.addEventListener("ended", () => {
    playing = false;
    listened = true;
    paint();
  });
  audio.addEventListener("error", () => {
    if (!playing) return;
    playing = false;
    voiceStatus.textContent = "Реплика не загрузилась. Попробуй послушать ещё раз.";
    paint();
  });

  record.addEventListener("click", () => {
    if (phase === "recording") endAnswer();
    else startAnswer(mode);
  });
  local.addEventListener("click", () => startAnswer("local"));
  next.addEventListener("click", () => {
    if (!approved || phase !== "idle") return;
    answers.push(approved);
    index += 1;
    if (index < 4) showStep();
    else showResult();
  });

  window.addEventListener("pagehide", () => {
    stopCapture();
    audio.pause();
    playing = false;
    showAnswer(approved);
    voiceStatus.textContent = "";
    if (task) paint();
  });
})();
