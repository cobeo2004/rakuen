import { assertPtySize, type PtySession, type PtySize } from "@rakuen/core";

let ptyCounter = 0;

/**
 * In-process PTY used when no container is bound, and in tests.
 * Input is echoed. Output is held once the held bytes reach `highWaterMark`
 * until `resume`.
 */
export class MemoryPty implements PtySession {
  readonly id = `memory-pty-${++ptyCounter}`;
  size: PtySize;
  readonly highWaterMark: number;
  private readonly dataListeners = new Set<(data: string) => void>();
  private readonly exitListeners = new Set<(code: number | null) => void>();
  private held: string[] = [];
  private heldBytes = 0;
  private paused = false;
  private closed = false;

  constructor(size: PtySize, highWaterMark = 64 * 1024) {
    assertPtySize(size);
    this.size = { ...size };
    this.highWaterMark = highWaterMark;
  }

  write(data: string): boolean {
    if (this.closed || data.length === 0) return !this.closed;
    this.held.push(data);
    this.heldBytes += data.length;
    if (this.paused || this.heldBytes >= this.highWaterMark) {
      this.paused = true;
      return false;
    }
    this.flush();
    return true;
  }

  resize(size: PtySize): void {
    assertPtySize(size);
    this.size = { ...size };
  }

  pause(): void {
    this.paused = true;
  }

  resume(): void {
    if (this.closed) return;
    this.paused = false;
    this.flush();
  }

  onData(listener: (data: string) => void): () => void {
    this.dataListeners.add(listener);
    return () => this.dataListeners.delete(listener);
  }

  onExit(listener: (code: number | null) => void): () => void {
    this.exitListeners.add(listener);
    return () => this.exitListeners.delete(listener);
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.held = [];
    this.heldBytes = 0;
    for (const listener of this.exitListeners) listener(0);
  }

  private flush(): void {
    if (this.paused || this.closed) return;
    const chunk = this.held.join("");
    this.held = [];
    this.heldBytes = 0;
    if (chunk.length === 0) return;
    const echoed = chunk.replaceAll("\r", "\r\n");
    for (const listener of this.dataListeners) listener(echoed);
  }
}
