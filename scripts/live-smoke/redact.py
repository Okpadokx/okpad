#!/usr/bin/env python3
"""Run the smoke script while removing its private key from both output streams."""
import os
import re
import signal
import subprocess
import sys
import threading


def main():
    key = os.environ.get("LIVE_SMOKE_PRIVATE_KEY", "")
    bare = key[2:] if key[:2].lower() == "0x" else key
    patterns = []
    if key:
        patterns.append(re.escape(key.encode()))
    if bare and bare != key:
        patterns.append(re.escape(bare.encode()))
    pattern = re.compile(b"|".join(patterns), re.IGNORECASE) if patterns else None

    env = dict(os.environ)
    env["LIVE_SMOKE_OUTPUT_FILTERED"] = "1"
    child = subprocess.Popen(sys.argv[1:], stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=env)

    def forward(source, target):
        # Line-oriented output keeps a key together within one redaction step.
        for line in iter(source.readline, b""):
            if pattern:
                line = pattern.sub(b"[REDACTED]", line)
            target.buffer.write(line)
            target.buffer.flush()

    def stop(signum, _frame):
        if child.poll() is None:
            child.send_signal(signum)

    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGINT, stop)
    threads = [
        threading.Thread(target=forward, args=(child.stdout, sys.stdout)),
        threading.Thread(target=forward, args=(child.stderr, sys.stderr)),
    ]
    for thread in threads:
        thread.start()
    code = child.wait()
    for thread in threads:
        thread.join()
    return code if code >= 0 else 128 - code


if __name__ == "__main__":
    sys.exit(main())
