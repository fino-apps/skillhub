import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";

const source = await readFile(new URL("../app/use-app-update.ts", import.meta.url), "utf8");
const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;

function setup(lastCheck) {
  const states = [];
  let index = 0, calls = 0, resolve, reject, now = 1_000_000_000;
  const effects = [], timers = [];
  const listeners = new Map();
  const signals = [];
  const react = {
    useState(initial) {
      const slot = index++;
      if (!(slot in states)) states[slot] = typeof initial === "function" ? initial() : initial;
      return [states[slot], (value) => { states[slot] = typeof value === "function" ? value(states[slot]) : value; }];
    },
    useRef(initial) { const slot = index++; return states[slot] ??= { current: initial }; },
    useCallback(fn) { return fn; },
    useEffect(fn) { effects.push(fn); },
  };
  const storage = new Map();
  const writes = [];
  if (lastCheck !== undefined) storage.set("skillhub-app-update-last-check", String(lastCheck));
  const localStorage = { getItem: (key) => storage.get(key), setItem: (key, value) => { writes.push(key); storage.set(key, value); }, removeItem: (key) => storage.delete(key) };
  const exports = {};
  const api = { checkAppUpdate: (_payload, options) => {
    calls++;
    signals.push(options.signal);
    return new Promise((ok, fail) => {
      resolve = ok;
      reject = fail;
      options.signal.addEventListener("abort", () => fail(new Error("aborted")), { once: true });
    });
  } };
  const events = {
    addEventListener: (name, fn) => listeners.set(name, fn),
    removeEventListener: (name) => listeners.delete(name),
  };
  const window = { ...events, setTimeout: (fn, delay) => { timers.push({ fn, delay }); return timers.length; }, clearTimeout() {} };
  const document = { ...events, visibilityState: "visible" };
  class Clock extends Date { static now() { return now; } }
  new Function("exports", "require", "localStorage", "window", "document", "Date", js)(exports, (name) => name === "react" ? react : api, localStorage, window, document, Clock);
  return { render: () => { index = 0; effects.length = 0; return exports.useAppUpdate(); }, api, writes, calls: () => calls, signals, resolve: value => resolve(value), reject: error => reject(error), storage, effects, timers, listeners, setNow: (value) => { now = value; } };
}

test("automatic and manual checks share a successful request", async () => {
  const app = setup();
  const hook = app.render();
  const automatic = hook.checkForUpdate({ silent: true });
  const manual = hook.checkForUpdate();
  assert.equal(app.calls(), 1);
  assert.equal(app.render().checking, true);
  app.resolve({ latestVersion: "1.2.3", hasUpdate: true });
  await Promise.all([automatic, manual]);
  assert.equal(app.render().checking, false);
  assert.equal(app.render().update.latestVersion, "1.2.3");
  assert.ok(app.storage.get("skillhub-app-update-last-check"));
  assert.equal(app.writes.length, 2);
});

test("a shared failure reaches the manual caller and allows a retry", async () => {
  const app = setup();
  const hook = app.render();
  const automatic = hook.checkForUpdate({ silent: true });
  const manual = hook.checkForUpdate();
  app.reject(new Error("offline"));
  await Promise.all([automatic, manual]);
  assert.equal(app.render().error, "offline");
  assert.equal(app.render().checking, false);
  assert.equal(app.storage.has("skillhub-app-update-last-check"), false);
  const retry = app.render().checkForUpdate({ silent: true });
  app.resolve({});
  await retry;
  assert.equal(app.calls(), 2);
});


test("an old timer rechecks the deadline after a manual success", async () => {
  const app = setup();
  const hook = app.render();
  app.effects.at(-1)();
  const oldTimer = app.timers.at(-1);
  const manual = hook.checkForUpdate();
  app.resolve({ latestVersion: "1.2.3" });
  await manual;
  oldTimer.fn();
  assert.equal(app.calls(), 1);
  assert.equal(app.timers.at(-1).delay, 8 * 60 * 60 * 1000);
});

test("automatic failure schedules retry in one hour", async () => {
  const app = setup();
  const check = app.render().checkForUpdate({ silent: true });
  app.reject(new Error("offline"));
  await check;
  app.render();
  app.effects.at(-1)();
  assert.equal(app.timers.at(-1).delay, 60 * 60 * 1000);
});

test("future stored timestamps do not postpone the initial check", () => {
  const app = setup(9_000_000_000);
  app.render();
  app.effects.at(-1)();
  assert.equal(app.timers.at(-1).delay, 3000);
});

test("clock rollback does not overflow a timer or check early", async () => {
  const app = setup();
  const check = app.render().checkForUpdate();
  app.resolve({});
  await check;
  app.render();
  app.effects.at(-1)();
  const timer = app.timers.at(-1);
  app.setNow(1);
  timer.fn();
  assert.equal(app.calls(), 1);
  assert.equal(app.timers.at(-1).delay, 8 * 60 * 60 * 1000);
});


test("resume checks only when due and shares an in-flight request", async () => {
  const app = setup(1_000_000_000);
  app.render();
  const cleanup = app.effects.at(-2)();
  app.listeners.get("skillhub:resume")();
  assert.equal(app.calls(), 0);
  app.setNow(1_000_000_000 + 8 * 60 * 60 * 1000);
  app.listeners.get("skillhub:resume")();
  app.listeners.get("focus")();
  app.listeners.get("visibilitychange")();
  assert.equal(app.calls(), 1);
  app.resolve({});
  await new Promise((resolve) => setImmediate(resolve));
  app.listeners.get("skillhub:resume")();
  assert.equal(app.calls(), 1);
  cleanup();
  assert.equal(app.listeners.size, 0);
});

test("resume respects the retry deadline after an automatic failure", async () => {
  const app = setup();
  const check = app.render().checkForUpdate({ silent: true });
  app.reject(new Error("offline"));
  await check;
  app.render();
  app.effects.at(-2)();
  app.listeners.get("skillhub:resume")();
  assert.equal(app.calls(), 1);
  app.setNow(1_000_000_000 + 60 * 60 * 1000);
  app.listeners.get("skillhub:resume")();
  assert.equal(app.calls(), 2);
});


test("a timed-out shared check is aborted, reported, and retried", async () => {
  const app = setup();
  const hook = app.render();
  const automatic = hook.checkForUpdate({ silent: true });
  const manual = hook.checkForUpdate();
  assert.equal(app.calls(), 1);
  assert.equal(app.timers[0].delay, 2 * 60 * 1000);
  app.timers[0].fn();
  await Promise.all([automatic, manual]);
  assert.equal(app.render().checking, false);
  assert.equal(app.render().error, "检查更新超时，请稍后重试。");
  app.effects.at(-1)();
  assert.equal(app.timers.at(-1).delay, 60 * 60 * 1000);
  const retry = app.render().checkForUpdate({ silent: true });
  app.resolve({});
  await retry;
  assert.equal(app.calls(), 2);
});

for (const order of ["resume first", "timeout first", "abort pending"]) {
  test(`resume replaces a check interrupted by sleep: ${order}`, async () => {
    const app = setup();
    const hook = app.render();
    app.effects.at(-2)();
    const old = hook.checkForUpdate({ silent: true });
    app.setNow(1_000_300_000);
    if (order !== "resume first") app.timers[0].fn();
    if (order === "timeout first") await old;
    app.listeners.get("skillhub:resume")({ detail: 1_000_010_000 });
    assert.equal(app.signals[0].aborted, true);
    assert.equal(app.calls(), 2);
    await old;
    app.resolve({ latestVersion: "2.0.0" });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(app.render().update.latestVersion, "2.0.0");
    app.effects.at(-1)();
    assert.equal(app.timers.at(-1).delay, 8 * 60 * 60 * 1000);
  });
}

test("automatic success clears a previous manual check error", async () => {
  const app = setup();
  const manual = app.render().checkForUpdate();
  app.reject(new Error("offline"));
  await manual;
  assert.equal(app.render().error, "offline");
  const automatic = app.render().checkForUpdate({ silent: true });
  app.resolve({});
  await automatic;
  assert.equal(app.render().error, "");
});

for (const state of ["checking", "downloading", "ready"]) {
  test(`installation protects the selected release while ${state}`, async () => {
    const app = setup();
    const release = { hasUpdate: true, latestVersion: "1.1.0", releaseNotes: "selected" };
    app.storage.set("skillhub-app-update-cached", JSON.stringify(release));
    app.api.installAppUpdate = async () => ({ state, version: "1.1.0" });
    const hook = app.render();
    app.effects.at(-2)();
    const pending = hook.checkForUpdate({ silent: true });
    app.resolve({ hasUpdate: false });
    const install = hook.installUpdate();
    assert.equal(app.signals[0].aborted, true);
    await Promise.all([pending, install]);
    app.listeners.get("focus")();
    app.listeners.get("skillhub:resume")();
    await app.render().checkForUpdate();
    assert.equal(app.calls(), 1);
    assert.deepEqual(app.render().update, release);
    assert.equal(app.writes.length, 0);
    assert.equal(app.effects.at(-1)(), undefined);
  });
}

test("failed installation resumes overdue checks", async () => {
  const app = setup();
  app.api.installAppUpdate = async () => { throw new Error("install failed"); };
  await app.render().installUpdate();
  app.render();
  app.effects.at(-1)();
  app.timers.at(-1).fn();
  assert.equal(app.calls(), 1);
  app.resolve({});
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(app.render().error, "install failed");
});

test("ready version takes precedence over unrelated cached notes", async () => {
  const app = setup();
  app.storage.set("skillhub-app-update-cached", JSON.stringify({ latestVersion: "2.0.0", releaseNotes: "other" }));
  app.api.installAppUpdate = async () => ({ state: "ready", version: "1.1.0", canRelaunch: true });
  await app.render().installUpdate();
  const result = app.render();
  assert.equal(result.update.latestVersion, "1.1.0");
  assert.equal(result.update.hasUpdate, true);
  assert.equal(result.update.releaseNotes, undefined);
});
