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

test("frontend avoids branching directly on Chinese backend error/hint text", async () => {
  const libraryApi = await readFile(new URL("library-api.ts", appDir), "utf8");
  assert.doesNotMatch(libraryApi, /\.includes\(["']目标目录已存在["']\)/);

  const githubUpdate = await readFile(new URL("github-update.tsx", appDir), "utf8");
  assert.doesNotMatch(githubUpdate, /\.includes\(["']检查超时["']\)/);

  const workspacePage = await readFile(new URL("workspace-page.tsx", appDir), "utf8");
  assert.doesNotMatch(workspacePage, /usage\?\.hint\s*===\s*["']统计已关闭["']/);

  const statsPage = await readFile(new URL("stats-page.tsx", appDir), "utf8");
  assert.doesNotMatch(statsPage, /REBUILD_REQUIRED_HINT\s*=\s*["']手动重建历史统计["']/);
});
