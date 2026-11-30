class LevelTestCapture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buffer = new Float32Array(4096);
    this.length = 0;
    this.done = false;
    this.port.onmessage = () => {
      if (this.done) return;
      this.done = true;
      this.send();
      this.port.postMessage("flushed");
    };
  }

  send() {
    if (!this.length) return;
    const samples = this.buffer.slice(0, this.length);
    this.port.postMessage(samples, [samples.buffer]);
    this.length = 0;
  }

  process(inputs) {
    if (this.done) return false;
    const channel = inputs[0]?.[0];
    if (channel) {
      let offset = 0;
      while (offset < channel.length) {
        const take = Math.min(channel.length - offset, this.buffer.length - this.length);
        this.buffer.set(channel.subarray(offset, offset + take), this.length);
        offset += take;
        this.length += take;
        if (this.length === this.buffer.length) this.send();
      }
    }
    return true;
  }
}

registerProcessor("lesichi-test-capture", LevelTestCapture);
