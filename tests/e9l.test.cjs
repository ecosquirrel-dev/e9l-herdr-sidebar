// What e9l Sidebar adds to Better Sidebar: name-seeded colors, faded stale spaces, Phosphor
// icons on the avatar and the space menu's GitHub link. Uses the spaces harness's loader.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const runtime = path.join(__dirname, "../mods/e9l-sidebar");

const DAY_MS = 86400000;

// Loads the given runtime files into one context with imports and exports stripped, as the
// other suites do, so their top-level functions can be called directly.
function load(files, globals = {}) {
  const context = vm.createContext({ Date, JSON, Math, Map, Set, console, ...globals });
  for (const file of files) {
    const source = fs
      .readFileSync(path.join(runtime, file), "utf8")
      .replace(/^import\s+[\s\S]*?;\n/gm, "")
      .replaceAll("export ", "");
    vm.runInContext(source, context);
  }
  return context;
}

function element() {
  const node = { nodes: [], attributes: {} };
  const proxy = new Proxy(node, {
    get(target, key) {
      if (key in target) return target[key];
      if (key === "child") return (c) => (target.nodes.push(c), proxy);
      if (key === "when") return (c, build) => (c && build(proxy), proxy);
      return (...args) => ((target.attributes[key] = args), proxy);
    },
  });
  return proxy;
}

const colorsOf = () => {
  const ctx = load(["views/spaces.js"], { shared: () => ({}), spaces: () => [], panes: () => [] });
  // Copied into this realm, so results from two contexts compare equal.
  return (list) => ({ ...vm.runInContext("spaceColors", ctx)(list) });
};

test("a space's color follows its name, the same on every run and in any order", () => {
  const spaceColors = colorsOf();
  const list = [
    { id: "a", name: "ASTRON" },
    { id: "b", name: "ORBIT-CHAT" },
    { id: "c", name: "CORTEX" },
  ];
  const first = spaceColors(list);
  assert.deepEqual(spaceColors([...list].reverse()), first);
  assert.deepEqual(colorsOf()(list), first);
  for (const color of Object.values(first)) assert.match(color, /^#[0-9a-f]{6}$/);
});

test("up to twelve spaces always get twelve different colors, even with clashing names", () => {
  const spaceColors = colorsOf();
  const list = Array.from({ length: 12 }, (_, i) => ({ id: `s${i}`, name: `ORBIT-${i}` }));
  assert.equal(new Set(Object.values(spaceColors(list))).size, 12);
});

test("renaming a space recolors it", () => {
  const spaceColors = colorsOf();
  const before = spaceColors([{ id: "a", name: "api" }, { id: "b", name: "web" }]);
  const after = spaceColors([{ id: "a", name: "billing" }, { id: "b", name: "web" }]);
  assert.notEqual(after.a, before.a);
});

test("a space fades after a quiet week, unless it is shown or nothing is known", () => {
  const ctx = load(["views/spaces.js"], { shared: () => ({}), spaces: () => [], panes: () => [] });
  const Spaces = vm.runInContext("Spaces", ctx);
  const mod = Object.create(Spaces.prototype);
  mod.changed = {};
  const now = Date.now();
  const w = (active, tabs = []) => ({ id: "s", active, tabs });
  assert.equal(mod.stale({ w: w(false), g: { committed: now - 8 * DAY_MS } }), true);
  assert.equal(mod.stale({ w: w(false), g: { committed: now - 2 * DAY_MS } }), false);
  assert.equal(mod.stale({ w: w(true), g: { committed: now - 30 * DAY_MS } }), false, "the shown space");
  assert.equal(mod.stale({ w: w(false), g: null }), false, "no time known");
  mod.changed = { t1: { s: "idle", at: now - DAY_MS } };
  assert.equal(mod.stale({ w: w(false, [{ id: "t1" }]), g: { committed: now - 30 * DAY_MS } }), false, "a recent tab keeps it lit");
});

test("the avatar shows the picked Phosphor icon, else the name's initial", () => {
  const icons = [];
  const ctx = load(["views/ui.js", "views/icon-picker.js", "views/spaces.js"], {
    shared: () => ({}),
    spaces: () => [],
    panes: () => [],
    theme: () => ({}),
    h_flex: element,
    v_flex: element,
    div: element,
    svg: (p) => (icons.push(p), element()),
  });
  const Spaces = vm.runInContext("Spaces", ctx);
  const mod = Object.create(Spaces.prototype);
  mod.renderFrame = { colors: { s: "#336699" }, icons: { s: "rocket" } };
  const picked = mod.avatar({ id: "s", name: "shop" }, {});
  assert.deepEqual(icons, ["mods/e9l-sidebar/phosphor/rocket.svg"]);
  assert.equal(picked.nodes.length, 1);
  mod.renderFrame = { colors: {}, icons: {} };
  const plain = mod.avatar({ id: "s", name: "shop" }, {});
  assert.deepEqual(plain.nodes, ["S"]);
});

test("every Phosphor name in the picker has its icon file", () => {
  const ctx = load(["views/phosphor-names.js"]);
  const names = vm.runInContext("NAMES", ctx);
  assert.ok(names.length > 1000);
  for (const name of names) assert.ok(fs.existsSync(path.join(runtime, "phosphor", `${name}.svg`)), name);
  for (const name of ["pencil-simple", "smiley", "github-logo", "git-branch", "x"])
    assert.ok(names.includes(name), `space menu icon ${name}`);
});

test("the space menu offers Open on GitHub only for a GitHub remote", async () => {
  const remotes = { origin: "git@github.com:owner/repo.git" };
  const exec = async (_cmd, args) => {
    if (args[0] === "remote" && args[1] === "get-url") {
      const url = remotes[args[2]];
      return url ? { code: 0, stdout: `${url}\n` } : { code: 2, stdout: "" };
    }
    if (args[0] === "remote") return { code: 0, stdout: Object.keys(remotes).join("\n") };
    return { code: 0, stdout: "" };
  };
  const ctx = load(["git/pr-status.js", "views/space-menu.js"], { exec });
  const githubUrl = vm.runInContext("githubUrl", ctx);
  const git = (args) => exec("git", args);
  assert.equal(await githubUrl(git), "https://github.com/owner/repo");
  remotes.origin = "https://gitlab.com/owner/repo.git";
  assert.equal(await githubUrl(git), null);
  delete remotes.origin;
  remotes.upstream = "https://github.com/other/repo";
  assert.equal(await githubUrl(git), "https://github.com/other/repo", "first remote without origin");
  const items = vm.runInContext("items", ctx);
  assert.ok(items("s", "main", "https://github.com/owner/repo").some((it) => it[1] === "open-url"));
  assert.ok(!items("s", "main", null).some((it) => it[1] === "open-url"));
});
