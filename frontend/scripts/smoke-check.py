#!/usr/bin/env python3
"""Lightweight UI smoke check for skillhub frontend routes, palettes, and narrow layout.

Usage:
  python3 frontend/scripts/smoke-check.py [base_url]
"""

import sys
from playwright.sync_api import sync_playwright

BASE_URL = (sys.argv[1] if len(sys.argv) > 1 else "http://localhost:5173").rstrip("/")
PALETTES = ("chatgpt", "original", "goland")
THEMES = ("light", "dark")


def check_route(page, path, viewport):
    errors = []
    on_page_error = lambda err: errors.append(f"pageerror: {err}")
    on_console = lambda msg: errors.append(f"console.{msg.type}: {msg.text}") if msg.type == "error" else None
    page.on("pageerror", on_page_error)
    page.on("console", on_console)
    try:
        page.set_viewport_size(viewport)
        page.goto(f"{BASE_URL}{path}", wait_until="networkidle", timeout=15000)
        page.wait_for_timeout(200)
        metrics = page.evaluate(
            """() => ({
                overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
                nestedAside: document.querySelectorAll('aside aside').length,
                title: document.title,
            })"""
        )
        if metrics["overflow"] > 1:
            errors.append(f"horizontal overflow: +{metrics['overflow']}px")
        if metrics["nestedAside"] > 0:
            errors.append(f"nested <aside> count: {metrics['nestedAside']}")
        return errors, metrics["title"]
    finally:
        page.remove_listener("pageerror", on_page_error)
        page.remove_listener("console", on_console)


def check_palettes(page):
    errors = []
    page.set_viewport_size({"width": 1280, "height": 900})
    page.goto(f"{BASE_URL}/", wait_until="networkidle", timeout=15000)
    for palette in PALETTES:
        tokens = {}
        for theme in THEMES:
            page.evaluate(
                """([p, t]) => {
                    document.documentElement.dataset.palette = p;
                    document.documentElement.dataset.theme = t;
                }""",
                [palette, theme],
            )
            tokens[theme] = page.evaluate(
                """() => {
                    const s = getComputedStyle(document.documentElement);
                    return {
                        bg: s.getPropertyValue('--background').trim(),
                        accent: s.getPropertyValue('--accent').trim(),
                    };
                }"""
            )
        if tokens["light"]["bg"] == tokens["dark"]["bg"]:
            errors.append(f"palette={palette}: light/dark --background identical ({tokens['dark']['bg']})")
        if tokens["light"]["accent"] == tokens["dark"]["accent"]:
            errors.append(f"palette={palette}: light/dark --accent identical ({tokens['dark']['accent']})")
    return errors


def main():
    failures = []
    with sync_playwright() as p:
        browser = p.chromium.launch()
        page = browser.new_page()

        # Discover a real skill detail route from the library if available
        page.set_viewport_size({"width": 1280, "height": 900})
        page.goto(f"{BASE_URL}/", wait_until="networkidle", timeout=15000)
        detail_href = page.evaluate(
            """() => {
                const a = document.querySelector('a.entry-title[href^="/skills/"]');
                return a ? a.getAttribute('href') : '';
            }"""
        )

        routes = ["/", "/workspace", "/stats", "/discover", "/discover/recommendations", "/mcp", "/mcp?tab=servers"]
        if detail_href:
            routes.insert(1, detail_href)

        for route in routes:
            for label, vp in (
                ("desktop", {"width": 1280, "height": 900}),
                ("minimum", {"width": 720, "height": 520}),
                ("narrow", {"width": 640, "height": 900}),
            ):
                errs, title = check_route(page, route, vp)
                status = "PASS" if not errs else "FAIL"
                print(f"[{status}] {label:7s} {route:48s} title={title!r}")
                for e in errs:
                    print(f"       - {e}")
                    failures.append(f"{label} {route}: {e}")

        palette_errs = check_palettes(page)
        print(f"[{'PASS' if not palette_errs else 'FAIL'}] palettes (3x2 light/dark token separation)")
        for e in palette_errs:
            print(f"       - {e}")
            failures.append(f"palettes: {e}")

        browser.close()

    if failures:
        print(f"\nSmoke check failed with {len(failures)} issue(s).", file=sys.stderr)
        return 1
    print("\nAll smoke checks passed.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
