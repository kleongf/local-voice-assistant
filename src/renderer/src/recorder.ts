import { SAMPLE_RATE } from "@shared/types";

/** Records the microphone as 16 kHz mono samples, held in memory only. */
export class Recorder {
  private chunks: Float32Array[] = [];
  private stream: MediaStream | null = null;
  private context: AudioContext | null = null;

  /** Resolves once sound is arriving. */
  async start(onLevel: (level: number) => void): Promise<void> {
    this.chunks = [];
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: false, noiseSuppression: true },
      });
      this.context = new AudioContext({ sampleRate: SAMPLE_RATE });
      await this.context.audioWorklet.addModule("./recorder-worklet.js");
      const source = this.context.createMediaStreamSource(this.stream);
      const recorder = new AudioWorkletNode(this.context, "recorder", {
        numberOfOutputs: 0,
        channelCount: 1,
        channelCountMode: "explicit",
      });
      await new Promise<void>((resolve) => {
        recorder.port.onmessage = ({ data }: MessageEvent<Float32Array>) => {
          this.chunks.push(data);
          let sum = 0;
          for (const sample of data) sum += sample * sample;
          onLevel(Math.min(1, Math.sqrt(sum / data.length) * 8));
          resolve();
        };
        source.connect(recorder);
      });
    } catch (error) {
      this.release();
      throw error;
    }
  }

  /** Turn the microphone off and return the recording. */
  stop(): Float32Array {
    this.release();
    const samples = new Float32Array(this.chunks.reduce((sum, chunk) => sum + chunk.length, 0));
    let offset = 0;
    for (const chunk of this.chunks) {
      samples.set(chunk, offset);
      offset += chunk.length;
    }
    this.chunks = [];
    return samples;
  }

  private release(): void {
    for (const track of this.stream?.getTracks() ?? []) track.stop();
    void this.context?.close();
    this.stream = null;
    this.context = null;
  }
}
