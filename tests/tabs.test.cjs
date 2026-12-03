// The tabs view: Herdr's tab bar with a Settings button after Files and Changes.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const runtime = path.join(__dirname, "../mods/e9l-sidebar");

function element() {
  const node = { nodes: [], handlers: {} };
  const proxy = new Proxy(node, {
    get(target, key) {
      if (key in target) return target[key];
      if (key === "child") return (c) => (target.nodes.push(c), proxy);
      if (key === "children") return (c) => (target.nodes.push(...c), proxy);
      if (key === "when") return (c, build) => (c && build(proxy), proxy);
      return (...args) => {
        if (key === "id") target.id = args[0];
        if (key === "on_click") target.handlers.click = args[0];
        if (key === "on_mouse_up") target.handlers.up = args[1];
        return proxy;
      };
    },
  });
  return proxy;
}

function harness({ updateReady = null, panel = { hidden: true }, active = null, buttons = true } = {}) {
  const calls = [];
  const stored = {};
  const tabs = [
    { id: "a", name: "one", named: true, active: true },
    { id: "b", name: "two", named: true },
  ];
  const context = {
    Date, JSON, Math, Object,
    div: element, h_flex: element, v_flex: element,
    svg: (p) => element().child(`svg:${p}`),
    image: (p) => element().child(`image:${p}`),
    ScrollHandle: { new: () => ({ scroll_to_item() {} }) },
    spaces: () => [{ id: "shop", active: true, tabs }],
    panes: () => [],
    theme: () => new Proxy({}, { get: (_t, k) => String(k) }),
    window: () => ({ platform: "windows", buttons, maximized: false }),
    shared: () => undefined,
    settings: () => ({ zoom: 1 }),
    updates: () => ({ app: { ready: updateReady } }),
    layout: () => ({
      id: "root",
      children: [{ id: "panel", ...panel, children: [{ id: "panel-body", active }] }],
    }),
    // Copied into this realm, so deepEqual compares plain objects.
    run: (name, args) => calls.push([name, args === undefined ? undefined : JSON.parse(JSON.stringify(args))]),
    openOverlay: (o) => calls.push(["overlay", o.mod]),
    localStorage: { getItem: (k) => stored[k] ?? null, setItem: (k, v) => (stored[k] = v) },
  };
  vm.createContext(context);
  // Each file in its own scope, as a module is; its exports become globals for the next.
  for (const file of ["views/find-node.js", "views/ui.js", "views/tabs.js"]) {
    const source = fs.readFileSync(path.join(runtime, file), "utf8").replace(/^import\s+[\s\S]*?;\n/gm, "");
    const names = [...source.matchAll(/^export (?:async )?(?:class|function|const) (\w+)/gm)].map((m) => m[1]);
    vm.runInContext(`Object.assign(globalThis, (() => { ${source.replaceAll("export ", "")}\nreturn { ${names.join(", ")} }; })());`, context);
  }
  const mod = new context.Tabs();
  mod.init();
  return { mod, calls };
}

const find = (node, id) => (node?.id === id ? node : node?.nodes?.map((n) => find(n, id)).find(Boolean));
const ids = (node, out = []) => (node?.id && out.push(node.id), (node?.nodes ?? []).forEach((n) => ids(n, out)), out);
const text = (node) => (typeof node === "string" ? node : (node?.nodes ?? []).map(text).join(" "));

test("Settings sits after Files and Changes and before the window buttons", () => {
  const { mod } = harness();
  const right = ids(mod.render()).filter((id) => /^(panel-|tabs-settings$|minimize|maximize|close-window)/.test(id));
  assert.deepEqual(right, ["panel-files", "panel-changes", "tabs-settings", "minimize", "maximize", "close-window"]);
});

test("Settings shows the gear alone, without a label", () => {
  const { mod } = harness();
  assert.equal(text(find(mod.render(), "tabs-settings")).trim(), "svg:mods/e9l-sidebar/icons/settings.svg");
});

test("Settings stays the last button when the window draws its own buttons", () => {
  const { mod } = harness({ buttons: false });
  // An element without an id answers `id` with its setter, so keep the names only.
  const all = ids(mod.render()).filter((id) => typeof id === "string");
  assert.equal(all.at(-1), "tabs-settings");
  assert.equal(all.includes("minimize"), false);
});

test("a click on Settings opens the settings window", () => {
  const { mod, calls } = harness();
  find(mod.render(), "tabs-settings").handlers.click();
  assert.deepEqual(calls.at(-1), ["app.settings", undefined]);
});

test("the dot shows only while an app update waits", () => {
  assert.equal(find(harness().mod.render(), "tabs-settings-update"), undefined);
  assert.ok(find(harness({ updateReady: "0.1.19" }).mod.render(), "tabs-settings-update"));
});

test("Files opens the panel on the file tree, and a second click on the shown one hides it", () => {
  const closed = harness();
  find(closed.mod.render(), "panel-files").handlers.click();
  assert.deepEqual(closed.calls.slice(-2), [
    ["layout.select", { stack: "panel-body", child: "files" }],
    ["layout.show", { id: "panel" }],
  ]);
  const open = harness({ panel: { hidden: false }, active: "files" });
  find(open.mod.render(), "panel-files").handlers.click();
  assert.deepEqual(open.calls.at(-1), ["layout.hide", { id: "panel" }]);
});

test("releasing on a tab selects it", () => {
  const { mod, calls } = harness();
  find(mod.render(), "tab-b").handlers.up();
  assert.deepEqual(calls.at(-1), ["tab.select", { id: "b" }]);
});
