// UI work that can wait until the next display frame. A keyed queue allows
// viewport observers to drop work when a fast scroll or navigation abandons it.
export class FrameBudgetQueue<K> {
  private readonly entries = new Map<K, { priority: number; run: () => void }>();
  private frame: number | undefined;
  constructor(
    private readonly limit: number,
    private readonly schedule: (callback: () => void) => number,
    private readonly unschedule: (frame: number) => void,
  ) {}
  add(key: K, priority: number, run: () => void) {
    this.entries.set(key, { priority, run });
    this.request();
  }
  remove(key: K) {
    this.entries.delete(key);
    if (!this.entries.size && this.frame !== undefined) {
      this.unschedule(this.frame);
      this.frame = undefined;
    }
  }
  private request() {
    if (this.frame === undefined && this.entries.size) {
      this.frame = this.schedule(() => this.flush());
    }
  }
  private flush() {
    this.frame = undefined;
    const ordered = [...this.entries].sort((a, b) => b[1].priority - a[1].priority);
    for (const [key, entry] of ordered.slice(0, this.limit)) {
      if (this.entries.get(key) !== entry) continue;
      this.entries.delete(key);
      entry.run();
    }
    this.request();
  }
}
