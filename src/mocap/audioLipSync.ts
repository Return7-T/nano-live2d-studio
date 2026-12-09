/**
 * Real-time Web Audio API Microphone Lip-Sync Analyzer.
 * Computes smoothed RMS amplitude (mouthOpenY) plus rough spectral-centroid vowel hint
 * (low centroid -> O/U funnel, high centroid -> I/E wide smile) with zero external dependencies.
 */
export class AudioLipSyncAnalyzer {
  private ctx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private stream: MediaStream | null = null;
  private timeData: Uint8Array<ArrayBuffer> | null = null;
  private freqData: Uint8Array<ArrayBuffer> | null = null;
  private smoothOpen = 0;
  private smoothFunnel = 0;
  private running = false;

  public async start(): Promise<void> {
    this.stop();
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('当前浏览器不支持麦克风访问');
    }
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
    this.ctx = new AudioContext();
    const source = this.ctx.createMediaStreamSource(this.stream);
    this.analyser = this.ctx.createAnalyser();
    this.analyser.fftSize = 256;
    source.connect(this.analyser);
    this.timeData = new Uint8Array(new ArrayBuffer(this.analyser.frequencyBinCount));
    this.freqData = new Uint8Array(new ArrayBuffer(this.analyser.frequencyBinCount));
    this.running = true;
  }

  public stop(): void {
    this.running = false;
    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
    this.analyser = null;
    this.timeData = null;
    this.freqData = null;
    this.smoothOpen = 0;
    this.smoothFunnel = 0;
  }

  public isRunning(): boolean {
    return this.running;
  }

  public sample(): { open: number; funnel: number; level: number } {
    if (!this.running || !this.analyser || !this.timeData || !this.freqData) {
      return { open: 0, funnel: 0, level: 0 };
    }

    this.analyser.getByteTimeDomainData(this.timeData);
    let sumSq = 0;
    for (let i = 0; i < this.timeData.length; i++) {
      const v = (this.timeData[i] - 128) / 128;
      sumSq += v * v;
    }
    const rms = Math.sqrt(sumSq / this.timeData.length);
    const targetOpen = Math.max(0, Math.min(1, (rms - 0.016) * 6.8));
    this.smoothOpen += (targetOpen - this.smoothOpen) * 0.38;

    // Spectral centroid estimate for soft O/U rounding vs A/E open vowel
    this.analyser.getByteFrequencyData(this.freqData);
    let lowEnergy = 0;
    let midHighEnergy = 0;
    for (let i = 1; i < 10; i++) lowEnergy += this.freqData[i];
    for (let i = 10; i < 42; i++) midHighEnergy += this.freqData[i];
    const ratio = lowEnergy / Math.max(1, lowEnergy + midHighEnergy);
    const targetFunnel = this.smoothOpen > 0.12 ? Math.max(0, Math.min(0.85, (ratio - 0.42) * 2.2)) : 0;
    this.smoothFunnel += (targetFunnel - this.smoothFunnel) * 0.25;

    return {
      open: this.smoothOpen,
      funnel: this.smoothFunnel,
      level: Math.min(1, rms * 5.5),
    };
  }
}
