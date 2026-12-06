// The lists view: spaces and agents in one block, under tabs or one above the other.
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
      if (key === "child" || key === "trigger") return (c) => (target.nodes.push(c), proxy);
      if (key === "children") return (c) => (target.nodes.push(...c), proxy);
      if (key === "when") return (c, build) => (c && build(proxy), proxy);
      return (...args) => {
        if (key === "id") target.id = args[0];
        if (key === "on_click") target.handlers.click = args[0];
        return proxy;
      };
    },
  });
  return proxy;
}

async function harness({ settings = {}, tab = null, panes = [], sharedValues = {}, view = "lists" } = {}) {
  const pending = [];
  const stored = { "lists.tab": tab };
  const live = { order: [] };
  const tabOf = (id) => ({ id, name: id });
  const spaces = [
    { id: "shop", name: "shop", folder: "/shop", tabs: [tabOf("a"), tabOf("b"), tabOf("d")] },
    { id: "docs", name: "docs", folder: "/docs", tabs: [tabOf("c")] },
  ];
  const agent = (address, space, tab, status) => ({
    address,
    space,
    space_name: space,
    tab,
    tab_name: { a: "1", b: "2", c: "1" }[tab],
    program: { name: "Claude Code" },
    status,
    pane: `p-${address}`,
    seq: 1,
  });
  const agents = [agent("t1", "shop", "a", "idle"), agent("t2", "docs", "c", "done"), agent("t3", "shop", "b", "blocked")];
  live.agents = agents;
  live.spaces = spaces;
  const cx = { notify() {}, stop_propagation() {}, timer: { every() {} }, focus_handle: () => ({}), spawn: (fn) => pending.push(fn(cx)) };
  const context = {
    Date, JSON, Map, Set, Math, console,
    View: class {},
    div: element, svg: (p) => element().child(`svg:${p}`), image: (p) => element().child(`image:${p}`), v_flex: element, h_flex: element,
    Popover: { new: (id) => element().id(id) },
    HoverCard: { new: (id) => element().id(id) },
    ScrollHandle: { new: () => ({ scroll_to_item() {} }) },
    spaces: () => spaces,
    agents: () => agents,
    terminals: () => [],
    panes: () => panes,
    focused: () => null,
    machines: () => [],
    theme: () => new Proxy({}, { get: (_t, k) => String(k) }),
    layout: () => ({ id: "sidebar", size: { px: 268 } }),
    window: () => ({ active: true, platform: "macos" }),
    props: () => ({ view }),
    shared: (k) => sharedValues[k],
    setShared() {},
    setAgentOrder: (list) => (live.order = [...list]),
    run() {},
    openOverlay() {},
    hc: async () => ({ code: 0, stdout: '{"machines":[]}' }),
    checking: () => false,
    watchFolder: async () => { throw Error("No watcher in tests"); },
    exec: async () => ({ code: 1, stdout: "" }),
    appHome: () => "/app",
    readTextFile: async () => JSON.stringify({ settings }),
    localStorage: { getItem: (k) => stored[k] ?? null, setItem: (k, v) => (stored[k] = v) },
  };
  vm.createContext(context);
  // Each file in its own scope, as a module is; its exports become globals for the next.
  for (const file of ["settings.js", "defaults.js", "git/pr-status.js", "git/checkouts.js", "views/find-node.js", "views/ui.js", "views/phosphor-names.js", "views/icon-picker.js", "views/space-card.js", "views/spaces.js", "claude/subagents.js", "claude/worker-card.js", "claude/session-card.js", "claude/step-card.js", "views/agents.js", "views/lists.js"]) {
    const source = fs.readFileSync(path.join(runtime, file), "utf8").replace(/^import\s+[\s\S]*?;\n/gm, "");
    const names = [...source.matchAll(/^export (?:async )?(?:class|function|const) (\w+)/gm)].map((m) => m[1]);
    vm.runInContext(`Object.assign(globalThis, (() => { ${source.replaceAll("export ", "")}\nreturn { ${names.join(", ")} }; })());`, context);
  }
  const mod = new context.Lists();
  mod.init({}, cx);
  while (pending.length) await Promise.all(pending.splice(0));
  return { mod, live, stored, cx, context };
}

const find = (node, id) => (node?.id === id ? node : node?.nodes?.map((n) => find(n, id)).find(Boolean));
const ids = (node, out = []) => (node?.id && out.push(node.id), (node?.nodes ?? []).forEach((n) => ids(n, out)), out);
const text = (node) => (typeof node === "string" ? node : (node?.nodes ?? []).map(text).join(" "));

test("Spaces shows each space's tabs beneath it, as their agents where they have any, and next-agent keys follow that order", async () => {
  const { mod, live } = await harness();
  const drawn = ids(mod.render()).filter((id) => /^(space-(shop|docs)|ag-t\d|tab-\w)$/.test(id));
  assert.deepEqual(drawn, ["space-shop", "ag-t1", "ag-t3", "tab-d", "space-docs", "ag-t2"]);
  // A tab nobody named, whose agent has no telling title, reads as Herdr's tab bar: its program, not "1".
  assert.match(text(find(mod.render(), "ag-t1")), /^\s*Claude Code\s*$/);
  assert.deepEqual(live.order, ["t1", "t3", "t2"]);
});

test("under a space its agents come first, a shell tab before them in tab order moves below", async () => {
  const { mod, live } = await harness();
  // Tab order: shell d, agent a, shell e, agent b.
  live.spaces[0].tabs = [{ id: "d", name: "d" }, { id: "a", name: "a" }, { id: "e", name: "e" }, { id: "b", name: "b" }];
  const drawn = ids(mod.render()).filter((id) => /^(space-(shop|docs)|ag-t\d|tab-\w)$/.test(id));
  assert.deepEqual(drawn, ["space-shop", "ag-t1", "ag-t3", "tab-d", "tab-e", "space-docs", "ag-t2"]);
  assert.deepEqual(live.order, ["t1", "t3", "t2"], "next-agent keys follow the drawn order");
});

test("the Agents tab counts agents, and picking a tab keeps it", async () => {
  const { mod, stored, cx } = await harness();
  const root = mod.render();
  assert.match(text(find(root, "lists-tab-agents")), /Agents 3/);
  assert.equal(find(root, "lists-tab-unread"), undefined);
  find(root, "lists-tab-agents").handlers.click({}, cx);
  assert.equal(stored["lists.tab"], "agents");
});

test("the tab picked last comes back, and an old Unread one falls back to Spaces", async () => {
  assert.ok(find((await harness({ tab: "unread" })).mod.render(), "space-shop"));
  const { mod } = await harness({ tab: "agents" });
  const root = mod.render();
  assert.ok(find(root, "ag-list"));
  assert.equal(find(root, "space-shop"), undefined);
});

test("combined off puts spaces above agents, without tabs", async () => {
  const { mod } = await harness({ settings: { combined: false } });
  const root = mod.render();
  assert.equal(find(root, "lists-tab-spaces"), undefined);
  assert.ok(find(root, "space-shop"));
  assert.ok(find(root, "ag-list"));
  assert.equal(find(root, "space-agents-shop"), undefined);
});

test("in Spaces a pinned agent stays beneath its space", async () => {
  const { mod, live } = await harness();
  live.agents.find((a) => a.address === "t3").pinned = true;
  const order = ids(mod.render()).filter((id) => /^(space-(shop|docs)|ag-t\d)$/.test(id));
  assert.deepEqual(order, ["space-shop", "ag-t1", "ag-t3", "space-docs", "ag-t2"]);
});

test("a mod's tab shows its pane's own published icon before the mod's, in colour when it says so", async () => {
  const panes = [{ pane: "pd", tab: "d", mod: "better-files" }];
  const modIcons = { "better-files": "mods/better-files/icons/file.svg" };
  const { mod } = await harness({
    panes,
    sharedValues: { "mod-icons": modIcons, "pane-heads": { pd: { icon: "mods/better-icons/icons/javascript.svg", color: true } } },
  });
  const row = text(find(mod.render(), "tab-d"));
  assert.match(row, /image:mods\/better-icons\/icons\/javascript\.svg/);
  assert.doesNotMatch(row, /svg:mods\/better-files/);
  const { mod: plain } = await harness({
    panes,
    sharedValues: { "mod-icons": modIcons, "pane-heads": { pd: { icon: "mods/better-changes/icons/file.svg" } } },
  });
  assert.match(text(find(plain.render(), "tab-d")), /svg:mods\/better-changes\/icons\/file\.svg/);
  const { mod: other } = await harness({
    panes,
    sharedValues: { "mod-icons": modIcons, "pane-heads": { p9: { icon: "mods/better-icons/icons/javascript.svg", color: true } } },
  });
  assert.match(text(find(other.render(), "tab-d")), /svg:mods\/better-files\/icons\/file\.svg/);
});

test("a split mod tab shows the head any of its panes published", async () => {
  const { mod } = await harness({
    panes: [
      { pane: "pa", tab: "d", mod: "branch-pr" },
      { pane: "pd", tab: "d", mod: "better-files" },
    ],
    sharedValues: {
      "mod-icons": { "branch-pr": "mods/branch-pr/pull-request.svg" },
      "pane-heads": { pd: { icon: "mods/better-icons/icons/javascript.svg", color: true } },
    },
  });
  const row = text(find(mod.render(), "tab-d"));
  assert.match(row, /image:mods\/better-icons\/icons\/javascript\.svg/);
  assert.doesNotMatch(row, /pull-request/);
});

test("an Agents row reads its tab's title, then its space", async () => {
  const { mod, live } = await harness({ tab: "agents" });
  live.agents[0].title = "✳ Herdr Sidebar Issues";
  assert.match(text(find(mod.render(), "ag-t1")), /^\s*Herdr Sidebar Issues\s+shop/, "not its position, 1");
});

test("a tab nobody named reads as Herdr's tab bar: its agent's title, else its program, never its position", async () => {
  const { mod, live } = await harness({
    panes: [
      { pane: "p-t1", terminal: "t1", tab: "a", cwd: "/shop", title: "✳ Herdr Sidebar Issues", program: { name: "Claude Code", agent: true, key: "claude" } },
      { pane: "p-d", terminal: "t4", tab: "d", cwd: "/shop", title: "~/shop", program: { name: "bash" } },
    ],
  });
  for (const s of live.spaces) for (const tab of s.tabs) tab.name = String(s.tabs.indexOf(tab) + 1);
  const tree = mod.render();
  assert.match(text(find(tree, "ag-t1")), /Herdr Sidebar Issues/);
  assert.match(text(find(tree, "tab-d")), /^\s*bash\s*$/);
  // Once someone names it, that name stays.
  live.spaces[0].tabs[2] = { ...live.spaces[0].tabs[2], name: "Server", named: true };
  assert.match(text(find(mod.render(), "tab-d")), /^\s*Server/);
});

test("a mod's tab shows the icon the mod publishes, and a tab with neither keeps the gap", async () => {
  const { mod } = await harness({
    panes: [{ pane: "pd", tab: "d", mod: "better-files" }],
    sharedValues: { "mod-icons": { "better-files": "mods/better-files/icons/file.svg" } },
  });
  assert.match(text(find(mod.render(), "tab-d")), /svg:mods\/better-files\/icons\/file\.svg/);
  const { mod: bare } = await harness();
  assert.doesNotMatch(text(find(bare.render(), "tab-d")), /svg:/);
});

test("the Spaces tab offers the space sort beside New space, and Agents its own sort", async () => {
  const { mod } = await harness({ tab: "spaces" });
  const tree = mod.render();
  assert.ok(find(tree, "space-sort-menu"), "space sort on Spaces");
  assert.ok(find(tree, "space-new"));
  const { mod: agentsTab } = await harness({ tab: "agents" });
  const other = agentsTab.render();
  assert.equal(find(other, "space-sort-menu"), undefined);
  assert.ok(find(other, "ag-sort-menu"));
});

test("combined render reuses one spaces/panes snapshot and shared icon maps across plain tabs", async () => {
  const manySpaces = Array.from({ length: 10 }, (_, i) => ({
    id: `s${i}`,
    name: `space-${i}`,
    folder: `/repo-${i}`,
    tabs: [
      { id: `ag${i}`, name: `agent-${i}` },
      { id: `pl${i}`, name: `plain-${i}` },
    ],
  }));
  const manyAgents = Array.from({ length: 10 }, (_, i) => ({
    address: `a${i}`,
    space: `s${i}`,
    space_name: `space-${i}`,
    tab: `ag${i}`,
    tab_name: `agent-${i}`,
    program: { name: "Claude Code" },
    status: "idle",
    pane: `pa${i}`,
    seq: i,
  }));
  const manyPanes = Array.from({ length: 10 }, (_, i) => ({
    pane: `pp${i}`,
    tab: `pl${i}`,
    mod: "better-files",
  }));
  const sharedValues = {
    "mod-icons": { "better-files": "mods/better-files/icons/file.svg" },
    "pane-heads": { pp0: { icon: "mods/better-icons/icons/javascript.svg", color: true } },
  };
  const { mod, context } = await harness({ panes: manyPanes, sharedValues });
  context.spaces = () => manySpaces;
  context.agents = () => manyAgents;
  for (const s of manySpaces) mod.spaces.shown.add(s.id);
  const counts = { spaces: 0, panes: 0, agents: 0, terminals: 0, focused: 0, shared: 0 };
  for (const name of Object.keys(counts)) {
    const orig = context[name];
    context[name] = (...args) => {
      counts[name]++;
      return orig(...args);
    };
  }
  const tree = mod.render();
  // e9l Sidebar reads space.icons once more, in the spaces snapshot.
  assert.deepEqual(counts, { spaces: 1, panes: 1, agents: 1, terminals: 1, focused: 1, shared: 7 });
  assert.equal(mod.spaces.renderFrame, null);
  assert.match(text(find(tree, "tab-pl0")), /image:mods\/better-icons\/icons\/javascript\.svg/);
  assert.match(text(find(tree, "tab-pl1")), /svg:mods\/better-files\/icons\/file\.svg/);
});

test("combined render replaces a stale spaces renderFrame left by an interrupted pass", async () => {
  const { mod, context } = await harness({
    panes: [
      { pane: "p-t1", terminal: "t1", tab: "a", cwd: "/shop" },
      { pane: "p-d", terminal: "t4", tab: "d", cwd: "/shop", program: { name: "fish", shell: true } },
    ],
  });
  context.spaces = () => [
    {
      id: "shop",
      name: "shop",
      folder: "/shop",
      tabs: [
        { id: "a", name: "a" },
        { id: "d", name: "shop fish" },
      ],
    },
  ];
  mod.spaces.renderFrame = {
    sp: [{ id: "shop", name: "stale-shop", folder: "/shop", tabs: [{ id: "a", name: "a" }] }],
    ps: [{ pane: "p-t1", terminal: "t1", tab: "a", cwd: "/shop" }],
    ms: [],
    sort: { id: "manual" },
    colors: {},
    folderBySpace: new Map([["shop", "/shop"]]),
    branchBySpace: new Map(),
    checkoutKeyBySpace: new Map([["shop", '[null,"/shop"]']]),
    statusBySpace: new Map(),
  };
  const tree = mod.render();
  assert.equal(mod.spaces.renderFrame, null);
  assert.ok(find(tree, "tab-d"), "new plain terminal tab appears instead of stale renderFrame");
  assert.ok(!text(tree).includes("stale-shop"));
});


test("the tree view shows only spaces with their tabs and agents, under the plain Spaces header", async () => {
  const { mod } = await harness({ view: "tree", tab: "agents" });
  const root = mod.render();
  assert.equal(find(root, "lists-tab-spaces"), undefined, "no Spaces/Agents tab bar");
  assert.equal(find(root, "lists-tab-agents"), undefined);
  const drawn = ids(root).filter((id) => /^(space-(shop|docs)|ag-t\d|tab-\w)$/.test(id));
  assert.deepEqual(drawn, ["space-shop", "ag-t1", "ag-t3", "tab-d", "space-docs", "ag-t2"], "a saved Agents tab is ignored");
});

test("in the tree view a pinned agent stays beneath its space, with no Pinned group", async () => {
  const { mod, live } = await harness({ view: "tree" });
  live.agents.find((a) => a.address === "t3").pinned = true;
  const order = ids(mod.render()).filter((id) => /^(space-(shop|docs)|ag-t\d)$/.test(id));
  assert.deepEqual(order, ["space-shop", "ag-t1", "ag-t3", "space-docs", "ag-t2"]);
  assert.deepEqual(live.order, ["t1", "t3", "t2"], "next-agent keys follow the drawn order");
});

test("under its space, a row with a program icon drops the program's name; one without keeps it", async () => {
  const { mod, live } = await harness({
    panes: [
      { pane: "p-t1", terminal: "t1", tab: "a", cwd: "/shop" },
      { pane: "p-d", terminal: "t4", tab: "d", cwd: "/shop", program: { name: "Node", icon: "icons/node.svg", tint: true } },
    ],
  });
  live.agents[0].program = { name: "Claude Code", icon: "icons/claude.svg", tint: true };
  const tree = mod.render();
  assert.doesNotMatch(text(find(tree, "ag-t1")), /Claude Code/, "the icon already says Claude Code");
  // An unnamed tab is called after its program, as the tab bar does; the icon adds no second "Node".
  assert.equal(text(find(tree, "tab-d")).match(/Node/g).length, 1, "the name once, no program label after it");
  assert.match(text(find(tree, "ag-t3")), /Claude Code/, "without an icon the name stays");
});

test("under its space an agent row shows no time; the Agents list keeps it", async () => {
  const { mod, live } = await harness();
  for (const a of live.agents) a.changed_at = Date.now() - 3 * 60000;
  const nested = mod.render();
  assert.doesNotMatch(text(find(nested, "ag-t1")), /\d+m\b/);
  const { mod: list, live: live2 } = await harness({ tab: "agents" });
  for (const a of live2.agents) a.changed_at = Date.now() - 3 * 60000;
  assert.match(text(find(list.render(), "ag-t1")), /\d+m\b/);
});
