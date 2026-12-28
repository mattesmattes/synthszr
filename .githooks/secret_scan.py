#!/usr/bin/env python3
"""Secret scanner for staged changes (factory).

Used by the pre-commit git hook, which works for every tool and every person,
and by bash-guard before `git commit`. It scans only added lines, so old
history never blocks new work; CI scans again with TruffleHog.

Standalone on purpose: init copies this file into projects as
`.githooks/secret_scan.py`, so it must not import anything from the plugin.
"""

from __future__ import annotations

import argparse
import base64
import json
import re
import subprocess
import sys
from dataclasses import dataclass

ALLOW_MARKER = "factory:allow-secret"
# Up to 0.1.0 the factory was called golden-path; test values marked back then stay allowed.
LEGACY_ALLOW_MARKER = "golden-path:allow-secret"
JWT_RULE = "JSON Web Token"

RULES: list[tuple[str, re.Pattern]] = [
    ("AWS Access Key", re.compile(r"\b(AKIA|ASIA)[0-9A-Z]{16}\b")),
    ("AWS Secret Key", re.compile(
        r"(?i)aws.{0,20}(secret|private).{0,20}['\"][0-9a-zA-Z/+]{40}['\"]")),
    ("GitHub Token", re.compile(r"\b(gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{50,})")),
    ("Anthropic API Key", re.compile(r"\bsk-ant-[A-Za-z0-9_-]{20,}")),
    ("OpenAI API Key", re.compile(r"\bsk-(proj-)?[A-Za-z0-9_-]{20,}")),
    ("Google API Key", re.compile(r"\bAIza[0-9A-Za-z_-]{35}")),
    ("Slack Token", re.compile(r"\bxox[abposr]-[A-Za-z0-9-]{10,}")),
    ("Stripe Live Key", re.compile(r"\b(sk|rk)_live_[0-9a-zA-Z]{20,}")),
    ("Private Key", re.compile(
        r"-----BEGIN (RSA |EC |DSA |OPENSSH |PGP |ENCRYPTED )?PRIVATE KEY-----")),
    (JWT_RULE, re.compile(r"\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}")),
    ("Zugangsdaten im Code", re.compile(
        r"(?i)\b(api[_-]?key|secret|token|passwor[dt]|client[_-]?secret)\b\s*[:=]\s*"
        r"['\"][^'\"\s]{12,}['\"]")),
]

SECRET_FILE_RE = re.compile(
    r"(^|/)(\.env(\.[\w.-]+)?|id_(rsa|dsa|ecdsa|ed25519)|[^/]+\.(pem|p12|pfx|key|keystore|jks))$")
SECRET_FILE_ALLOW = re.compile(r"(^|/)\.env\.(example|sample|template|dist)$")


@dataclass
class Finding:
    path: str
    line: int
    rule: str
    excerpt: str


def _is_secret(rule: str, value: str) -> bool:
    """A Supabase anon key is a public JWT; every other JWT counts as secret."""
    if rule != JWT_RULE:
        return True
    try:
        payload = value.split(".")[1]
        payload += "=" * (-len(payload) % 4)
        claims = json.loads(base64.urlsafe_b64decode(payload))
    except (IndexError, ValueError):
        return True
    return not (isinstance(claims, dict) and claims.get("role") == "anon")


def _redact(text: str) -> str:
    text = re.sub(r"[A-Za-z0-9_+/=-]{12,}", lambda m: m.group(0)[:4] + "…", text.strip())
    return text if len(text) <= 80 else text[:77] + "..."


def scan_line(path: str, line_no: int, content: str) -> list[Finding]:
    if ALLOW_MARKER in content or LEGACY_ALLOW_MARKER in content:
        return []
    for rule, pattern in RULES:
        match = pattern.search(content)
        if match and _is_secret(rule, match.group(0)):
            return [Finding(path, line_no, rule, _redact(content))]
    return []


def scan_diff(diff: str) -> list[Finding]:
    """Scan the added lines of a unified diff."""
    findings: list[Finding] = []
    path = None
    line_no = 0
    for raw in diff.splitlines():
        if raw.startswith("+++ "):
            target = raw[4:].strip()
            path = None if target == "/dev/null" else (target[2:] if target.startswith("b/") else target)
            continue
        if raw.startswith("@@"):
            match = re.search(r"\+(\d+)", raw)
            line_no = int(match.group(1)) if match else 0
            continue
        if raw.startswith("+") and path:
            findings.extend(scan_line(path, line_no, raw[1:]))
            line_no += 1
        elif raw.startswith(" "):
            line_no += 1
    return findings


def scan_paths(paths: list[str]) -> list[Finding]:
    return [Finding(p, 0, "Datei mit Zugangsdaten", p) for p in paths
            if SECRET_FILE_RE.search(p) and not SECRET_FILE_ALLOW.search(p)]


def _git(repo: str, *args: str) -> str:
    out = subprocess.run(["git", *args], cwd=repo, capture_output=True, text=True, timeout=30)
    return out.stdout if out.returncode == 0 else ""


def scan_staged(repo: str = ".", include_unstaged: bool = False) -> list[Finding]:
    diff = _git(repo, "diff", "--cached", "-U0", "--no-color", "--no-ext-diff")
    names = _git(repo, "diff", "--cached", "--name-only", "--diff-filter=ACMR").split()
    if include_unstaged:
        diff += "\n" + _git(repo, "diff", "-U0", "--no-color", "--no-ext-diff")
        names += _git(repo, "diff", "--name-only", "--diff-filter=ACMR").split()
    return scan_paths(sorted(set(names))) + scan_diff(diff)


def report(findings: list[Finding], limit: int = 10) -> str:
    lines = ["Secrets in den Änderungen gefunden:"]
    for f in findings[:limit]:
        where = f"{f.path}:{f.line}" if f.line else f.path
        lines.append(f"- {where}  {f.rule}  ({f.excerpt})")
    if len(findings) > limit:
        lines.append(f"- und {len(findings) - limit} weitere")
    lines.append("Entferne den Wert und lege ihn in die Umgebung oder den Secret Manager. "
                 f"Ist es ein Testwert, markiere die Zeile mit `{ALLOW_MARKER}`.")
    return "\n".join(lines)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Scannt vorgemerkte Änderungen auf Secrets.")
    parser.add_argument("--staged", action="store_true", help="vorgemerkte Änderungen scannen (Standard)")
    parser.add_argument("--include-unstaged", action="store_true", help="auch geänderte, nicht vorgemerkte Dateien")
    parser.add_argument("--repo", default=".")
    args = parser.parse_args(argv)
    findings = scan_staged(args.repo, args.include_unstaged)
    if findings:
        print(report(findings), file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
