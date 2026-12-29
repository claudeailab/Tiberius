// The microphone in a conversation (src/components/voice/ear.ts): passes its sound on, 50 ms at a time
class Ear extends AudioWorkletProcessor {
  constructor() { super(); this.part = new Float32Array(Math.round(sampleRate / 20)); this.at = 0; }
  process([input]) {
    for (const v of input[0] ?? []) {
      this.part[this.at++] = v;
      if (this.at === this.part.length) { this.port.postMessage(this.part.slice()); this.at = 0; }
    }
    return true;
  }
}
registerProcessor("ear", Ear);
