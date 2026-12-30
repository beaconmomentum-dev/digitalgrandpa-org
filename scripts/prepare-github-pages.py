#!/usr/bin/env python3
"""Prepare the Digital Grandpa static build for GitHub Pages."""
from __future__ import annotations

import json
import os
import re
import shutil
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PUBLIC = ROOT / "public"
DIST = PUBLIC / "dist"
DRAFTS = PUBLIC / "drafts"

repository = os.environ.get("GITHUB_REPOSITORY", "beaconmomentum-dev/digitalgrandpa-org")
repository_name = repository.rsplit("/", 1)[-1].strip()
if not repository_name or "/" in repository_name:
    raise SystemExit(f"Invalid GITHUB_REPOSITORY value: {repository!r}")

# GitHub project sites need /<repo>/, while a custom-domain site is served at /.
# A workflow may explicitly select either path; absent an override, retain the
# repository-site default for non-production previews.
BASE = os.environ.get("PAGES_BASE_PATH", f"/{repository_name}/")
if (
    not BASE.startswith("/")
    or not BASE.endswith("/")
    or BASE.startswith("//")
    or ".." in BASE.split("/")
    or "\\" in BASE
):
    raise SystemExit(f"PAGES_BASE_PATH must be '/' or a safe absolute path ending in '/': {BASE!r}")
BASE_PREFIX = BASE.rstrip("/")

if not (DIST / "index.html").is_file():
    raise SystemExit(f"Build output is missing: {DIST / 'index.html'}")

html_attribute = re.compile(
    r"(?P<prefix>\b(?:href|src|action|poster|data|srcset)\s*=\s*)"
    r"(?P<quote>[\"'])(?P<url>/[^\"']*)(?P=quote)",
    re.IGNORECASE,
)
css_url = re.compile(
    r"url\(\s*(?P<quote>[\"']?)(?P<url>/(?!/)[^\"')]+)(?P=quote)\s*\)",
    re.IGNORECASE,
)


def prefix_local_url(value: str) -> str:
    if not value.startswith("/") or value.startswith("//"):
        return value
    if BASE == "/":
        return value
    if value == BASE_PREFIX or value.startswith(BASE):
        return value
    return BASE_PREFIX + value


def prefix_manifest(value: object, key: str = "") -> object:
    if isinstance(value, dict):
        return {k: prefix_manifest(v, k) for k, v in value.items()}
    if isinstance(value, list):
        return [prefix_manifest(item, key) for item in value]
    if isinstance(value, str) and key in {"start_url", "scope", "src", "url"}:
        return prefix_local_url(value)
    return value


for path in DIST.rglob("*"):
    if not path.is_file():
        continue
    suffix = path.suffix.lower()
    if suffix in {".html", ".htm"}:
        text = path.read_text(encoding="utf-8")
        text = html_attribute.sub(
            lambda m: m.group("prefix")
            + m.group("quote")
            + prefix_local_url(m.group("url"))
            + m.group("quote"),
            text,
        )
        path.write_text(text, encoding="utf-8")
    elif suffix == ".css":
        text = path.read_text(encoding="utf-8")
        text = css_url.sub(
            lambda m: "url(" + m.group("quote") + prefix_local_url(m.group("url"))
            + m.group("quote") + ")",
            text,
        )
        path.write_text(text, encoding="utf-8")
    elif suffix == ".json":
        try:
            value = json.loads(path.read_text(encoding="utf-8"))
        except (json.JSONDecodeError, UnicodeDecodeError):
            continue
        path.write_text(json.dumps(prefix_manifest(value), indent=2) + "\n", encoding="utf-8")

# The preview HTML is also designed to work as a standalone file. Preserve its local
# stylesheet references in the Pages artifact in addition to the embedded CSS fallback.
shared_css = PUBLIC / "dg-foundation.css"
if not shared_css.is_file():
    raise SystemExit(f"Shared Digital Grandpa stylesheet is missing: {shared_css}")
shutil.copy2(shared_css, DIST / "dg-foundation.css")

# Draft previews are intentionally omitted from Vite's normal build inputs. Include
# only the three requested HTML previews and their local CSS/script in the Pages artifact.
allowed = {
    "index.html",
    "when-the-world-changes-fast.html",
    "ai-without-fear.html",
    "draft-pages.css",
    "draft-page.js",
}
# Private review drafts stay in the repository but are no longer published to the
# live site (BO-78, Dec 30, 2026). The source files in public/drafts are kept.
for name in sorted(allowed):
    source = DRAFTS / name
    if not source.is_file():
        raise SystemExit(f"Required draft preview file is missing: {source}")

# The founding-year page is a self-contained static file. Copy it after the Vite
# build so asset URLs stay relative and are not rewritten into hashed /assets paths.
founding_year = PUBLIC / "founding-year.html"
founding_assets = PUBLIC / "founding-year-assets"
if not founding_year.is_file() or not founding_assets.is_dir():
    raise SystemExit(f"Founding-year package is missing: {founding_year} {founding_assets}")
shutil.copy2(founding_year, DIST / "founding-year.html")
shutil.copy2(PUBLIC / "founding-year-thank-you.html", DIST / "founding-year-thank-you.html")
shutil.copy2(PUBLIC / "volume-7.html", DIST / "volume-7.html")
shutil.copy2(PUBLIC / "volume-7-thank-you.html", DIST / "volume-7-thank-you.html")
for _page in ("books.html", "volume-1.html", "volume-2.html", "volume-3.html", "volume-4.html", "volume-5.html", "volume-6.html",
              "volume-1-thank-you.html", "volume-2-thank-you.html", "volume-3-thank-you.html", "volume-4-thank-you.html", "volume-5-thank-you.html", "volume-6-thank-you.html"):
    shutil.copy2(PUBLIC / _page, DIST / _page)
shutil.copytree(founding_assets, DIST / "founding-year-assets", dirs_exist_ok=True)

# Preserve static assets exactly on GitHub Pages without Jekyll processing.
(DIST / ".nojekyll").write_text("", encoding="utf-8")
if BASE == "/":
    print(f"Prepared {DIST} for domain-root serving (PAGES_BASE_PATH=/).")
else:
    print(f"Prepared {DIST} for https://{repository.split('/')[0]}.github.io{BASE}")
print("Checked 3 draft preview source files (not published).")
