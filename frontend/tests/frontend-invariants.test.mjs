import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";

const appDir = new URL("../app/", import.meta.url);

test("light palette rules never leak into dark mode", async () => {
  const css = await readFile(new URL("globals.css", appDir), "utf8");
  assert.match(css, /html\[data-palette="original"\]:not\(\[data-theme="dark"\]\)/);
  assert.match(css, /html\[data-palette="goland"\]:not\(\[data-theme="dark"\]\)/);
  assert.doesNotMatch(css, /^html\[data-palette="(?:original|goland)"\]\s*\{/m);
});

test("global element defaults stay zero-specificity via :where()", async () => {
  const css = await readFile(new URL("globals.css", appDir), "utf8");
  assert.match(css, /:where\(button\)\s*\{/);
  assert.match(css, /:where\(input:not\(\[type="checkbox"\]\)/);
});

test("hand-written business pages avoid browser confirm/alert/prompt dialogs", async () => {
  const entries = await readdir(appDir, { withFileTypes: true });
  const tsxFiles = entries.filter((entry) => entry.isFile() && entry.name.endsWith(".tsx"));
  for (const entry of tsxFiles) {
    const content = await readFile(new URL(entry.name, appDir), "utf8");
    assert.doesNotMatch(content, /\bwindow\.(?:confirm|alert|prompt)\s*\(/, `${entry.name} should use ConfirmDialog instead of window dialogs`);
  }
});

test("detail pages render skillInfo as section to avoid nested aside landmarks", async () => {
  for (const file of ["skill-detail.tsx", "workspace-skill-detail.tsx"]) {
    const content = await readFile(new URL(file, appDir), "utf8");
    assert.match(content, /<section\s+className=\{?[`"]page-detail-sidebar/);
  }
});
