#!/usr/bin/env python3
"""Read the exact metadata string from raw DirectLaunchFactory.getTokenInfo data."""
import json
import os
import sys


def decode_metadata(raw, token):
    raw = raw.strip()
    if not raw.startswith("0x") or len(raw) % 2:
        raise ValueError("factory returned invalid ABI data")
    data = bytes.fromhex(raw[2:])

    def number(offset):
        if offset < 0 or offset + 32 > len(data):
            raise ValueError("factory returned truncated ABI data")
        return int.from_bytes(data[offset:offset + 32], "big")

    base = number(0)
    if base + 15 * 32 > len(data):
        raise ValueError("factory returned truncated token information")
    stored_token = data[base:base + 32]
    if stored_token != bytes(12) + bytes.fromhex(token[2:]):
        raise ValueError("factory token information does not match the launched token")

    offset = base + number(base + 5 * 32)
    length = number(offset)
    start = offset + 32
    if start + length > len(data):
        raise ValueError("factory returned truncated metadata")
    return data[start:start + length].decode("utf-8")


def verify(raw, token, expected):
    stored = decode_metadata(raw, token)
    observed = json.loads(stored)
    if not isinstance(observed, dict):
        raise ValueError("factory metadata is not a JSON object")
    failed = False
    for field in ("image", "twitter", "telegram", "website"):
        actual = observed.get(field)
        print(f"{field} expected {expected[field]}")
        print(f"{field} observed {json.dumps(actual, ensure_ascii=False) if not isinstance(actual, str) else actual}")
        if field not in observed or actual != expected[field]:
            failed = True
    print(f"metadata expected {json.dumps(expected, separators=(',', ':'))}")
    print(f"metadata observed {stored}")
    if failed or observed != expected:
        return False
    print("metadata match")
    return True


def main():
    try:
        expected = json.loads(os.environ["LIVE_SMOKE_EXPECTED_METADATA"])
        if not verify(sys.stdin.read(), sys.argv[1], expected):
            return 1
        return 0
    except (ValueError, IndexError, KeyError, UnicodeError) as err:
        print(f"could not verify factory metadata: {err}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
