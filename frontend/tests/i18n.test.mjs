import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";

const localesDir = new URL("../i18n/locales/", import.meta.url);
const indexHtmlUrl = new URL("../index.html", import.meta.url);

function extractPlaceholders(value) {
  return [...new Set([...value.matchAll(/\{(\w+)\}/g)].map((match) => match[1]))].sort();
}

async function loadLocales() {
  const entries = await readdir(localesDir, { withFileTypes: true });
  const files = entries.filter((entry) => entry.isFile() && entry.name.endsWith(".json")).sort((a, b) => a.name.localeCompare(b.name));
  const result = {};
  for (const file of files) {
    const raw = await readFile(new URL(file.name, localesDir), "utf8");
    result[file.name.replace(/\.json$/, "")] = JSON.parse(raw);
  }
  return result;
}

test("all locale catalogs share identical keys, non-empty values, and matching placeholders", async () => {
  const locales = await loadLocales();
  assert.ok("zh-CN" in locales, "zh-CN locale catalog must exist");
  assert.ok("en-US" in locales, "en-US locale catalog must exist");

  const base = locales["zh-CN"];
  const baseKeys = Object.keys(base).sort();
  assert.ok(baseKeys.length > 0, "zh-CN locale catalog must not be empty");

  for (const [name, catalog] of Object.entries(locales)) {
    const keys = Object.keys(catalog).sort();
    const missing = baseKeys.filter((key) => !(key in catalog));
    const extra = keys.filter((key) => !(key in base));
    assert.deepEqual(missing, [], `${name} is missing keys: ${missing.join(", ")}`);
    assert.deepEqual(extra, [], `${name} has extra keys: ${extra.join(", ")}`);

    for (const key of baseKeys) {
      assert.equal(typeof catalog[key], "string", `${name}.${key} must be a string`);
      assert.ok(catalog[key].trim().length > 0, `${name}.${key} must not be empty`);

      if (name !== "zh-CN") {
        assert.deepEqual(
          extractPlaceholders(catalog[key]),
          extractPlaceholders(base[key]),
          `${name}.${key} placeholders must match zh-CN.${key}`,
        );
      }
    }
  }
});

test("index.html syncs document.documentElement.lang from localStorage before mount", async () => {
  const html = await readFile(indexHtmlUrl, "utf8");
  assert.match(html, /localStorage\.getItem\(["']skillhub-locale["']\)/);
  assert.match(html, /document\.documentElement\.lang\s*=/);
});
