/** Length-prefixed frames shared with `bin/pty-bridge.py`. */

const HEADER = 5;

export function encodeInput(data: string): Buffer {
  const payload = Buffer.from(data, "utf8");
  const frame = Buffer.alloc(HEADER + payload.length);
  frame.write("I", 0, "ascii");
  frame.writeUInt32BE(payload.length, 1);
  payload.copy(frame, HEADER);
  return frame;
}

export function encodeResize(cols: number, rows: number): Buffer {
  const frame = Buffer.alloc(HEADER);
  frame.write("R", 0, "ascii");
  frame.writeUInt16BE(cols, 1);
  frame.writeUInt16BE(rows, 3);
  return frame;
}

export function encodeQuit(): Buffer {
  return Buffer.from("Q", "ascii");
}

export class FrameDecoder {
  private buffer = new Uint8Array();

  push(chunk: Uint8Array): string[] {
    const next = new Uint8Array(this.buffer.length + chunk.length);
    next.set(this.buffer, 0);
    next.set(chunk, this.buffer.length);
    this.buffer = next;
    const output: string[] = [];
    while (this.buffer.length >= HEADER) {
      const view = new DataView(this.buffer.buffer, this.buffer.byteOffset, this.buffer.byteLength);
      const kind = String.fromCharCode(this.buffer[0] ?? 0);
      if (kind !== "O") {
        throw new Error(`unexpected pty frame ${kind}`);
      }
      const length = view.getUint32(1);
      if (this.buffer.length < HEADER + length) break;
      output.push(Buffer.from(this.buffer.subarray(HEADER, HEADER + length)).toString("utf8"));
      this.buffer = this.buffer.subarray(HEADER + length);
    }
    return output;
  }
}
