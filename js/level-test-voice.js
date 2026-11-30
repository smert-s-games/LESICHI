(function () {
  "use strict";

  const BrowserRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  const AudioContext = window.AudioContext || window.webkitAudioContext;
  const supportsLocal = Boolean(window.isSecureContext && navigator.mediaDevices?.getUserMedia && AudioContext && window.AudioWorkletNode);
  const modelUrl = "https://ccoreilly.github.io/vosk-browser/models/vosk-model-small-en-us-0.15.tar.gz";
  let modelPromise;

  function nativeCapture(callbacks) {
    const recognition = new BrowserRecognition();
    recognition.lang = "en-US";
    recognition.continuous = true;
    recognition.interimResults = true;
    let transcript = "";
    let finished = false;
    let timer;

    function finish(error) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      callbacks.finish(error, transcript);
    }

    recognition.onstart = () => {
      if (finished) return;
      clearTimeout(timer);
      callbacks.ready();
    };
    recognition.onresult = event => {
      transcript = Array.from(event.results, result => result[0]?.transcript || "").join(" ").trim();
      callbacks.text(transcript);
    };
    recognition.onerror = event => finish(event.error);
    recognition.onend = () => finish();

    const controller = {
      stop() {
        if (finished) return;
        timer = setTimeout(() => {
          finish(transcript ? undefined : "network");
          recognition.abort();
        }, 12000);
        try { recognition.stop(); }
        catch { finish(transcript ? undefined : "network"); }
      },
      cancel() {
        if (!finished) {
          finished = true;
          clearTimeout(timer);
          recognition.abort();
        }
      }
    };
    timer = setTimeout(() => {
      finish("network");
      recognition.abort();
    }, 25000);
    try { recognition.start(); }
    catch { queueMicrotask(() => finish("service-not-allowed")); }
    return controller;
  }

  function loadEngine() {
    if (window.Vosk?.Model) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const library = document.createElement("script");
      library.src = "js/vendor/vosk-browser-0.0.8.js";
      library.onload = resolve;
      library.onerror = () => {
        library.remove();
        reject(new Error("model-unavailable"));
      };
      document.head.append(library);
    });
  }

  function getModel() {
    if (!modelPromise) {
      modelPromise = loadEngine().then(() => new Promise((resolve, reject) => {
        const model = new window.Vosk.Model(modelUrl, -1);
        let done = false;
        const timer = setTimeout(fail, 150000);
        function fail() {
          if (done) return;
          done = true;
          clearTimeout(timer);
          model.terminate();
          reject(new Error("model-unavailable"));
        }
        model.on("load", message => {
          if (!message.result) { fail(); return; }
          if (done) return;
          done = true;
          clearTimeout(timer);
          resolve(model);
        });
        model.on("error", fail);
      })).catch(error => {
        modelPromise = null;
        throw error;
      });
    }
    return modelPromise;
  }

  function localCapture(callbacks) {
    let audio;
    let stream;
    let input;
    let node;
    let recognizer;
    let finished = false;
    let stopping = false;
    let flushed = false;
    let finalRequested = false;
    let timer;
    let queued = 0;
    const phrases = [];
    let partial = "";

    function text() {
      return [...phrases, partial].filter(Boolean).join(" ").trim();
    }

    function cleanup() {
      clearTimeout(timer);
      stream?.getTracks().forEach(track => track.stop());
      input?.disconnect();
      node?.disconnect();
      if (node) node.port.onmessage = null;
      recognizer?.remove();
      audio?.close().catch(() => {});
    }

    function finish(error) {
      if (finished) return;
      finished = true;
      cleanup();
      callbacks.finish(error, text());
    }

    function finalize() {
      if (!finished && flushed && !queued && !finalRequested) {
        finalRequested = true;
        recognizer.retrieveFinalResult();
      }
    }

    async function run() {
      try { audio = new AudioContext({ sampleRate: 16000 }); }
      catch { audio = new AudioContext(); }
      await audio.resume();
      const model = await getModel();
      if (finished) return;
      await audio.audioWorklet.addModule("js/level-test-capture.js");
      if (finished) return;
      const microphone = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
      if (finished) {
        microphone.getTracks().forEach(track => track.stop());
        return;
      }
      stream = microphone;
      input = audio.createMediaStreamSource(stream);
      node = new AudioWorkletNode(audio, "lesichi-test-capture");
      recognizer = new model.KaldiRecognizer(audio.sampleRate);
      recognizer.on("result", message => {
        if (finished) return;
        const phrase = message.result?.text?.trim();
        if (phrase) phrases.push(phrase);
        partial = "";
        if (finalRequested) { finish(); return; }
        queued = Math.max(0, queued - 1);
        callbacks.text(text());
        finalize();
      });
      recognizer.on("partialresult", message => {
        if (finished) return;
        queued = Math.max(0, queued - 1);
        partial = message.result?.partial?.trim() || "";
        callbacks.text(text());
        finalize();
      });
      recognizer.on("error", () => finish("recognition"));
      node.port.onmessage = event => {
        if (finished) return;
        if (event.data === "flushed") {
          flushed = true;
          finalize();
        } else {
          queued += 1;
          recognizer.acceptWaveformFloat(event.data, audio.sampleRate);
        }
      };
      input.connect(node);
      node.connect(audio.destination);
      callbacks.ready();
    }

    run().catch(error => {
      const code = error?.name === "NotAllowedError" ? "not-allowed"
        : (error?.name === "NotFoundError" || error?.name === "NotReadableError") ? "audio-capture"
        : error?.message === "model-unavailable" ? "model-unavailable" : "recognition";
      finish(code);
    });

    return {
      stop() {
        if (!node || finished || stopping) return;
        stopping = true;
        node.port.postMessage("flush");
        stream.getTracks().forEach(track => track.stop());
        timer = setTimeout(() => finish(text() ? undefined : "recognition"), 20000);
      },
      cancel() {
        if (finished) return;
        finished = true;
        cleanup();
      }
    };
  }

  window.LesichiSpeech = {
    hasNative: Boolean(BrowserRecognition),
    hasLocal: supportsLocal,
    start(mode, callbacks) { return mode === "local" ? localCapture(callbacks) : nativeCapture(callbacks); }
  };
})();
