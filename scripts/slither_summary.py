#!/usr/bin/env python3
"""Summarize a Slither JSON report and gate CI on unreviewed High/Critical findings.

Reads the JSON written by slither --json, writes a Markdown summary to stdout and,
when present, to $GITHUB_STEP_SUMMARY, and exits non-zero when:
  * the report is missing or Slither itself failed, or
  * any High/Critical finding is not listed in the reviewed-findings file.

Reviewed findings are matched on detector + source file + enclosing function, so a
new High finding anywhere else still fails CI. Every finding, reviewed or not, is
listed in the summary so the result stays transparent.
"""
import json
import os
import sys
from collections import Counter

SEVERITIES = ["Critical", "High", "Medium", "Low", "Informational", "Optimization"]
BLOCKING = {"Critical", "High"}
BT = chr(96)


def code(text):
    return BT + str(text) + BT


def location(finding):
    elements = finding.get("elements") or []
    filename = ""
    function = ""
    lines = []
    for el in elements:
        sm = el.get("source_mapping") or {}
        if not filename and sm.get("filename_relative"):
            filename = sm["filename_relative"]
        if el.get("type") == "function" and not function:
            function = el.get("name", "")
        if not lines and sm.get("lines"):
            lines = sm["lines"]
    if not function:
        for el in elements:
            parent = (el.get("type_specific_fields") or {}).get("parent") or {}
            if parent.get("type") == "function":
                function = parent.get("name", "")
                break
    line = lines[0] if lines else ""
    return filename, function, line


def main():
    if len(sys.argv) < 2:
        print("usage: slither_summary.py <slither.json> [reviewed.json]", file=sys.stderr)
        return 2
    report_path = sys.argv[1]
    reviewed_path = sys.argv[2] if len(sys.argv) > 2 else None

    out = []
    out.append("## Slither Static Analysis")
    out.append("")

    def emit(rc):
        text = "\n".join(out) + "\n"
        print(text)
        summary = os.environ.get("GITHUB_STEP_SUMMARY")
        if summary:
            with open(summary, "a", encoding="utf-8") as fh:
                fh.write(text)
        return rc

    if not os.path.exists(report_path):
        out.append("Slither did not produce " + code(report_path) + ". Treating this as a failure.")
        return emit(1)
    try:
        with open(report_path, encoding="utf-8") as fh:
            report = json.load(fh)
    except Exception as exc:
        out.append("Could not parse " + code(report_path) + ": " + str(exc))
        return emit(1)

    if not report.get("success", False):
        out.append("Slither reported an error: " + str(report.get("error")))
        return emit(1)

    reviewed = []
    if reviewed_path and os.path.exists(reviewed_path):
        with open(reviewed_path, encoding="utf-8") as fh:
            reviewed = json.load(fh).get("reviewed", [])

    def reviewed_entry(check, filename, function):
        for r in reviewed:
            if r.get("check") == check and r.get("file") == filename and r.get("function") == function:
                return r
        return None

    findings = (report.get("results") or {}).get("detectors") or []
    counts = Counter(f.get("impact", "Unknown") for f in findings)

    rows = []
    blocking = []
    reviewed_hits = []
    for f in findings:
        impact = f.get("impact", "Unknown")
        check = f.get("check", "")
        filename, function, line = location(f)
        status = "reported"
        if impact in BLOCKING:
            entry = reviewed_entry(check, filename, function)
            if entry:
                status = "reviewed false positive"
                reviewed_hits.append((f, filename, function, line, entry))
            else:
                status = "FAILS CI"
                blocking.append((f, filename, function, line))
        rows.append((impact, check, filename, function, line, f.get("confidence", ""), status))

    order = {s: i for i, s in enumerate(SEVERITIES)}
    rows.sort(key=lambda r: (order.get(r[0], 99), r[1], r[2], str(r[4])))

    out.append("Scope: " + code("contracts/src") + " (dependencies, tests, and scripts filtered out). Total findings: **" + str(len(findings)) + "**.")
    out.append("")
    out.append("| Severity | Findings |")
    out.append("| --- | ---: |")
    for sev in SEVERITIES:
        if counts.get(sev):
            out.append("| " + sev + " | " + str(counts[sev]) + " |")
    for sev, n in sorted(counts.items()):
        if sev not in SEVERITIES:
            out.append("| " + sev + " | " + str(n) + " |")
    out.append("")
    out.append("High/Critical reviewed as false positives: **" + str(len(reviewed_hits)) + "**. High/Critical failing CI: **" + str(len(blocking)) + "**.")
    out.append("")
    out.append("Medium, Low, and Informational findings are reported here and do not fail CI. Any High or Critical finding that is not in the reviewed list fails CI.")
    out.append("")

    if reviewed_hits:
        out.append("### Reviewed High findings (false positives)")
        out.append("")
        for f, filename, function, line, entry in reviewed_hits:
            out.append("- **" + f.get("check", "") + "** in " + code(str(filename) + ":" + str(line)) + " (" + code(function) + "): " + entry.get("reason", ""))
        out.append("")

    if blocking:
        out.append("### Unreviewed High/Critical findings")
        out.append("")
        for f, filename, function, line in blocking:
            first = (f.get("description") or "").strip().splitlines()
            out.append("- **" + f.get("impact", "") + " / " + f.get("check", "") + "** in " + code(str(filename) + ":" + str(line)) + " (" + code(function) + "): " + (first[0] if first else ""))
        out.append("")

    out.append("### All findings")
    out.append("")
    out.append("| Severity | Detector | Location | Confidence | CI status |")
    out.append("| --- | --- | --- | --- | --- |")
    for impact, check, filename, function, line, confidence, status in rows:
        loc = code(str(filename) + ":" + str(line)) if filename else ""
        if function:
            loc += " " + code(function)
        out.append("| " + impact + " | " + check + " | " + loc + " | " + confidence + " | " + status + " |")
    out.append("")

    if blocking:
        out.append("**Result: FAILED** (unreviewed High/Critical findings).")
        return emit(1)
    out.append("**Result: PASSED** (no unreviewed High/Critical findings).")
    return emit(0)


if __name__ == "__main__":
    sys.exit(main())
