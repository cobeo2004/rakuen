#!/usr/bin/env python3
"""Host-side PTY for a non-interactive parent.

Stdin frames: I <u32be len> <bytes>, R <u16be cols> <u16be rows>, Q.
Stdout frames: O <u32be len> <bytes> from the child pty.
The child is whatever follows this script's own argv, so docker exec -u yard
stays the place that drops root.
"""

import fcntl
import os
import pty
import select
import struct
import sys
import termios

HEADER = 5


def set_winsize(fd: int, cols: int, rows: int) -> None:
    winsize = struct.pack("HHHH", rows, cols, 0, 0)
    fcntl.ioctl(fd, termios.TIOCSWINSZ, winsize)


def write_output(data: bytes) -> None:
    os.write(1, b"O" + struct.pack(">I", len(data)) + data)


def main() -> int:
    command = sys.argv[1:] or ["sh"]
    pid, fd = pty.fork()
    if pid == 0:
        os.execvp(command[0], command)
        return 127
    flags = fcntl.fcntl(0, fcntl.F_GETFL)
    fcntl.fcntl(0, fcntl.F_SETFL, flags | os.O_NONBLOCK)
    pending = b""
    try:
        while True:
            readable, _, _ = select.select([fd, 0], [], [], 0.2)
            if fd in readable:
                try:
                    data = os.read(fd, 4096)
                except OSError:
                    break
                if not data:
                    break
                write_output(data)
            if 0 in readable:
                try:
                    chunk = os.read(0, 4096)
                except BlockingIOError:
                    chunk = b""
                if chunk == b"":
                    break
                pending += chunk
            while True:
                if not pending:
                    break
                kind = pending[0:1]
                if kind == b"Q":
                    pending = pending[1:]
                    return 0
                if kind == b"R" and len(pending) >= HEADER:
                    cols, rows = struct.unpack(">HH", pending[1:HEADER])
                    set_winsize(fd, cols, rows)
                    pending = pending[HEADER:]
                    continue
                if kind == b"I" and len(pending) >= HEADER:
                    length = struct.unpack(">I", pending[1:HEADER])[0]
                    if len(pending) < HEADER + length:
                        break
                    payload = pending[HEADER : HEADER + length]
                    os.write(fd, payload)
                    pending = pending[HEADER + length :]
                    continue
                if kind in (b"I", b"R"):
                    break
                return 1
    finally:
        try:
            os.kill(pid, 15)
        except OSError:
            pass
        os.close(fd)
    return 0


if __name__ == "__main__":
    sys.exit(main())
