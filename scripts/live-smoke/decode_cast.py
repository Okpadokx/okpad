#!/usr/bin/env python3
"""Print one plain value from `cast call --json`.

Foundry's default call output adds an exponent hint to large integers and
escapes quotes inside strings. Those forms cannot be passed to `--value`,
`int()`, or a metadata comparison. JSON output is the machine-readable form.
"""
from __future__ import annotations

import json
import sys


def decode_cast_json(raw: str) -> str:
    text = raw.strip()
    if not text:
        raise ValueError("cast returned no JSON")
    parsed = json.loads(text)
    if isinstance(parsed, dict):
        if parsed.get("success") is False:
            errors = parsed.get("errors") or []
            message = errors[0].get("message") if errors and isinstance(errors[0], dict) else "cast call failed"
            raise ValueError(str(message))
        parsed = parsed.get("data")
    if not isinstance(parsed, list) or len(parsed) != 1:
        raise ValueError("expected one cast return value")
    value = parsed[0]
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, int):
        return str(value)
    if isinstance(value, str):
        return value
    raise ValueError("unsupported cast return value")


def main() -> int:
    try:
        sys.stdout.write(decode_cast_json(sys.stdin.read()) + "\n")
    except (ValueError, json.JSONDecodeError) as err:
        sys.stderr.write(f"could not decode cast output: {err}\n")
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
