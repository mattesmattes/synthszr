# factory 0.3.0
"""Factory gates: the CI layer of the factory (ADR-0003, layer 3).

`init` copies this file to `.github/scripts/factory_gates.py`; the workflows
factory-gates, security, auto-merge and deploy-check call it. Python 3.9+,
standard library only, no import from the plugin: the file runs inside the
project repository. Contract: docs/03-conventions.md of ohso-factory.

Subcommands
  check                 pull request gates: artifacts, acceptance, decisions,
                        value-signal, po-language, harness
  rls                   every table created in supabase/migrations enables
                        row level security
  licenses              no GPL or AGPL package in node_modules
  osv RESULTS           osv-scanner JSON: fails from CVSS 7; exceptions in
                        .github/osv-scanner.toml need a date and a reason
  auto-merge            A4 merge policy (ADR-0011, ADR-0012); shadow mode only
                        comments
  mode                  prints active, shadow or off for the A4 workflows
  access-check          calls the app without a login; for ownership oh-so or
                        deploy_access team every address must ask for one
  rollback-target FILE  previous production deployment from
                        `vercel list --format json`
  learn-reminder        asks the PO once whether it worked, as soon as the
                        date in `factory:wirkung-faellig` is reached (PO-8)

Every gate can be turned off on its own: `--skip a,b` or the repository
variable FACTORY_GATES_SKIP (set by admins only). Results go to
$GITHUB_STEP_SUMMARY as a German table; the exit code is 1 on failures.
"""

from __future__ import annotations

import argparse
import base64
import fnmatch
import http.client
import json
import math
import os
import re
import subprocess
import sys
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass, field
from datetime import date, datetime
from pathlib import Path
from typing import Any, Callable, Dict, Iterator, List, Optional, Sequence, Tuple

FACTORY_FILE = "factory.yaml"
PLAIN_WORDS = ".github/scripts/plain-words.txt"
OSV_CONFIG = ".github/osv-scanner.toml"
BRANCH_RE = re.compile(r"^(feat|quick)/([a-z0-9][a-z0-9-]{0,39})$")
CHORE_BRANCH_RE = re.compile(r"^chore/([a-z0-9][a-z0-9-]{0,39})$")
DEFAULT_CODE_PATHS = ["src", "app", "components", "lib", "tests"]

# Learn writes learnings.md after the merge in a PR of its own, so the release
# PR cannot carry it yet.
ARTIFACTS = {
    "full": ("brief.md", "concept.md", "spec.md", "plan.md", "evidence.md", "review.md", "log.md"),
    "quick": ("brief.md", "evidence.md", "review.md", "log.md"),
    "chore": ("brief.md", "evidence.md", "review.md", "log.md"),
}
# A4 works spike-first: brief.md replaces the concept, spec.md lists the slices (ADR-0011).
A4_DROPPED = ("concept.md", "plan.md")
VALUE_FIELDS = ("value_who", "value_signal", "value_source", "value_direction", "value_baseline",
                "value_target", "value_window", "value_guardrail")
RISK_FIELDS = ("risk_assumption", "risk_test", "risk_stop")
PRIORITIES = ("now", "next", "later", "never")
DECISION_LABELS = ("factory:concept-ok", "factory:plan-ok")
REQUIRED_CHECKS = ("ci", "security", "factory-gates")
ACTIONS_APP = "github-actions"
REVIEW_MARKER_RE = re.compile(r"<!--\s*(?:factory|golden-path):review\s+(\S+)\s*-->")
REVIEW_FINDINGS_RE = re.compile(
    r"(?im)^\s*(?:[#>*_-]+\s*)*Review:\s*(\d+)\s+offene[ns]?\s+Findings?\s+ab\s+[„\"'*_]*hoch[“\"'*_]*"
)
TEMPLATE_PLACEHOLDER_RE = re.compile(r"<\S(?:[^<>]*\S)?>")

# A stamp opens a comment and carries a version, so a project line that merely says "factory" is no stamp.
STAMP_RE = re.compile(r"^\s*(?:#|<!--)\s*factory\s+v?(\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.]+)?)")
# Copy policies of `init`: managed files are always ours, so a missing stamp is drift too.
MANAGED_FILES = (".github/scripts/factory_gates.py", ".github/scripts/plain-words.txt")
# Stamped files are ours while they carry the stamp in the first lines; without it they belong
# to the project. osv-scanner.toml is seeded once and then belongs to the project as well.
STAMPED_FILES = (
    ".github/workflows/ci.yml", ".github/workflows/security.yml", ".github/workflows/factory-gates.yml",
    ".github/workflows/review.yml", ".github/workflows/auto-merge.yml", ".github/workflows/deploy-check.yml",
    ".github/workflows/learn-reminder.yml", ".github/ISSUE_TEMPLATE/idee.yml", ".github/pull_request_template.md",
    "docs/factory/README.md", ".githooks/pre-commit", ".github/dependabot.yml",
)
# Files shared with project content: the stamp may sit anywhere in them.
MERGED_FILES = ("AGENTS.md", "CLAUDE.md", ".github/CODEOWNERS", "CODEOWNERS", "docs/CODEOWNERS")

ENV_SAMPLES = (".env", ".env.local", ".env.production.local", ".env.development", ".env.test",
               ".env.staging", ".env.preview", ".env.production")
ANYWHERE = ("", ".", "**", "./**", "/**")
CLAUDE_ACTION_RE = re.compile(r"^\s*-?\s*uses:\s*['\"]?anthropics/claude-code(?:-base)?-action\b", re.I)
AGENTS_BEGIN = "<!-- factory:begin"
AGENTS_END = "<!-- factory:end"

SKIP_DIRS = {"node_modules", ".git", ".next", "dist", "build", "coverage", "out", "__pycache__",
             ".venv", "venv", ".turbo", ".vercel"}
TEST_SUFFIXES = (".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".mts", ".cts", ".py")
JS_TEST_RE = re.compile(r"""\b(?:it|test|describe)(?:\.[A-Za-z]+)*\s*\(\s*(["'`])((?:\\.|(?!\1).)*)\1""")
PY_TEST_RE = re.compile(r"^\s*(?:async\s+)?def\s+(test\w*)\s*\(", re.M)
AC_LINE_RE = re.compile(r"^\s*[-*]\s+[*_`]*\s*AC-(\d+)\b", re.M)
VALUE_WINDOW_RE = re.compile(r"^\d+\s+Tage?$")
DUE_RE = re.compile(r"<!--\s*factory:wirkung-faellig\s+(\d{4}-\d{2}-\d{2})\s*-->")
REMINDED_MARKER = "<!-- factory:wirkung-erinnert -->"
LEARNED_LABEL = "factory:learned"
# Dependency bots write their pull request descriptions for developers, not for the product owner.
# Agents that open pull requests as github-actions[bot] are no dependency bots and stay checked.
DEPENDENCY_BOTS = ("dependabot[bot]", "renovate[bot]")

LOCKFILES = {
    "package.json": ("package-lock.json", "npm-shrinkwrap.json", "pnpm-lock.yaml", "yarn.lock", "bun.lock",
                     "bun.lockb"),
    "pyproject.toml": ("uv.lock", "poetry.lock", "pdm.lock", "Pipfile.lock", "requirements.txt"),
}

PASS, FAIL, WARN, OFF, NA = "bestanden", "Fehler", "Warnung", "abgeschaltet", "entfällt"
TITLES = {
    "artifacts": "Artefakte",
    "acceptance": "Akzeptanzkriterien",
    "decisions": "Entscheidungen",
    "value-signal": "Wert-Signal",
    "po-language": "PO-Texte",
    "harness": "Harness-Integrität",
    "rls": "RLS",
    "licenses": "Lizenzen",
    "dependencies": "Abhängigkeiten",
    "sast": "SAST",  # Semgrep runs in security.yml; the key is only accepted here
}
MAX_NOTES = 25

ApiFn = Callable[..., Any]


class ApiError(Exception):
    """A GitHub API call failed; status 0 means the request never got an answer."""

    def __init__(self, status: int, message: str):
        super().__init__(f"HTTP {status}: {message}" if status else message)
        self.status = status


class UsageError(Exception):
    pass


@dataclass
class GateResult:
    key: str
    title: str
    status: str = PASS
    notes: List[Tuple[str, str]] = field(default_factory=list)  # (error | warning | info, text)

    def fail(self, text: str) -> None:
        self.status = FAIL
        self.notes.append(("error", text))

    def warn(self, text: str) -> None:
        if self.status in (PASS, NA):
            self.status = WARN
        self.notes.append(("warning", text))

    def info(self, text: str) -> None:
        self.notes.append(("info", text))

    def not_applicable(self, text: str) -> "GateResult":
        self.status = NA
        self.notes.append(("info", text))
        return self


@dataclass
class Context:
    root: Path
    cfg: dict
    branch: Optional[str] = None
    base: Optional[str] = None
    pr_body: Optional[str] = None
    pr_author: Optional[str] = None
    plain_words: Optional[Path] = None
    github_repo: Optional[str] = None
    api: Optional[ApiFn] = None

    @property
    def feature(self) -> Optional[Tuple[str, str]]:
        return feature_from_branch(self.branch)


# --- flat YAML subset, same rules as factory_lib in the plugin -------------------------

def _strip_comment(line: str) -> str:
    quote = None
    for i, ch in enumerate(line):
        if ch in "\"'":
            if quote is None:
                quote = ch
            elif quote == ch:
                quote = None
        elif ch == "#" and quote is None and (i == 0 or line[i - 1].isspace()):
            return line[:i]
    return line


def _parse_value(raw: str) -> Any:
    value = raw.strip()
    if value.startswith("[") and value.endswith("]"):
        inner = value[1:-1].strip()
        return [_parse_value(part) for part in inner.split(",")] if inner else []
    if len(value) >= 2 and value[0] == value[-1] and value[0] in "\"'":
        return value[1:-1]
    return value


def parse_simple_yaml(text: str) -> dict:
    """Flat `key: value` lines, inline lists `[a, b]`, `#` comments."""
    result: dict = {}
    for raw in text.splitlines():
        line = _strip_comment(raw).rstrip()
        if not line.strip() or line[0] in " \t" or ":" not in line:
            continue
        key, _, value = line.partition(":")
        result[key.strip()] = _parse_value(value)
    return result


def split_frontmatter(text: str) -> Tuple[dict, str, int]:
    """(frontmatter, body, number of lines before the body) for a `---` block at the top."""
    lines = text.splitlines()
    if lines and lines[0].strip() == "---":
        for i in range(1, len(lines)):
            if lines[i].strip() == "---":
                return parse_simple_yaml("\n".join(lines[1:i])), "\n".join(lines[i + 1:]), i + 1
    return {}, text, 0


def read_text(path: Path) -> Optional[str]:
    try:
        return path.read_text(encoding="utf-8", errors="replace")
    except OSError:
        return None


def frontmatter(path: Path) -> dict:
    text = read_text(path)
    return split_frontmatter(text)[0] if text is not None else {}


def load_config(root: Path) -> Optional[dict]:
    text = read_text(root / FACTORY_FILE)
    return parse_simple_yaml(text) if text is not None else None


def cfg_str(cfg: dict, key: str) -> str:
    value = cfg.get(key)
    return str(value).strip() if value is not None else ""


def is_true(value: Any) -> bool:
    return str(value).strip().lower() == "true"


def is_a4(cfg: dict) -> bool:
    return cfg_str(cfg, "autonomy").upper() == "A4"


def a4_mode(cfg: dict) -> str:
    """shadow wins over A4: in shadow mode the factory only shows what it would do."""
    if is_true(cfg.get("a4_shadow", "false")):
        return "shadow"
    return "active" if is_a4(cfg) else "off"


def a4_placement_problem(cfg: dict) -> Optional[str]:
    """Why ownership, tier and deploy_access rule out A4; None when they allow it (ADR-0011, ADR-0012)."""
    ownership, tier, access = cfg_str(cfg, "ownership"), cfg_str(cfg, "tier"), cfg_str(cfg, "deploy_access")
    if tier == "intern" and (ownership == "privat" or (ownership == "oh-so" and access == "team")):
        return None
    return (f"autonomy: A4 gibt es nur mit tier: intern und ownership: privat (ADR-0011) oder ownership: oh-so mit "
            f"deploy_access: team (ADR-0012); hier stehen ownership: {ownership or 'leer'}, tier: {tier or 'leer'} "
            f"und deploy_access: {access or 'leer'}.")


def code_paths(cfg: dict) -> List[str]:
    paths = cfg.get("code_paths") or DEFAULT_CODE_PATHS
    if isinstance(paths, str):
        paths = [p.strip() for p in paths.split(",") if p.strip()]
    return [str(p).strip("/") for p in paths if str(p).strip("/")]


def feature_from_branch(branch: Optional[str]) -> Optional[Tuple[str, str]]:
    """(slug, track) for feat/<slug> (full) and quick/<slug> (quick)."""
    match = BRANCH_RE.match(branch or "")
    if not match:
        return None
    return match.group(2), ("quick" if match.group(1) == "quick" else "full")


def chore_from_branch(branch: Optional[str]) -> Optional[str]:
    """slug for chore/<slug>, else None. Never accepted for A4 auto-merge."""
    match = CHORE_BRANCH_RE.match(branch or "")
    return match.group(1) if match else None


def _changed_code_files(ctx: Context) -> List[str]:
    if not ctx.base:
        return []
    merge_base = git(ctx.root, "merge-base", ctx.base, "HEAD")
    if not merge_base:
        return []
    diff = git(ctx.root, "diff", "--name-only", merge_base.strip(), "HEAD", "--") or ""
    paths = code_paths(ctx.cfg)
    return [f for f in diff.splitlines() if f and not f.startswith("docs/factory/")
            and any(f == p or f.startswith(p + "/") for p in paths)]


def unfilled(value: Any) -> bool:
    text = "" if value is None else str(value).strip()
    return not text or bool(TEMPLATE_PLACEHOLDER_RE.search(text))


def parse_int(value: Any) -> Optional[int]:
    text = str(value).strip() if value is not None else ""
    return int(text) if re.fullmatch(r"\d+", text) else None


def parse_issue(value: Any) -> Optional[int]:
    text = str(value).strip() if value is not None else ""
    return int(text.lstrip("#")) if re.fullmatch(r"#?\d+", text) else None


# --- git, GitHub API and event -----------------------------------------------------

def git(root: Path, *args: str) -> Optional[str]:
    """stdout of a git command, or None on any failure."""
    try:
        out = subprocess.run(["git", *args], cwd=root, capture_output=True, encoding="utf-8",
                             errors="replace", timeout=60)
    except (OSError, subprocess.TimeoutExpired):
        return None
    return out.stdout if out.returncode == 0 else None


def current_branch(root: Path) -> Optional[str]:
    out = (git(root, "branch", "--show-current") or "").strip()
    return out or None


def default_base(root: Path, cfg: dict) -> Optional[str]:
    ref = f"origin/{cfg_str(cfg, 'default_branch') or 'main'}"
    return ref if git(root, "rev-parse", "--verify", "--quiet", ref) else None


def github_api(token: str, base_url: Optional[str] = None) -> ApiFn:
    """api(method, path, body=None) against the REST API; raises ApiError."""
    root = (base_url or os.environ.get("GITHUB_API_URL") or "https://api.github.com").rstrip("/")

    def call(method: str, path: str, body: Optional[dict] = None) -> Any:
        data = json.dumps(body).encode("utf-8") if body is not None else None
        request = urllib.request.Request(root + path, data=data, method=method)
        request.add_header("Accept", "application/vnd.github+json")
        request.add_header("Authorization", f"Bearer {token}")
        request.add_header("X-GitHub-Api-Version", "2022-11-28")
        request.add_header("User-Agent", "factory-gates")
        if data is not None:
            request.add_header("Content-Type", "application/json")
        try:
            with urllib.request.urlopen(request, timeout=30) as response:
                raw = response.read()
        except urllib.error.HTTPError as err:
            raise ApiError(err.code, err.read().decode("utf-8", "replace")[:300]) from None
        except (urllib.error.URLError, OSError) as err:
            raise ApiError(0, str(err)) from None
        try:
            return json.loads(raw) if raw else None
        except ValueError:
            raise ApiError(0, "Antwort ist kein JSON") from None

    return call


def api_get_pages(api: ApiFn, path: str, max_pages: int = 30) -> list:
    sep = "&" if "?" in path else "?"
    items: list = []
    for page in range(1, max_pages + 1):
        chunk = api("GET", f"{path}{sep}per_page=100&page={page}")
        if not isinstance(chunk, list):
            break
        items.extend(chunk)
        if len(chunk) < 100:
            break
    return items


def load_event() -> dict:
    path = os.environ.get("GITHUB_EVENT_PATH")
    if not path:
        return {}
    try:
        data = json.loads(Path(path).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    return data if isinstance(data, dict) else {}


# --- gate: artifacts per track -----------------------------------------------------------

def _no_feature(result: GateResult, branch: Optional[str]) -> GateResult:
    return result.not_applicable(f"Der Arbeitsstand {branch or '(unbekannt)'} gehört zu keinem Feature "
                                 "(feat/<slug> oder quick/<slug>).")


def _gate_chore_artifacts(ctx: Context, slug: str, result: GateResult) -> GateResult:
    folder = ctx.root / "docs" / "factory" / slug
    touched_code = _changed_code_files(ctx)
    if not touched_code and not (folder / "brief.md").is_file():
        return result.not_applicable(f"Reines Chore {slug} ohne Änderungen unter code_paths.")
    for name in ARTIFACTS["chore"]:
        if not (folder / name).is_file():
            result.fail(f"docs/factory/{slug}/{name} fehlt (Chore-Track mit Code-Änderungen).")
    brief = folder / "brief.md"
    if brief.is_file():
        fm = frontmatter(brief)
        if cfg_str(fm, "track") != "chore":
            result.fail(f"brief.md: track muss chore sein (steht: {cfg_str(fm, 'track') or 'leer'}).")
        if unfilled(fm.get("reason")) and unfilled(fm.get("scope")):
            result.fail("brief.md: Chore-Track braucht mindestens reason oder scope ohne Platzhalter.")
    review = folder / "review.md"
    if review.is_file():
        count = parse_int(frontmatter(review).get("open_high_findings"))
        if count is None:
            result.fail("review.md: open_high_findings fehlt oder ist keine Zahl.")
        elif count > 0:
            result.fail(f"review.md meldet {count} offene Findings ab „hoch“; erst beheben, dann übernehmen.")
    if result.status == PASS:
        result.info(f"Chore-Track {slug}: Pflicht-Artefakte und Review vorhanden.")
    return result


def gate_artifacts(ctx: Context) -> GateResult:
    result = GateResult("artifacts", TITLES["artifacts"])
    feature = ctx.feature
    if feature is None:
        chore_slug = chore_from_branch(ctx.branch)
        if chore_slug is not None:
            return _gate_chore_artifacts(ctx, chore_slug, result)
        return _no_feature(result, ctx.branch)
    slug, track = feature
    folder = ctx.root / "docs" / "factory" / slug
    spike_first = track == "full" and is_a4(ctx.cfg)
    required = [name for name in ARTIFACTS[track] if not (spike_first and name in A4_DROPPED)]
    if track == "quick":
        track_name = "Quick-Track"
    else:
        track_name = "Full-Track in A4" if spike_first else "Full-Track"
    for name in required:
        if not (folder / name).is_file():
            result.fail(f"docs/factory/{slug}/{name} fehlt ({track_name}).")

    brief = folder / "brief.md"
    if brief.is_file():
        fm = frontmatter(brief)
        if parse_issue(fm.get("issue")) is None:
            result.fail("brief.md: Pflichtfeld issue fehlt oder ist keine Nummer (Beispiel: issue: 42, ohne #).")
        priority = cfg_str(fm, "priority")
        if priority not in PRIORITIES:
            result.fail(f"brief.md: priority muss now, next, later oder never sein (steht: {priority or 'leer'}).")
        empty = [key for key in VALUE_FIELDS + RISK_FIELDS if unfilled(fm.get(key))]
        if empty:
            result.fail("brief.md: Pflichtfelder leer oder mit Platzhalter: " + ", ".join(empty) + ".")
        window = cfg_str(fm, "value_window")
        if "value_window" not in empty and not VALUE_WINDOW_RE.match(window):
            result.fail(f"brief.md: value_window braucht das Format „<Zahl> Tage“ (steht: {window}); "
                        "daraus berechnet die Factory, wann sie nach der Wirkung fragt.")

    review = folder / "review.md"
    if review.is_file():
        raw = frontmatter(review).get("open_high_findings")
        count = parse_int(raw)
        if count is None:
            result.fail("review.md: open_high_findings fehlt oder ist keine Zahl.")
        elif count > 0:
            result.fail(f"review.md meldet {count} offene Findings ab „hoch“; erst beheben, dann übernehmen.")

    if result.status == PASS:
        result.info(f"{track_name} {slug}: alle Pflicht-Artefakte und Pflichtfelder vorhanden.")
    return result


# --- gate: every acceptance criterion is named by a test -----------------------------------

def acceptance_ids(spec_text: str) -> List[str]:
    seen: List[str] = []
    for number in AC_LINE_RE.findall(spec_text):
        ac = f"AC-{int(number)}"
        if ac not in seen:
            seen.append(ac)
    return seen


def collect_test_names(root: Path, paths: Sequence[str]) -> List[str]:
    """Titles of it/test/describe calls and names of Python test functions under the code paths."""
    names: List[str] = []
    seen = set()
    for rel in paths:
        base = root / rel
        if base.is_file():
            candidates = [base]
        elif base.is_dir():
            candidates = []
            for dirpath, dirnames, filenames in os.walk(base):
                dirnames[:] = sorted(d for d in dirnames if d not in SKIP_DIRS)
                candidates.extend(Path(dirpath) / name for name in sorted(filenames) if name.endswith(TEST_SUFFIXES))
        else:
            continue
        for path in candidates:
            key = path.resolve()
            if key in seen:
                continue
            seen.add(key)
            text = read_text(path) or ""
            if path.suffix == ".py":
                names.extend(PY_TEST_RE.findall(text))
            else:
                names.extend(match.group(2) for match in JS_TEST_RE.finditer(text))
    return names


def ac_pattern(ac: str) -> "re.Pattern[str]":
    number = ac.split("-", 1)[1]
    return re.compile(rf"(?<![A-Za-z0-9])AC[-_ ]?{number}(?![0-9])", re.I)


def gate_acceptance(ctx: Context) -> GateResult:
    result = GateResult("acceptance", TITLES["acceptance"])
    feature = ctx.feature
    if feature is None:
        return _no_feature(result, ctx.branch)
    slug, track = feature
    if track == "quick":
        return result.not_applicable("Quick-Track: keine spec.md, die Tests nennen das Issue.")
    spec = ctx.root / "docs" / "factory" / slug / "spec.md"
    if not spec.is_file():
        result.fail("spec.md fehlt; ohne Spec lassen sich die Akzeptanzkriterien nicht prüfen.")
        return result
    ids = acceptance_ids(read_text(spec) or "")
    if not ids:
        result.fail("spec.md enthält keine Akzeptanzkriterien im Format „- AC-1: …“.")
        return result
    paths = code_paths(ctx.cfg)
    names = collect_test_names(ctx.root, paths)
    missing = [ac for ac in ids if not any(ac_pattern(ac).search(name) for name in names)]
    for ac in missing:
        result.fail(f"{ac} kommt in keinem Testnamen unter {', '.join(paths)} vor (Beispiel: test(\"{ac}: …\"), "
                    f"in Python test_{ac.lower().replace('-', '')}_…).")
    if not missing:
        result.info(f"{len(ids)} Akzeptanzkriterien, jedes nennt mindestens ein Test im Namen.")
    return result


# --- gate: human decisions on the issue -----------------------------------------------------

def label_state(events: Sequence[dict]) -> Dict[str, dict]:
    """Last labeled or unlabeled event per label, with the actor who caused it."""
    state: Dict[str, dict] = {}
    for event in events:
        if not isinstance(event, dict) or event.get("event") not in ("labeled", "unlabeled"):
            continue
        name = (event.get("label") or {}).get("name")
        if not name:
            continue
        actor = event.get("actor") or {}
        state[name] = {"event": event["event"], "login": actor.get("login") or "unbekannt",
                       "type": actor.get("type") or "unbekannt"}
    return state


def gate_decisions(ctx: Context) -> GateResult:
    result = GateResult("decisions", TITLES["decisions"])
    feature = ctx.feature
    if feature is None:
        return _no_feature(result, ctx.branch)
    slug, track = feature
    if track == "quick":
        return result.not_applicable("Quick-Track: Übergabe und Plan-Freigabe gibt es dort nicht.")
    if is_a4(ctx.cfg):
        return result.not_applicable("A4: Die Gates an Konzept und Plan entfallen (ADR-0011).")
    issue = parse_issue(frontmatter(ctx.root / "docs" / "factory" / slug / "brief.md").get("issue"))
    if issue is None:
        result.fail("brief.md nennt kein Issue; ohne Issue lassen sich die Freigaben nicht prüfen.")
        return result
    if not ctx.github_repo:
        result.fail("GITHUB_REPOSITORY fehlt; die Freigaben am Issue lassen sich nicht prüfen.")
        return result
    if ctx.api is None:
        result.fail("GITHUB_TOKEN fehlt; die Freigaben am Issue lassen sich nicht prüfen.")
        return result
    try:
        events = api_get_pages(ctx.api, f"/repos/{ctx.github_repo}/issues/{issue}/timeline")
    except ApiError as err:
        result.fail(f"Verlauf von Issue #{issue} nicht lesbar ({err}).")
        return result
    state = label_state(events)
    for label in DECISION_LABELS:
        entry = state.get(label)
        if entry is None or entry["event"] != "labeled":
            result.fail(f"Label {label} fehlt an Issue #{issue}; setzen kann es nur ein Mensch "
                        "(/factory:approve oder in GitHub).")
        elif entry["type"] != "User":
            result.fail(f"Label {label} an Issue #{issue} hat zuletzt {entry['login']} gesetzt (Typ {entry['type']}); "
                        "es zählt nur, wenn ein Mensch es setzt.")
        else:
            result.info(f"{label} an Issue #{issue} gesetzt von {entry['login']}.")
    return result


# --- gate: value signal only changes together with the concept -----------------------------

def gate_value_signal(ctx: Context) -> GateResult:
    result = GateResult("value-signal", TITLES["value-signal"])
    feature = ctx.feature
    if feature is None:
        return _no_feature(result, ctx.branch)
    slug = feature[0]
    if not ctx.base:
        result.fail("Kein Vergleichsstand: im Pull Request laufen lassen oder --base angeben.")
        return result
    merge_base = git(ctx.root, "merge-base", ctx.base, "HEAD")
    if not merge_base:
        result.fail(f"Vergleichsstand {ctx.base} fehlt im Checkout; der Workflow braucht fetch-depth: 0.")
        return result
    merge_base = merge_base.strip()
    rel = f"docs/factory/{slug}/brief.md"
    before_text = git(ctx.root, "show", f"{merge_base}:{rel}")
    if before_text is None:
        result.info("brief.md ist neu in diesem Pull Request; die ersten Werte gelten als Intake.")
        return result
    before = split_frontmatter(before_text)[0]
    after = frontmatter(ctx.root / rel)
    keys = sorted(k for k in set(before) | set(after) if k.startswith(("value_", "risk_")))
    changed = [k for k in keys if str(before.get(k, "")).strip() != str(after.get(k, "")).strip()]
    if not changed:
        result.info("Wert-Signal und riskanteste Annahme sind unverändert.")
        return result
    diff = git(ctx.root, "diff", "--name-only", merge_base, "HEAD", "--") or ""
    if f"docs/factory/{slug}/concept.md" in diff.splitlines():
        result.info(f"Geändert: {', '.join(changed)}; concept.md ist im selben Pull Request geändert.")
    else:
        result.fail(f"brief.md ändert {', '.join(changed)}, concept.md bleibt unverändert. Diese Felder ändert nur "
                    "die Station Konzept: Änderung zurücknehmen oder im Konzept mit dem PO klären.")
    return result


# --- gate: texts for the product owner ------------------------------------------------------

@dataclass(frozen=True)
class Term:
    term: str
    translation: str
    pattern: "re.Pattern[str]"


HTML_COMMENT_RE = re.compile(r"<!--.*?-->", re.S)
URL_RE = re.compile(r"https?://[^\s)>\]]+")


def load_plain_words(path: Path) -> List[Term]:
    """`begriff = übersetzung` per line; `#` starts a comment line."""
    terms: List[Term] = []
    for raw in (read_text(path) or "").splitlines():
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        term, _, translation = line.partition("=")
        term, translation = term.strip(), translation.strip()
        if not term:
            continue
        body = r"\s+".join(re.escape(part) for part in term.split())
        terms.append(Term(term, translation, re.compile(rf"(?<!\w){body}(?!\w)", re.IGNORECASE)))
    return terms


def po_section(text: str) -> str:
    """What the factory writes for the PO: up to the first <details> line, without HTML comments,
    links and quote lines (`>` holds the PO's own words)."""
    text = HTML_COMMENT_RE.sub(lambda m: "\n" * m.group(0).count("\n"), text)
    kept = []
    for line in text.splitlines():
        stripped = line.strip()
        if stripped.lower().startswith("<details"):
            break
        kept.append("" if stripped.startswith(">") else URL_RE.sub(" ", line))
    return "\n".join(kept)


def find_terms(text: str, terms: Sequence[Term]) -> List[Tuple[int, str, Term]]:
    """(line, matched text, term); the longest term wins where two overlap."""
    hits: List[Tuple[int, str, Term]] = []
    for lineno, line in enumerate(text.splitlines(), start=1):
        found = [(m.start(), m.end(), m.group(0), term) for term in terms for m in term.pattern.finditer(line)]
        found.sort(key=lambda item: (-(item[1] - item[0]), item[0]))
        taken: List[Tuple[int, int]] = []
        for start, end, matched, term in found:
            if any(start < t_end and t_start < end for t_start, t_end in taken):
                continue
            taken.append((start, end))
            hits.append((lineno, matched, term))
    return sorted(hits, key=lambda hit: hit[0])


def tracked_markdown(root: Path) -> List[Path]:
    out = git(root, "ls-files", "-z", "--", "*.md")
    if out is None:
        return sorted(p for p in root.rglob("*.md") if not set(p.relative_to(root).parts) & SKIP_DIRS)
    return [root / rel for rel in out.split("\0") if rel]


def _hit_text(where: str, matched: str, term: Term) -> str:
    better = f" → „{term.translation}“" if term.translation else ""
    return f"{where}: „{matched}“{better}"


def gate_po_language(ctx: Context) -> GateResult:
    result = GateResult("po-language", TITLES["po-language"])
    words = ctx.plain_words or ctx.root / PLAIN_WORDS
    if not words.is_file():
        result.fail(f"Begriffsliste {PLAIN_WORDS} fehlt; /factory:init legt sie an.")
        return result
    terms = load_plain_words(words)
    if not terms:
        result.warn(f"Begriffsliste {PLAIN_WORDS} ist leer.")
        return result
    files = []
    for path in tracked_markdown(ctx.root):
        text = read_text(path)
        if text is None:
            continue
        fm, body, offset = split_frontmatter(text)
        if cfg_str(fm, "audience") != "po":
            continue
        files.append(path)
        rel = path.relative_to(ctx.root).as_posix()
        for lineno, matched, term in find_terms(po_section(body), terms):
            result.fail(_hit_text(f"{rel}:{offset + lineno}", matched, term))
    body_checked = ctx.pr_body is not None and ctx.pr_author not in DEPENDENCY_BOTS
    if body_checked:
        for lineno, matched, term in find_terms(po_section(ctx.pr_body), terms):
            result.fail(_hit_text(f"PR-Beschreibung, Zeile {lineno}", matched, term))
    elif ctx.pr_body is not None:
        result.info(f"Die PR-Beschreibung stammt von {ctx.pr_author} und richtet sich an Entwickler; "
                    "geprüft wurden nur Dateien.")
    else:
        result.info("Keine PR-Beschreibung im Kontext; geprüft wurden nur Dateien.")
    if result.status == PASS:
        scope = f"{len(files)} Datei(en) mit audience: po" + (" und die PR-Beschreibung" if body_checked else "")
        result.info(f"{scope} ohne Begriffe aus der Liste.")
    return result


# --- gate: harness integrity -----------------------------------------------------------------

def env_deny_gaps(settings: Any) -> List[str]:
    """.env samples that no Read deny rule in .claude/settings.json covers."""
    rules: List[str] = []
    if isinstance(settings, dict) and isinstance(settings.get("permissions"), dict):
        deny = settings["permissions"].get("deny")
        if isinstance(deny, list):
            rules = [rule.strip() for rule in deny if isinstance(rule, str)]
    names = []
    for rule in rules:
        match = re.fullmatch(r"Read\((.+)\)", rule)
        if match:
            directory, _, name = match.group(1).strip().rpartition("/")
            if directory in ANYWHERE:
                names.append(name)
    return [sample for sample in ENV_SAMPLES if not any(fnmatch.fnmatchcase(sample, n) for n in names)]


def workflows_using_claude_action(root: Path) -> List[str]:
    hits = []
    folder = root / ".github" / "workflows"
    if not folder.is_dir():
        return hits
    for path in sorted(list(folder.glob("*.yml")) + list(folder.glob("*.yaml"))):
        for lineno, line in enumerate((read_text(path) or "").splitlines(), start=1):
            if CLAUDE_ACTION_RE.match(line):
                hits.append(f"{path.relative_to(root).as_posix()}:{lineno}")
    return hits


def find_stamp(path: Path, head_only: bool) -> Optional[str]:
    lines = (read_text(path) or "").splitlines()
    for line in lines[:5] if head_only else lines:
        match = STAMP_RE.search(line)
        if match:
            return match.group(1)
    return None


def version_drift(root: Path, cfg: dict) -> List[str]:
    version = cfg_str(cfg, "factory_version")
    if not version:
        return ["factory.yaml nennt keine factory_version; die Versionsstempel lassen sich nicht vergleichen."]
    notes = []
    files = [(rel, True) for rel in MANAGED_FILES + STAMPED_FILES] + [(rel, False) for rel in MERGED_FILES]
    for rel, head_only in files:
        path = root / rel
        if not path.is_file():
            continue
        stamp = find_stamp(path, head_only)
        if stamp is None:
            if rel in MANAGED_FILES:
                notes.append(f"{rel} trägt keinen Versionsstempel factory; /factory:init bringt die Datei "
                             f"auf den Stand {version}.")
        elif stamp != version:
            notes.append(f"{rel} trägt factory {stamp}, factory.yaml nennt {version}; /factory:init "
                         "bringt die Datei auf den Stand.")
    return notes


def gate_harness(ctx: Context) -> GateResult:
    result = GateResult("harness", TITLES["harness"])
    cfg = ctx.cfg
    settings = ctx.root / ".claude" / "settings.json"
    if not settings.is_file():
        result.fail(".claude/settings.json fehlt und mit ihr die deny-Regeln für .env-Dateien.")
    else:
        try:
            data = json.loads(read_text(settings) or "")
        except ValueError:
            result.fail(".claude/settings.json ist kein gültiges JSON.")
        else:
            gaps = env_deny_gaps(data)
            if gaps:
                result.fail(".claude/settings.json: deny-Regel fehlt für " + ", ".join(gaps)
                            + " (Beispiel: \"Read(**/.env)\").")

    tier = cfg_str(cfg, "tier")
    autonomy = cfg_str(cfg, "autonomy").upper()
    if tier == "kunde-restriktiv":
        for hit in workflows_using_claude_action(ctx.root):
            result.fail(f"{hit} nutzt anthropics/claude-code-action; in kunde-restriktiv verarbeitet kein "
                        "Dienst von Anthropic den Code (ADR-0006).")
        if autonomy in ("A3", "A4"):
            result.fail(f"autonomy: {autonomy} passt nicht zu tier: kunde-restriktiv; dort gilt höchstens A2 "
                        "(ADR-0006).")
        if is_true(cfg.get("cross_model_review")):
            result.fail("cross_model_review: true passt nicht zu tier: kunde-restriktiv; dort verarbeitet kein "
                        "externes KI-Modell den Code (ADR-0006).")
    if autonomy == "A4":
        problem = a4_placement_problem(cfg)
        if problem:
            result.fail(problem)

    for note in version_drift(ctx.root, cfg):
        result.warn(note)
    if result.status == PASS:
        result.info("deny-Regeln für .env-Dateien vorhanden, Workflows und Autonomie passen zur Stufe, "
                    "Versionsstempel aktuell.")
    return result


GATES: Tuple[Tuple[str, Callable[[Context], GateResult]], ...] = (
    ("artifacts", gate_artifacts),
    ("acceptance", gate_acceptance),
    ("decisions", gate_decisions),
    ("value-signal", gate_value_signal),
    ("po-language", gate_po_language),
    ("harness", gate_harness),
)


def parse_skip(raw: Optional[str]) -> set:
    names = {part.strip() for part in (raw or "").split(",") if part.strip()}
    unknown = sorted(names - set(TITLES))
    if unknown:
        raise UsageError(f"Unbekannte Prüfung: {', '.join(unknown)}. Gültig sind: {', '.join(TITLES)}.")
    return names


def skipped(key: str) -> GateResult:
    result = GateResult(key, TITLES[key], OFF)
    result.info("Abgeschaltet über --skip oder die Variable FACTORY_GATES_SKIP.")
    return result


def run_gates(ctx: Context, skip: set) -> List[GateResult]:
    return [skipped(key) if key in skip else gate(ctx) for key, gate in GATES]


# --- security: row level security ---------------------------------------------------------------

SQL_NAME = r'(?:"[^"]+"|[A-Za-z_][\w$]*)(?:\s*\.\s*(?:"[^"]+"|[A-Za-z_][\w$]*))?'
CREATE_TABLE_RE = re.compile(r"^\s*create\s+(?:(?:global|local)\s+)?(temp|temporary|unlogged)?\s*table\s+"
                             r"(?:if\s+not\s+exists\s+)?(" + SQL_NAME + ")", re.I)
ALTER_TABLE_RE = re.compile(r"^\s*alter\s+table\s+(?:if\s+exists\s+)?(?:only\s+)?(" + SQL_NAME + r")(.*)$",
                            re.I | re.S)
DROP_TABLE_RE = re.compile(r"^\s*drop\s+table\s+(?:if\s+exists\s+)?(.*)$", re.I | re.S)
RENAME_RE = re.compile(r"^\*?\s*rename\s+to\s+(" + SQL_NAME + ")", re.I)
RLS_ACTION_RE = re.compile(r"\b(enable|disable)\s+row\s+level\s+security\b", re.I)
DOLLAR_RE = re.compile(r"\$([A-Za-z_][A-Za-z0-9_]*)?\$")


def strip_sql(text: str) -> str:
    """SQL without comments, string literals and dollar-quoted bodies."""
    out: List[str] = []
    i, n = 0, len(text)
    while i < n:
        if text.startswith("--", i):
            end = text.find("\n", i)
            i = n if end < 0 else end
            continue
        if text.startswith("/*", i):
            end = text.find("*/", i + 2)
            i = n if end < 0 else end + 2
            out.append(" ")
            continue
        ch = text[i]
        if ch == "'":
            j = i + 1
            while j < n:
                if text[j] == "'" and j + 1 < n and text[j + 1] == "'":
                    j += 2
                    continue
                if text[j] == "'":
                    break
                j += 1
            i = j + 1
            out.append("''")
            continue
        if ch == "$":
            match = DOLLAR_RE.match(text, i)
            if match:
                end = text.find(match.group(0), match.end())
                i = n if end < 0 else end + len(match.group(0))
                out.append("''")
                continue
        if ch == '"':
            end = text.find('"', i + 1)
            end = n - 1 if end < 0 else end
            out.append(text[i:end + 1])
            i = end + 1
            continue
        out.append(ch)
        i += 1
    return "".join(out)


def sql_table(raw: str) -> str:
    parts = [part.strip().strip('"').lower() for part in raw.split(".")]
    return ".".join(parts) if len(parts) > 1 else f"public.{parts[0]}"


def rls_state(files: Sequence[Tuple[str, str]]) -> Dict[str, dict]:
    """Table -> {"file", "rls"} after running every migration in order."""
    tables: Dict[str, dict] = {}
    for rel, text in files:
        for statement in strip_sql(text).split(";"):
            match = CREATE_TABLE_RE.match(statement)
            if match:
                if (match.group(1) or "").lower() not in ("temp", "temporary"):
                    tables.setdefault(sql_table(match.group(2)), {"file": rel, "rls": False})
                continue
            match = ALTER_TABLE_RE.match(statement)
            if match:
                name, rest = sql_table(match.group(1)), match.group(2).strip()
                rename = RENAME_RE.match(rest)
                if rename and name in tables:
                    new = name.rsplit(".", 1)[0] + "." + rename.group(1).strip().strip('"').lower()
                    tables[new] = tables.pop(name)
                    continue
                for action in RLS_ACTION_RE.findall(rest):
                    if name in tables:
                        tables[name]["rls"] = action.lower() == "enable"
                continue
            match = DROP_TABLE_RE.match(statement)
            if match:
                targets = re.sub(r"\b(cascade|restrict)\b", "", match.group(1), flags=re.I)
                for raw in targets.split(","):
                    if raw.strip():
                        tables.pop(sql_table(raw.strip()), None)
    return tables


def check_rls(root: Path) -> GateResult:
    result = GateResult("rls", TITLES["rls"])
    if not (root / "supabase").is_dir():
        return result.not_applicable("Kein Ordner supabase/.")
    folder = root / "supabase" / "migrations"
    paths = sorted(folder.glob("*.sql")) if folder.is_dir() else []
    if not paths:
        return result.not_applicable("Keine Migrationen unter supabase/migrations.")
    files = [(p.relative_to(root).as_posix(), read_text(p) or "") for p in paths]
    tables = rls_state(files)
    missing = sorted(name for name, info in tables.items() if not info["rls"])
    for name in missing:
        result.fail(f"Tabelle {name} ({tables[name]['file']}) ohne Row Level Security: "
                    f"„alter table {name} enable row level security;“ und passende Policies ergänzen.")
    if not missing:
        result.info(f"{len(tables)} Tabelle(n) aus {len(paths)} Migration(en), alle mit Row Level Security.")
    return result


# --- security: licenses ---------------------------------------------------------------------------

def _scandir(path: Any) -> List[os.DirEntry]:
    try:
        return sorted(os.scandir(path), key=lambda entry: entry.name)
    except OSError:
        return []


def package_manifests(node_modules: Path) -> Iterator[Path]:
    """package.json of every installed package, npm and pnpm layout, nested node_modules included."""
    stack = [node_modules]
    visited = set()
    while stack:
        folder = stack.pop()
        real = os.path.realpath(folder)
        if real in visited:
            continue
        visited.add(real)
        for entry in _scandir(folder):
            if entry.name == ".pnpm":
                stack.extend(Path(sub.path) / "node_modules" for sub in _scandir(entry.path))
                continue
            if entry.name.startswith("."):
                continue
            packages = [Path(sub.path) for sub in _scandir(entry.path)] if entry.name.startswith("@") \
                else [Path(entry.path)]
            for package in packages:
                manifest = package / "package.json"
                if manifest.is_file():
                    yield manifest
                if (package / "node_modules").is_dir():
                    stack.append(package / "node_modules")


def manifest_license(data: dict) -> str:
    value = data.get("license")
    if isinstance(value, dict):
        value = value.get("type")
    if isinstance(value, str) and value.strip():
        return value.strip()
    legacy = data.get("licenses")
    if isinstance(legacy, list):
        types = [item.get("type") if isinstance(item, dict) else item for item in legacy]
        types = [t.strip() for t in types if isinstance(t, str) and t.strip()]
        if types:
            return types[0] if len(types) == 1 else "(" + " OR ".join(types) + ")"
    return ""


def _split_top(expr: str, operator: str) -> List[str]:
    """Split on an SPDX operator outside parentheses; SPDX operators are upper case."""
    parts, depth, start = [], 0, 0
    for match in re.finditer(r"\(|\)|(?<![\w.+-])" + operator + r"(?![\w.+-])", expr):
        token = match.group(0)
        if token == "(":
            depth += 1
        elif token == ")":
            depth -= 1
        elif depth == 0:
            parts.append(expr[start:match.start()])
            start = match.end()
    parts.append(expr[start:])
    return [part.strip() for part in parts if part.strip()]


def _strip_parens(expr: str) -> str:
    expr = expr.strip()
    while expr.startswith("(") and expr.endswith(")"):
        depth = 0
        for i, ch in enumerate(expr):
            if ch == "(":
                depth += 1
            elif ch == ")":
                depth -= 1
            if depth == 0 and i < len(expr) - 1:
                return expr
        expr = expr[1:-1].strip()
    return expr


def license_denied(expr: str) -> bool:
    """True for GPL or AGPL; an SPDX OR is allowed as soon as one alternative is."""
    expr = _strip_parens(expr)
    if not expr:
        return False
    alternatives = _split_top(expr, "OR")
    if len(alternatives) > 1:
        return all(license_denied(alternative) for alternative in alternatives)
    conjuncts = _split_top(expr, "AND")
    if len(conjuncts) > 1:
        return any(license_denied(conjunct) for conjunct in conjuncts)
    leaf = re.split(r"\s+WITH\s+", expr)[0].strip()
    if re.match(r"A?GPL", leaf, re.I):
        return True
    return bool(re.search(r"general public license", leaf, re.I)) and not re.search(r"lesser|library", leaf, re.I)


def check_licenses(root: Path) -> GateResult:
    result = GateResult("licenses", TITLES["licenses"])
    if not (root / "package.json").is_file():
        return result.not_applicable("Kein package.json; die Prüfung gilt für Node-Projekte.")
    node_modules = root / "node_modules"
    if not node_modules.is_dir():
        result.fail("node_modules fehlt; vor der Prüfung die Abhängigkeiten installieren.")
        return result
    seen, read, denied = set(), set(), []
    for manifest in package_manifests(node_modules):
        real = os.path.realpath(manifest)
        if real in read:
            continue
        read.add(real)
        try:
            data = json.loads(manifest.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            continue
        if not isinstance(data, dict) or not data.get("name"):
            continue
        key = (data.get("name"), data.get("version"))
        if key in seen:
            continue
        seen.add(key)
        license_text = manifest_license(data)
        if license_text and license_denied(license_text):
            denied.append(f"{key[0]}@{key[1]}: {license_text}")
    for entry in sorted(denied):
        result.fail(f"{entry} (GPL und AGPL sind gesperrt).")
    if not denied:
        result.info(f"{len(seen)} Pakete geprüft, keines unter GPL oder AGPL.")
    return result


# --- security: osv-scanner results and exceptions ------------------------------------------------

def _toml_value(raw: str) -> Any:
    raw = raw.strip()
    if len(raw) >= 2 and raw[0] == raw[-1] and raw[0] in "\"'":
        return raw[1:-1]
    if raw in ("true", "false"):
        return raw == "true"
    return raw


def parse_osv_entries(text: str) -> List[dict]:
    """[[IgnoredVulns]] and [[PackageOverrides]] entries of osv-scanner.toml (flat keys only)."""
    entries: List[dict] = []
    current: Optional[dict] = None
    for number, raw in enumerate(text.splitlines(), start=1):
        line = _strip_comment(raw).strip()
        if not line:
            continue
        header = re.fullmatch(r"\[\[\s*([A-Za-z0-9_.-]+)\s*\]\]", line)
        if header:
            current = {"_table": header.group(1), "_line": number}
            entries.append(current)
            continue
        if line.startswith("["):
            current = None
            continue
        if current is not None and "=" in line:
            key, _, value = line.partition("=")
            current[key.strip().strip('"')] = _toml_value(value)
    return entries


def _parse_date(value: Any) -> Optional[date]:
    text = str(value).strip() if value is not None else ""
    try:
        return datetime.strptime(text[:10], "%Y-%m-%d").date()
    except ValueError:
        return None


def osv_exception_problems(entries: Sequence[dict], today: date) -> List[Tuple[str, str]]:
    problems = []
    for entry in entries:
        table = entry.get("_table")
        if table == "IgnoredVulns":
            what = f"Ausnahme {entry.get('id') or '(ohne id)'}"
        elif table == "PackageOverrides" and (entry.get("ignore") is True or entry.get("vulnerability.ignore") is True):
            what = f"Paket-Ausnahme {entry.get('name') or '(ohne Namen)'}"
        else:
            continue
        where = f"{OSV_CONFIG}, Zeile {entry.get('_line')}"
        until = _parse_date(entry.get("effectiveUntil") or entry.get("ignoreUntil"))
        if until is None:
            problems.append(("error", f"{what} ({where}) hat kein Ablaufdatum (ignoreUntil oder effectiveUntil)."))
        elif until < today:
            problems.append(("warning", f"{what} ist seit {until.isoformat()} abgelaufen und greift nicht mehr; "
                                        "Eintrag entfernen."))
        if not str(entry.get("reason") or "").strip():
            problems.append(("error", f"{what} ({where}) nennt keinen Grund (reason)."))
    return problems


def _score(value: Any) -> Optional[float]:
    try:
        return float(str(value).strip())
    except ValueError:
        return None


def osv_findings(data: Any, min_cvss: float) -> Tuple[List[str], List[str]]:
    """(blocking, minor) vulnerability groups from osv-scanner JSON."""
    blocking: List[str] = []
    minor: List[str] = []
    results = data.get("results") if isinstance(data, dict) else None
    for result in results or []:
        for package in result.get("packages") or []:
            info = package.get("package") or {}
            vulns = {v.get("id"): v for v in package.get("vulnerabilities") or [] if isinstance(v, dict)}
            groups = package.get("groups") or [{"ids": [vid]} for vid in vulns]
            for group in groups:
                ids = [str(i) for i in group.get("ids") or []]
                label = f"{info.get('name')}@{info.get('version')} ({', '.join(ids)})"
                score = _score(group.get("max_severity"))
                severities = {str(((vulns.get(i) or {}).get("database_specific") or {}).get("severity", "")).upper()
                              for i in ids}
                if score is not None:
                    (blocking if score >= min_cvss else minor).append(f"{label}: CVSS {score:g}")
                elif any(i.startswith("MAL-") for i in ids):
                    blocking.append(f"{label}: Schadpaket")
                elif severities & {"HIGH", "CRITICAL"}:
                    blocking.append(f"{label}: Schweregrad {'/'.join(sorted(severities & {'HIGH', 'CRITICAL'}))} "
                                    "ohne CVSS-Wert")
                else:
                    minor.append(f"{label}: ohne CVSS-Wert")
    return blocking, minor


def check_osv(root: Path, results: Path, config: Optional[Path] = None, min_cvss: float = 7.0,
              today: Optional[date] = None) -> GateResult:
    result = GateResult("dependencies", TITLES["dependencies"])
    for manifest, locks in LOCKFILES.items():
        if (root / manifest).is_file() and not any((root / lock).is_file() for lock in locks):
            result.fail(f"{manifest} ohne Lockfile; erwartet wird eine dieser Dateien: {', '.join(locks)}.")
    config = config or root / OSV_CONFIG
    if config.is_file():
        for level, text in osv_exception_problems(parse_osv_entries(read_text(config) or ""), today or date.today()):
            result.fail(text) if level == "error" else result.warn(text)
    else:
        result.fail(f"{OSV_CONFIG} fehlt; /factory:init legt die Datei an.")

    if not results.is_file() or results.stat().st_size == 0:
        present = [lock for locks in LOCKFILES.values() for lock in locks if (root / lock).is_file()]
        if present:
            result.fail("osv-scanner hat kein Ergebnis geschrieben, obwohl Lockfiles da sind "
                        f"({', '.join(present)}); der Schritt davor nennt die Ursache.")
        else:
            result.info("Keine Lockfiles gefunden; nichts zu prüfen.")
        return result
    try:
        data = json.loads(read_text(results) or "")
    except ValueError:
        result.fail(f"{results.name} ist kein gültiges JSON.")
        return result
    blocking, minor = osv_findings(data, min_cvss)
    for text in blocking:
        result.fail(f"{text}. Ab CVSS {min_cvss:g} gesperrt: Update einspielen oder befristete Ausnahme in "
                    f"{OSV_CONFIG}.")
    for text in minor:
        result.warn(f"{text} (unter der Schwelle CVSS {min_cvss:g}).")
    if result.status == PASS:
        result.info(f"Keine bekannte Schwachstelle ab CVSS {min_cvss:g}.")
    return result


# --- A4: auto-merge policy -------------------------------------------------------------------------

def is_harness_path(path: str, extra: Sequence[str] = ()) -> bool:
    if (path in ("factory.yaml", "CODEOWNERS", "docs/CODEOWNERS", "CLAUDE.md", ".mcp.json", ".npmrc")
            or path.startswith((".claude/", ".github/", ".githooks/"))
            or path.endswith("/CLAUDE.md")):
        return True
    for pattern in extra:
        entry = str(pattern).strip().lstrip("/")
        if not entry:
            continue
        if entry.endswith("/") and path.startswith(entry):
            return True
        if path == entry or fnmatch.fnmatch(path, entry):
            return True
    return False


def managed_block(text: Optional[str]) -> Optional[str]:
    if text is None:
        return None
    lines, inside, block = text.splitlines(), False, []
    for line in lines:
        stripped = line.strip()
        if stripped.startswith(AGENTS_BEGIN):
            inside = True
            continue
        if stripped.startswith(AGENTS_END):
            return "\n".join(block)
        if inside:
            block.append(line)
    return "\n".join(block) if inside else None


def remote_text(api: ApiFn, repo: str, path: str, ref: Optional[str]) -> Optional[str]:
    query = f"?ref={urllib.parse.quote(ref, safe='')}" if ref else ""
    try:
        data = api("GET", f"/repos/{repo}/contents/{urllib.parse.quote(path)}{query}")
    except ApiError as err:
        if err.status == 404:
            return None
        raise
    if not isinstance(data, dict) or "content" not in data:
        return None
    return base64.b64decode(data["content"]).decode("utf-8", "replace")


def _german_join(items: Sequence[str]) -> str:
    if not items:
        return ""
    if len(items) == 1:
        return items[0]
    return f"{', '.join(items[:-1])} und {items[-1]}"


def merge_checks(cfg: dict) -> List[Tuple[str, str]]:
    """(app, name) of every check a merge needs: our own and optional `merge_checks` from factory.yaml.

    Each entry reads "<app>/<check name>". Malformed or multi-line entries match no check, so nothing merges blindly."""
    checks = [(ACTIONS_APP, name) for name in REQUIRED_CHECKS]
    if "merge_checks" not in cfg:
        return checks
    extra = cfg["merge_checks"]
    entries = extra if isinstance(extra, list) else [extra]
    for entry in entries:
        app, sep, name = str(entry).partition("/")
        checks.append((app.strip(), name.strip()) if sep else ("", ""))
    return checks


def required_check_problems(api: ApiFn, repo: str, sha: str,
                            checks: Optional[Sequence[Tuple[str, str]]] = None) -> List[str]:
    """Pflicht-Checks that are missing, running or not green; only the named app may report them."""
    wanted = list(checks) if checks is not None else [(ACTIONS_APP, name) for name in REQUIRED_CHECKS]
    problems = []
    for app, name in wanted:
        if not app or not name:
            problems.append(f"{name or app or 'Eintrag in merge_checks'} fehlt")
            continue
        data = api("GET", f"/repos/{repo}/commits/{sha}/check-runs?check_name={urllib.parse.quote(name)}"
                          "&filter=latest&per_page=100")
        runs = [run for run in (data or {}).get("check_runs") or []
                if ((run.get("app") or {}).get("slug")) == app and (not run.get("name") or run.get("name") == name)]
        if not runs:
            problems.append(f"{name or app or 'Eintrag in merge_checks'} fehlt")
        elif any(run.get("status") != "completed" for run in runs):
            problems.append(f"{name} läuft noch")
        elif any(run.get("conclusion") != "success" for run in runs):
            problems.append(f"{name} ist {', '.join(sorted({str(run.get('conclusion')) for run in runs}))}")
    return problems


def review_gate_problems(api: ApiFn, repo: str, pr_number: int, sha: str, required: bool = True) -> List[str]:
    """Blocks auto-merge when the bot review check-run is missing (when required), running, failed, or reported high findings."""
    problems: List[str] = []
    if not sha:
        return ["Commit-SHA für Review-Prüfung fehlt."]
    try:
        data = api("GET", f"/repos/{repo}/commits/{sha}/check-runs?check_name=review&filter=latest&per_page=100")
    except ApiError as err:
        if err.status == 404 and not required:
            return []
        raise
    runs = [run for run in (data or {}).get("check_runs") or []
            if ((run.get("app") or {}).get("slug")) == ACTIONS_APP]
    if not runs:
        return ["Der Check review fehlt."] if required else []
    if any(run.get("status") != "completed" for run in runs):
        problems.append("Der Check review läuft noch.")
    elif any(run.get("conclusion") not in ("success", "skipped") for run in runs):
        conclusions = ", ".join(sorted({str(run.get("conclusion")) for run in runs}))
        problems.append(f"Der Check review ist {conclusions}.")
    all_skipped = all(run.get("conclusion") == "skipped" for run in runs)
    if all_skipped or not any(run.get("conclusion") == "success" for run in runs):
        return problems

    run_started_at = max((str(run.get("started_at") or "") for run in runs), default="")
    sha_matched: List[int] = []
    recent_fallback: List[int] = []
    for comment in api_get_pages(api, f"/repos/{repo}/issues/{pr_number}/comments"):
        author = ((comment.get("user") or {}).get("login") or "").strip()
        if author != "github-actions[bot]":
            continue
        body = comment.get("body") or ""
        match = REVIEW_FINDINGS_RE.search(body)
        if not match:
            continue
        count = int(match.group(1))
        marker = REVIEW_MARKER_RE.search(body)
        if marker:
            if sha == marker.group(1) or (len(marker.group(1)) >= 7 and sha.startswith(marker.group(1))):
                sha_matched.append(count)
        else:
            created_at = str(comment.get("created_at") or "")
            if created_at and (not run_started_at or created_at >= run_started_at):
                recent_fallback.append(count)
    relevant = sha_matched if sha_matched else recent_fallback
    if not relevant:
        problems.append("Kein auswertbarer Bot-Review-Kommentar für den aktuellen Stand gefunden.")
    elif relevant[-1] > 0:
        problems.append(f"Bot-Review meldet {relevant[-1]} offene Findings ab „hoch“.")
    return problems


def harness_changes(api: ApiFn, repo: str, pr: dict, extra_paths: Sequence[str] = ()) -> List[str]:
    files = api_get_pages(api, f"/repos/{repo}/pulls/{pr['number']}/files")
    paths = set()
    for item in files:
        for key in ("filename", "previous_filename"):
            if item.get(key):
                paths.add(item[key])
    touched = sorted(p for p in paths if is_harness_path(p, extra_paths))
    if "AGENTS.md" in paths:
        before = remote_text(api, repo, "AGENTS.md", (pr.get("base") or {}).get("sha"))
        after = remote_text(api, repo, "AGENTS.md", (pr.get("head") or {}).get("sha"))
        if managed_block(before) != managed_block(after):
            touched.append("AGENTS.md (verwalteter Block)")
    listed = pr.get("changed_files")
    if isinstance(listed, int) and listed > len(files):
        touched.append(f"{listed - len(files)} Dateien, die die API nicht mehr auflistet")
    return touched


def policy_check(api: ApiFn, repo: str, pr: dict, cfg: dict, mode: str, stop: Optional[str],
                 expected_sha: Optional[str], access: Optional[List[str]] = None,
                 gates_skip: Optional[str] = None) -> Tuple[List[str], List[str]]:
    """(conditions met, reasons the PR stays) for the A4 merge policy (ADR-0011, ADR-0012, AU-2, AU-4).

    access: findings of the access check, None when nobody checked."""
    passed: List[str] = []
    blocked: List[str] = []
    head = pr.get("head") or {}
    head_sha = head.get("sha") or ""
    default_branch = cfg_str(cfg, "default_branch") or "main"
    raw_number = pr.get("number")
    if isinstance(raw_number, bool):
        pr_number = 0
    elif isinstance(raw_number, int):
        pr_number = raw_number
    elif isinstance(raw_number, str) and re.fullmatch(r"[0-9]+", raw_number):
        pr_number = int(raw_number)
    else:
        pr_number = 0
    if pr_number <= 0:
        return passed, ["Nummer des Änderungsvorschlags fehlt oder ist ungültig."]
    if pr.get("state") != "open":
        return passed, ["Der Änderungsvorschlag ist nicht offen."]
    if pr.get("draft"):
        blocked.append("Der Änderungsvorschlag ist ein Entwurf.")
    if expected_sha and head_sha != expected_sha:
        blocked.append("Seit diesem Lauf gibt es neue Commits; der nächste Lauf entscheidet.")
    if ((head.get("repo") or {}).get("full_name") or "") != repo:
        blocked.append("Der Änderungsvorschlag kommt aus einem Fork.")
    base_ref = (pr.get("base") or {}).get("ref")
    if base_ref != default_branch:
        blocked.append(f"Ziel ist {base_ref}, übernommen wird nur nach {default_branch}.")
    problem = a4_placement_problem(cfg) if mode == "active" else None
    if problem:
        blocked.append(problem)
    if needs_access_check(cfg):
        if access is None:
            blocked.append("Der Zugangsschutz ist nicht geprüft; bis dahin gilt A2 (ADR-0012).")
        elif access:
            blocked.append("Die App ist nicht nur fürs Team erreichbar: " + " ".join(access)
                           + " Bis jede Adresse ein Login verlangt, gilt A2 (ADR-0012).")
        else:
            passed.append("Jede geprüfte Adresse der App verlangt ein Login (ADR-0012).")

    if is_true(stop):
        blocked.append("Der Stopp-Schalter FACTORY_STOP ist gesetzt.")
    else:
        passed.append("Der Stopp-Schalter FACTORY_STOP ist nicht gesetzt.")

    if (gates_skip or "").strip():
        blocked.append("FACTORY_GATES_SKIP ist gesetzt; mit abgeschalteten Prüfungen übernimmt auto-merge nicht.")
    else:
        passed.append("FACTORY_GATES_SKIP ist leer.")

    checks = merge_checks(cfg)
    problems = required_check_problems(api, repo, head_sha, checks)
    if problems:
        blocked.append("Pflicht-Checks nicht grün: " + "; ".join(problems) + ".")
    else:
        names = _german_join([name for _, name in checks])
        passed.append(f"Die Pflicht-Checks {names} sind grün.")

    review_required = cfg_str(cfg, "tier") != "kunde-restriktiv"
    review_problems = review_gate_problems(api, repo, pr_number, head_sha, required=review_required)
    if review_problems:
        blocked.extend(review_problems)
    elif review_required:
        passed.append("Bot-Review meldet keine offenen Findings ab „hoch“.")

    feature = feature_from_branch(head.get("ref"))
    if feature is None:
        blocked.append(f"Der Arbeitsstand {head.get('ref')} gehört zu keinem Feature; ohne review.md keine Übernahme.")
    else:
        review = remote_text(api, repo, f"docs/factory/{feature[0]}/review.md", head_sha)
        count = parse_int(split_frontmatter(review)[0].get("open_high_findings")) if review is not None else None
        if count is None:
            blocked.append(f"docs/factory/{feature[0]}/review.md fehlt oder nennt open_high_findings nicht als Zahl.")
        elif count > 0:
            blocked.append(f"review.md meldet {count} offene Findings ab „hoch“.")
        else:
            passed.append("review.md meldet keine offenen Findings ab „hoch“.")

    extra_harness = cfg.get("harness_paths")
    extra_list = extra_harness if isinstance(extra_harness, list) else ([extra_harness] if extra_harness else [])
    touched = harness_changes(api, repo, pr, extra_list)
    if touched:
        blocked.append("Der Änderungsvorschlag ändert Harness-Dateien (" + ", ".join(touched)
                       + "); die übernimmt nur der Owner.")
    else:
        passed.append("Der Änderungsvorschlag ändert keine Harness-Dateien.")
    return passed, blocked


def shadow_comment(api: ApiFn, repo: str, number: int, head_sha: str, reasons: Sequence[str]) -> bool:
    """Posts the shadow note once per commit; False when it is already there."""
    marker = f"<!-- factory:auto-merge-shadow {head_sha} -->"
    for comment in api_get_pages(api, f"/repos/{repo}/issues/{number}/comments"):
        if marker in (comment.get("body") or ""):
            return False
    body = "\n".join([marker, "**Schattenbetrieb: würde jetzt übernehmen.**", "",
                      f"Begründung für den Stand `{head_sha[:7]}`:", *[f"- {reason}" for reason in reasons], "",
                      "Im Schattenbetrieb übernimmt die Factory nichts; die Entscheidung bleibt beim Menschen."])
    api("POST", f"/repos/{repo}/issues/{number}/comments", {"body": body})
    return True


def auto_merge(cfg: dict, repo: str, numbers: Sequence[int], expected_sha: Optional[str], stop: Optional[str],
               api: ApiFn, access: Optional[List[str]] = None, gates_skip: Optional[str] = None) -> List[GateResult]:
    mode = a4_mode(cfg)
    if mode == "off":
        return [GateResult("auto-merge", "Auto-Merge").not_applicable(
            "Weder autonomy: A4 noch a4_shadow: true; der Workflow übernimmt nichts.")]
    if not numbers:
        return [GateResult("auto-merge", "Auto-Merge").not_applicable(
            "Zu diesem Lauf gehört kein Änderungsvorschlag aus diesem Repository.")]
    results = []
    for number in numbers:
        result = GateResult("auto-merge", f"Änderungsvorschlag #{number}")
        results.append(result)
        try:
            pr = api("GET", f"/repos/{repo}/pulls/{number}")
            passed, blocked = policy_check(api, repo, pr, cfg, mode, stop, expected_sha, access, gates_skip)
        except ApiError as err:
            result.fail(f"GitHub API: {err}")
            continue
        head_sha = (pr.get("head") or {}).get("sha") or ""
        for text in passed:
            result.info(text)
        if blocked:
            result.status = "bleibt liegen"
            result.notes.extend(("info", text) for text in blocked)
            continue
        if mode == "shadow":
            result.status = "würde übernehmen"
            try:
                posted = shadow_comment(api, repo, number, head_sha, passed)
            except ApiError as err:
                result.fail(f"Kommentar nicht gespeichert: {err}")
                continue
            result.info("Hinweis im Änderungsvorschlag ergänzt." if posted
                        else "Der Hinweis zu diesem Stand steht schon im Änderungsvorschlag.")
            continue
        try:
            api("PUT", f"/repos/{repo}/pulls/{number}/merge", {"sha": head_sha, "merge_method": "squash"})
        except ApiError as err:
            result.fail(f"Übernahme abgelehnt: {err}")
            continue
        result.status = "übernommen"
        result.info(f"In den Hauptstand übernommen (Squash, Stand {head_sha[:7]}).")
    return results


def auto_merge_targets(event: dict, cli_numbers: Sequence[int]) -> Tuple[List[int], Optional[str]]:
    if cli_numbers:
        return list(cli_numbers), None
    run = event.get("workflow_run")
    if isinstance(run, dict):
        numbers = [int(pr["number"]) for pr in run.get("pull_requests") or []
                   if isinstance(pr, dict) and str(pr.get("number", "")).isdigit()]
        return numbers, run.get("head_sha")
    check_run = event.get("check_run")
    if isinstance(check_run, dict):
        numbers = [int(pr["number"]) for pr in check_run.get("pull_requests") or []
                   if isinstance(pr, dict) and str(pr.get("number", "")).isdigit()]
        return numbers, check_run.get("head_sha")
    raw = str((event.get("inputs") or {}).get("pr") or "").strip()
    return ([int(raw)] if raw.isdigit() else []), None


# --- access protection (ADR-0012) ----------------------------------------------------------------------

# Where a stranger lands when an address asks for a login: Vercel's own sign-in, or a login path of the app.
LOGIN_HOSTS = ("vercel.com",)
LOGIN_PATH_RE = re.compile(r"(?i)/(?:log-?in|sign-?in|sso[\w-]*|auth|zugang|anmeld\w*)(?=[/?#]|$)")
FetchFn = Callable[[str], Tuple[int, str]]


def needs_access_check(cfg: dict) -> bool:
    """OH-SO prototypes, and every project that promises team-only access, prove it (ADR-0012)."""
    return cfg_str(cfg, "ownership") == "oh-so" or cfg_str(cfg, "deploy_access") == "team"


def access_urls(*values: Optional[str]) -> List[str]:
    """Addresses from arguments and repository variables: split at spaces, commas and lines, each once."""
    urls: List[str] = []
    for value in values:
        for url in re.split(r"[\s,]+", value or ""):
            if url and url not in urls:
                urls.append(url)
    return urls


def fetch_without_login(url: str) -> Tuple[int, str]:
    """(status, address after redirects) for a request without cookies, tokens or bypass headers."""
    request = urllib.request.Request(url, headers={"User-Agent": "factory-access-check"})
    try:
        with urllib.request.urlopen(request, timeout=20) as response:
            return response.status, response.geturl()
    except urllib.error.HTTPError as err:
        try:
            return err.code, err.geturl() or url
        finally:
            err.close()


def is_login_page(address: str) -> bool:
    parts = urllib.parse.urlsplit(address)
    host = (parts.hostname or "").lower()
    if host in LOGIN_HOSTS or host.endswith(tuple("." + name for name in LOGIN_HOSTS)):
        return True
    return LOGIN_PATH_RE.search(parts.path) is not None


def access_findings(urls: Sequence[str], fetch: FetchFn = fetch_without_login) -> List[str]:
    """Addresses a stranger reaches without a login, or that leave the question open (ADR-0012).

    Only 401, 403 and a landing on a login page count as protected; when in doubt the answer is a finding."""
    if not urls:
        return ["Keine Adresse zum Prüfen; die Repo-Variable FACTORY_ACCESS_URLS nennt jede Adresse der App."]
    findings = []
    for url in urls:
        if urllib.parse.urlsplit(url).scheme not in ("http", "https"):
            findings.append(f"{url} ist keine http- oder https-Adresse.")
            continue
        try:
            status, final = fetch(url)
        except (OSError, ValueError, http.client.HTTPException) as err:
            findings.append(f"{url} ist nicht erreichbar ({err}).")
            continue
        if status in (401, 403):
            continue
        if 200 <= status < 300:
            if not is_login_page(final):
                findings.append(f"{url} antwortet ohne Login (Status {status}).")
            continue
        findings.append(f"{url} antwortet mit Status {status}; ob ein Login nötig ist, bleibt offen.")
    return findings


def access_check(cfg: dict, urls: Sequence[str], fetch: FetchFn = fetch_without_login) -> GateResult:
    result = GateResult("access", "Zugangsschutz")
    if not needs_access_check(cfg):
        return result.not_applicable("Weder ownership: oh-so noch deploy_access: team; nichts zu prüfen.")
    findings = access_findings(urls, fetch)
    for finding in findings:
        result.fail(finding)
    if findings:
        result.info("Bis jede Adresse ein Login verlangt, übernimmt auto-merge nichts; es gilt A2 (ADR-0012).")
    else:
        result.info(f"{len(urls)} Adresse(n) verlangen ein Login.")
    return result


# --- deploy-check: rollback target -------------------------------------------------------------------

def rollback_target(data: Any, bad_sha: str) -> Optional[str]:
    """Newest ready production deployment older than the broken one, from `vercel list --format json`."""
    if not isinstance(bad_sha, str) or not bad_sha.strip():
        return None
    items = data.get("deployments") if isinstance(data, dict) else data
    deployments = [d for d in items or [] if isinstance(d, dict)]

    def created(d: dict) -> Optional[float]:
        raw = d.get("createdAt")
        if raw is None or isinstance(raw, bool):
            return None
        try:
            val = float(raw)
            return val if math.isfinite(val) else None
        except (TypeError, ValueError):
            return None

    def commit(d: dict) -> Optional[str]:
        meta = d.get("meta")
        return meta.get("githubCommitSha") if isinstance(meta, dict) else None

    broken = [ts for d in deployments if commit(d) == bad_sha and (ts := created(d)) is not None]
    if not broken:
        return None
    cutoff = max(broken)
    candidates = [d for d in deployments
                  if str(d.get("state") or d.get("readyState") or "").upper() == "READY"
                  and str(d.get("target") or "") == "production"
                  and commit(d) != bad_sha
                  and (ts := created(d)) is not None and ts < cutoff]
    if not candidates:
        return None
    best = max(candidates, key=lambda d: created(d) or 0.0)
    return best.get("id") or best.get("uid") or best.get("url")


# --- learn: reminder when the value window is over (PO-8) -------------------------------------------------

def reminder_due(comments: Sequence[dict], today: date) -> Optional[date]:
    """Date of the latest due marker when it is reached and no reminder followed it yet."""
    due, due_index = None, -1
    for index, comment in enumerate(comments):
        for match in DUE_RE.finditer(comment.get("body") or ""):
            parsed = _parse_date(match.group(1))
            if parsed is not None:
                due, due_index = parsed, index
    if due is None or due > today:
        return None
    if any(REMINDED_MARKER in (comment.get("body") or "") for comment in comments[due_index:]):
        return None
    return due


def reminder_text(due: date) -> str:
    return "\n".join([
        REMINDED_MARKER,
        "**Hat es gewirkt?**",
        "",
        f"Das Zeitfenster für diese Idee ist seit dem {due.strftime('%d.%m.%Y')} vorbei. Sag uns, ob es gewirkt "
        "hat: in Claude mit `/factory:approve` oder hier als Antwort mit „Hat gewirkt“, „Hat nicht gewirkt“ "
        "oder „Weiß ich nicht“.",
        "",
        "Rufst du die Idee auf, legt die Factory den gemessenen Wert neben das Ziel.",
    ])


def learn_reminders(api: ApiFn, repo: str, today: date) -> GateResult:
    result = GateResult("learn-reminder", "Erinnerung an die Wirkung")
    try:
        issues = [issue for issue in api_get_pages(api, f"/repos/{repo}/issues?state=open")
                  if isinstance(issue, dict) and "pull_request" not in issue]
        reminded = []
        for issue in issues:
            labels = {label.get("name") if isinstance(label, dict) else str(label) for label in issue.get("labels") or []}
            if LEARNED_LABEL in labels or not issue.get("comments"):
                continue
            comments = api_get_pages(api, f"/repos/{repo}/issues/{issue['number']}/comments")
            due = reminder_due(comments, today)
            if due is None:
                continue
            api("POST", f"/repos/{repo}/issues/{issue['number']}/comments", {"body": reminder_text(due)})
            reminded.append(f"#{issue['number']} (fällig seit {due.isoformat()})")
    except ApiError as err:
        result.fail(f"GitHub API: {err}")
        return result
    result.info("Erinnert: " + ", ".join(reminded) if reminded else "Keine Erinnerung fällig.")
    return result


# --- output ---------------------------------------------------------------------------------------------

def _cell(text: str) -> str:
    return text.replace("|", "\\|").replace("\n", " ")


def _annotation(text: str, prop: bool = False) -> str:
    text = text.replace("%", "%25").replace("\r", "%0D").replace("\n", "%0A")
    return text.replace(":", "%3A").replace(",", "%2C") if prop else text


def render_markdown(title: str, results: Sequence[GateResult]) -> str:
    lines = [f"## {title}", "", "| Prüfung | Ergebnis | Hinweise |", "|---|---|---|"]
    for result in results:
        texts = [text for _, text in result.notes]
        if len(texts) > MAX_NOTES:
            texts = texts[:MAX_NOTES] + [f"und {len(texts) - MAX_NOTES} weitere"]
        cell = "<br>".join(_cell(text) for text in texts) or " "
        lines.append(f"| {_cell(result.title)} | {result.status} | {cell} |")
    return "\n".join(lines) + "\n"


def render_text(title: str, results: Sequence[GateResult]) -> str:
    lines = [title]
    for result in results:
        lines.append(f"- {result.title}: {result.status}")
        lines.extend(f"    {text}" for _, text in result.notes)
    return "\n".join(lines)


def report(title: str, results: Sequence[GateResult]) -> int:
    summary = os.environ.get("GITHUB_STEP_SUMMARY")
    if summary:
        try:
            with open(summary, "a", encoding="utf-8") as handle:
                handle.write(render_markdown(title, results) + "\n")
        except OSError:
            pass
    print(render_text(title, results))
    if os.environ.get("GITHUB_ACTIONS") == "true":
        for result in results:
            for level, text in result.notes:
                if level in ("error", "warning"):
                    print(f"::{level} title={_annotation(result.title, prop=True)}::{_annotation(text)}")
    return 1 if any(result.status == FAIL for result in results) else 0


# --- command line ---------------------------------------------------------------------------------------

def _repo(args: argparse.Namespace) -> Path:
    return Path(args.repo).resolve()


def cmd_check(args: argparse.Namespace, skip: set) -> int:
    root = _repo(args)
    cfg = load_config(root)
    if cfg is None:
        result = GateResult("factory", "Factory-Gates")
        result.fail(f"{FACTORY_FILE} fehlt; ohne sie gibt es keine Gates. /factory:init legt sie an.")
        return report("Factory-Gates", [result])
    event = load_event()
    pr = event.get("pull_request") if isinstance(event.get("pull_request"), dict) else {}
    if args.pr_body_file:
        pr_body: Optional[str] = read_text(Path(args.pr_body_file)) or ""
    elif pr:
        pr_body = pr.get("body") or ""
    else:
        pr_body = None
    token = os.environ.get("GITHUB_TOKEN") or os.environ.get("GH_TOKEN")
    ctx = Context(
        root=root, cfg=cfg,
        branch=args.branch or os.environ.get("GITHUB_HEAD_REF") or (pr.get("head") or {}).get("ref")
        or current_branch(root),
        base=args.base or (pr.get("base") or {}).get("sha") or default_base(root, cfg),
        pr_body=pr_body,
        pr_author=(pr.get("user") or {}).get("login"),
        plain_words=Path(args.plain_words) if args.plain_words else None,
        github_repo=args.github_repo or os.environ.get("GITHUB_REPOSITORY"),
        api=github_api(token) if token else None,
    )
    return report("Factory-Gates", run_gates(ctx, skip))


def cmd_single(key: str, title: str, skip: set, run: Callable[[], GateResult]) -> int:
    return report(title, [skipped(key) if key in skip else run()])


def cmd_auto_merge(args: argparse.Namespace) -> int:
    root = _repo(args)
    cfg = load_config(root) or {}
    repo = args.github_repo or os.environ.get("GITHUB_REPOSITORY")
    token = os.environ.get("GITHUB_TOKEN") or os.environ.get("GH_TOKEN")
    numbers, expected_sha = auto_merge_targets(load_event(), args.pr or [])
    if a4_mode(cfg) != "off" and (not repo or not token):
        result = GateResult("auto-merge", "Auto-Merge")
        result.fail("GITHUB_REPOSITORY oder GITHUB_TOKEN fehlt.")
        return report("Auto-Merge (A4)", [result])
    api = github_api(token) if token else (lambda *a, **k: None)
    access = None
    if numbers and a4_mode(cfg) != "off" and needs_access_check(cfg):
        access = access_findings(access_urls(os.environ.get("FACTORY_SMOKE_URL"), os.environ.get("FACTORY_ACCESS_URLS")))
    return report("Auto-Merge (A4)", auto_merge(cfg, repo or "", numbers, expected_sha,
                                                os.environ.get("FACTORY_STOP"), api, access,
                                                os.environ.get("FACTORY_GATES_SKIP")))


def cmd_access_check(args: argparse.Namespace) -> int:
    cfg = load_config(_repo(args)) or {}
    urls = access_urls(*(args.url or []), os.environ.get("FACTORY_SMOKE_URL"), os.environ.get("FACTORY_ACCESS_URLS"))
    return report("Zugangsschutz (ADR-0012)", [access_check(cfg, urls)])


def cmd_learn_reminder(args: argparse.Namespace) -> int:
    repo = args.github_repo or os.environ.get("GITHUB_REPOSITORY")
    token = os.environ.get("GITHUB_TOKEN") or os.environ.get("GH_TOKEN")
    today = _parse_date(args.today) if args.today else date.today()
    if not repo or not token or today is None:
        result = GateResult("learn-reminder", "Erinnerung an die Wirkung")
        result.fail("GITHUB_REPOSITORY oder GITHUB_TOKEN fehlt, oder --today ist kein Datum (JJJJ-MM-TT).")
        return report("Erinnerung an die Wirkung", [result])
    return report("Erinnerung an die Wirkung", [learn_reminders(github_api(token), repo, today)])


def cmd_rollback_target(args: argparse.Namespace) -> int:
    try:
        data = json.loads(Path(args.file).read_text(encoding="utf-8"))
    except (OSError, ValueError) as err:
        print(f"Liste der Deployments nicht lesbar: {err}", file=sys.stderr)
        return 1
    target = rollback_target(data, args.sha)
    if not target:
        print("Kein früherer Produktionsstand gefunden; zurückrollen geht nur von Hand.", file=sys.stderr)
        return 1
    print(target)
    return 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="factory_gates.py", description="Gates der Factory.")
    sub = parser.add_subparsers(dest="command", required=True)

    def with_repo(p: argparse.ArgumentParser) -> argparse.ArgumentParser:
        p.add_argument("--repo", default=".", help="Wurzel des Projekt-Repos (Standard: aktuelles Verzeichnis)")
        return p

    def with_skip(p: argparse.ArgumentParser) -> argparse.ArgumentParser:
        p.add_argument("--skip", default=None,
                       help="Prüfungen, die nicht laufen, kommagetrennt (Standard: FACTORY_GATES_SKIP)")
        return p

    check = with_skip(with_repo(sub.add_parser("check", help="Gates für einen Pull Request")))
    check.add_argument("--branch", help="Name des Arbeitsstands (Standard: GITHUB_HEAD_REF oder git)")
    check.add_argument("--base", help="Vergleichsstand (Standard: Basis des Pull Requests oder origin/<default_branch>)")
    check.add_argument("--pr-body-file", help="Datei mit der PR-Beschreibung (Standard: aus dem Ereignis)")
    check.add_argument("--plain-words", help=f"Begriffsliste (Standard: {PLAIN_WORDS})")
    check.add_argument("--github-repo", help="owner/name (Standard: GITHUB_REPOSITORY)")

    with_skip(with_repo(sub.add_parser("rls", help="Row Level Security in supabase/migrations")))
    with_skip(with_repo(sub.add_parser("licenses", help="GPL und AGPL in node_modules")))
    osv = with_skip(with_repo(sub.add_parser("osv", help="Ergebnis von osv-scanner bewerten")))
    osv.add_argument("results", help="JSON-Ausgabe von osv-scanner")
    osv.add_argument("--config", help=f"Ausnahmen (Standard: {OSV_CONFIG})")
    osv.add_argument("--min-cvss", type=float, default=7.0, help="Schwelle für Fehler (Standard: 7)")

    merge = with_repo(sub.add_parser("auto-merge", help="Übernahme nach der A4-Policy"))
    merge.add_argument("--pr", type=int, action="append", help="Nummer des Änderungsvorschlags")
    merge.add_argument("--github-repo", help="owner/name (Standard: GITHUB_REPOSITORY)")

    with_repo(sub.add_parser("mode", help="active, shadow oder off"))
    access = with_repo(sub.add_parser("access-check", help="Adressen der App ohne Login aufrufen (ADR-0012)"))
    access.add_argument("--url", action="append",
                        help="Adresse des Deployments; dazu kommen FACTORY_SMOKE_URL und FACTORY_ACCESS_URLS")
    reminder = sub.add_parser("learn-reminder", help="an fällige Wirkung erinnern")
    reminder.add_argument("--github-repo", help="owner/name (Standard: GITHUB_REPOSITORY)")
    reminder.add_argument("--today", help="Stichtag JJJJ-MM-TT (Standard: heute)")
    target = sub.add_parser("rollback-target", help="vorigen Produktionsstand aus vercel list wählen")
    target.add_argument("file", help="Ausgabe von `vercel list --format json`")
    target.add_argument("--sha", required=True, help="Commit des fehlerhaften Deployments")
    return parser


def main(argv: Optional[Sequence[str]] = None) -> int:
    args = build_parser().parse_args(list(argv) if argv is not None else (sys.argv[1:] or ["check"]))
    skip: set = set()
    if hasattr(args, "skip"):
        try:
            skip = parse_skip(args.skip if args.skip is not None else os.environ.get("FACTORY_GATES_SKIP"))
        except UsageError as err:
            print(str(err), file=sys.stderr)
            return 2
    if args.command == "check":
        return cmd_check(args, skip)
    if args.command == "rls":
        return cmd_single("rls", "RLS-Prüfung", skip, lambda: check_rls(_repo(args)))
    if args.command == "licenses":
        return cmd_single("licenses", "Lizenzprüfung", skip, lambda: check_licenses(_repo(args)))
    if args.command == "osv":
        return cmd_single("dependencies", "Abhängigkeiten", skip, lambda: check_osv(
            _repo(args), Path(args.results), Path(args.config) if args.config else None, args.min_cvss))
    if args.command == "auto-merge":
        return cmd_auto_merge(args)
    if args.command == "mode":
        print(a4_mode(load_config(_repo(args)) or {}))
        return 0
    if args.command == "learn-reminder":
        return cmd_learn_reminder(args)
    if args.command == "access-check":
        return cmd_access_check(args)
    return cmd_rollback_target(args)


if __name__ == "__main__":
    sys.exit(main())
