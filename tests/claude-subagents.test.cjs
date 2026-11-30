const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const runtime = path.join(__dirname, "../mods/e9l-sidebar");

const HOME = "/home/me";
const SESSION = "s-1";
const CWD = "D:\\vscode\\my repo";
const DIR = `${HOME}/.claude/projects/D--vscode-my-repo/${SESSION}/subagents`;

// A fake machine: Herdr's terminals, `hc get`, and the files Claude Code writes.
function machine() {
  const live = {
    terminals: [{ address: "t1", state: "live", report: { app: "claude-code" }, foreground: { pid: 42 } }],
    files: { [`${HOME}/.claude/sessions/42.json`]: JSON.stringify({ sessionId: SESSION, cwd: CWD }) },
    hcCalls: [],
    hcOut: "{}",
    reads: [],
  };
  const meta = (id, value) => (live.files[`${DIR}/agent-${id}.meta.json`] = JSON.stringify(value));
  const context = {
    Date,
    JSON,
    Map,
    Set,
    Math,
    console,
    terminals: () => live.terminals,
    home: () => HOME,
    hc: async (args) => (live.hcCalls.push(args), { code: 0, stdout: live.hcOut }),
    readTextFile: async (file) => (live.reads.push(file), live.files[file] ?? null),
    fs: {
      readdir: async (dir) => {
        const names = Object.keys(live.files)
          .filter((f) => f.startsWith(`${dir}/`))
          .map((f) => f.slice(dir.length + 1));
        if (!names.length) throw Error("ENOENT");
        return names;
      },
    },
  };
  vm.createContext(context);
  const source = fs
    .readFileSync(path.join(runtime, "claude/subagents.js"), "utf8")
    .replace(/^import\s+[\s\S]*?;\n/gm, "")
    .replaceAll("export ", "");
  vm.runInContext(
    `${source}\nglobalThis.ClaudeSubagents = ClaudeSubagents; globalThis.claudeSlug = claudeSlug; globalThis.claudeSubagentState = claudeSubagentState; globalThis.claudeShown = claudeShown;`,
    context,
  );
  return { live, meta, context, tracker: new context.ClaudeSubagents() };
}

// Values made inside the vm belong to its realm: copy them out before a deep comparison.
const plain = (value) => JSON.parse(JSON.stringify(value));
const states = (list) => plain(list.map((c) => `${c.description}:${c.state}`));

test("the project slug turns every character outside letters and digits into a dash", () => {
  const { context } = machine();
  assert.equal(context.claudeSlug("D:\\vscode\\e9l-claude-astron"), "D--vscode-e9l-claude-astron");
  assert.equal(context.claudeSlug("C:\\Users\\Matthias Schaper\\x_y.z"), "C--Users-Matthias-Schaper-x-y-z");
});

test("a meta file says running until it is finished or stopped by the user", () => {
  const { context } = machine();
  assert.equal(context.claudeSubagentState({}), "running");
  assert.equal(context.claudeSubagentState({ finished: true }), "done");
  assert.equal(context.claudeSubagentState({ finished: true, stoppedByUser: true }), "stopped");
});

test("running helpers show under their terminal; finished ones without a running relative do not", async () => {
  const { meta, tracker } = machine();
  meta("a1", { description: "Explore auth", agentType: "Explore", model: "sonnet" });
  meta("a2", { description: "Old review", finished: true });
  assert.equal(await tracker.poll(0), true);
  assert.deepEqual(states(tracker.list("t1")), ["Explore auth:running"]);
  assert.equal(tracker.list("t1")[0].type, "Explore");
  assert.equal(tracker.list("t9").length, 0);
});

test("a helper goes on the first poll after it ends", async () => {
  const { meta, tracker } = machine();
  meta("a1", { description: "Explore auth" });
  await tracker.poll(0);
  meta("a1", { description: "Explore auth", finished: true, stoppedByUser: true });
  assert.equal(await tracker.poll(1), true);
  assert.equal(tracker.list("t1").length, 0);
});

test("a resumed helper shows again: every poll reads every meta file", async () => {
  const { live, meta, tracker } = machine();
  meta("w1", { description: "Worker 1", finished: true });
  await tracker.poll(0);
  assert.equal(tracker.list("t1").length, 0);
  meta("w1", { description: "Worker 1" });
  await tracker.poll(1);
  assert.deepEqual(states(tracker.list("t1")), ["Worker 1:running"]);
  assert.equal(live.reads.filter((f) => f.endsWith("agent-w1.meta.json")).length, 2);
});

test("the list keeps the order helpers were first seen in, not the file names'", async () => {
  const { meta, tracker } = machine();
  meta("zz", { description: "First" });
  await tracker.poll(0);
  meta("aa", { description: "Second" });
  await tracker.poll(1);
  assert.deepEqual(states(tracker.list("t1")), ["First:running", "Second:running"]);
});

test("without a foreground pid from Herdr, hc get names it, asked again only after a minute", async () => {
  const { live, meta, tracker } = machine();
  live.terminals = [{ address: "t1", state: "live", report: { app: "claude-code" } }];
  live.hcOut = JSON.stringify({ foreground: { pid: 42 } });
  meta("a1", { description: "Explore" });
  await tracker.poll(0);
  await tracker.poll(30000);
  assert.deepEqual(plain(live.hcCalls), [["get", "t1", "--json"]]);
  assert.deepEqual(states(tracker.list("t1")), ["Explore:running"]);
  await tracker.poll(61000);
  assert.equal(live.hcCalls.length, 2);
});

test("other programs, remote terminals and missing files show nothing and never throw", async () => {
  const { live, meta, tracker } = machine();
  meta("a1", { description: "Explore" });
  live.terminals = [
    { address: "t2", state: "live", report: { app: "codex" }, foreground: { pid: 42 } },
    { address: "vps/t3", state: "live", report: { app: "claude-code" }, foreground: { pid: 42 } },
    { address: "t4", state: "live", report: { app: "claude-code" }, foreground: { pid: 7 } },
    { address: "t5", state: "finished", report: { app: "claude-code" }, foreground: { pid: 42 } },
  ];
  assert.equal(await tracker.poll(0), false);
  assert.deepEqual([...tracker.visible.keys()], []);
  live.hcOut = "not json";
  live.terminals = [{ address: "t6", state: "live", report: { app: "claude-code" } }];
  assert.equal(await tracker.poll(1), false);
});

test("a helper started by another helper names its starter as parent", async () => {
  const { meta, tracker } = machine();
  meta("w1", { description: "Worker 1", spawnDepth: 1 });
  meta("p1", { description: "Plan 1", parentAgentId: "w1", spawnDepth: 2 });
  await tracker.poll(0);
  const [worker, plan] = plain(tracker.list("t1"));
  assert.equal(worker.parent, null);
  assert.equal(plan.parent, `${SESSION}/agent-w1`);
  assert.equal(plan.id, `${SESSION}/agent-p1`);
});

test("a finished Worker stays while a child of it still runs, and goes with it", async () => {
  const { meta, tracker } = machine();
  meta("w1", { description: "Worker 1", finished: true });
  meta("i1", { description: "Implement 1", parentAgentId: "w1" });
  meta("old", { description: "Old worker", finished: true });
  await tracker.poll(0);
  assert.deepEqual(states(tracker.list("t1")).sort(), ["Implement 1:running", "Worker 1:done"]);
  meta("i1", { description: "Implement 1", parentAgentId: "w1", finished: true });
  await tracker.poll(1);
  assert.equal(tracker.list("t1").length, 0);
});

test("a Worker's whole branch goes the moment the Worker ends", async () => {
  const { meta, tracker } = machine();
  meta("w1", { description: "Worker 1" });
  meta("p1", { description: "Plan 1", parentAgentId: "w1", finished: true });
  await tracker.poll(0);
  assert.deepEqual(states(tracker.list("t1")).sort(), ["Plan 1:done", "Worker 1:running"]);
  meta("w1", { description: "Worker 1", finished: true });
  await tracker.poll(1);
  assert.equal(tracker.list("t1").length, 0);
});

test("claudeShown keeps running helpers, their ancestors and descendants, nothing else", () => {
  const { context } = machine();
  const c = (id, parent, state) => ({ id, parent, state });
  const list = [
    c("root", null, "done"),
    c("mid", "root", "done"),
    c("leaf", "mid", "running"),
    c("sibling", "root", "done"),
    c("gone", null, "done"),
    c("goneKid", "gone", "done"),
    c("orphan", "missing", "running"),
  ];
  assert.deepEqual(plain(context.claudeShown(list).map((x) => x.id)), ["root", "mid", "leaf", "sibling", "orphan"]);
});

// ── Drawn under the agent ─────────────────────────────────────────────────────

function agentsView() {
  const element = () => {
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
          if (key === "tooltip") target.tooltip = args[0];
          return proxy;
        };
      },
    });
    return proxy;
  };
  const commands = [];
  const context = {
    Date, JSON, Map, Set, Math, console,
    div: element, svg: (p) => element().child(`svg:${p}`), image: element, v_flex: element, h_flex: element,
    Popover: { new: element },
    agents: () => [], terminals: () => [], panes: () => [], focused: () => null, spaces: () => [],
    run: (name, args) => commands.push({ name, args }),
    theme: () => new Proxy({}, { get: (_t, k) => String(k) }),
    shared: () => undefined, setShared() {}, setAgentOrder() {},
    window: () => ({ platform: "windows" }), layout: () => ({ id: "sidebar", size: { px: 268 } }),
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    appHome: () => "/app", readTextFile: async () => null,
    checking: () => true,
  };
  vm.createContext(context);
  const read = (file) =>
    fs.readFileSync(path.join(runtime, file), "utf8").replace(/^import\s+[\s\S]*?;\n/gm, "").replaceAll("export ", "");
  vm.runInContext(
    ["settings.js", "defaults.js", "views/find-node.js", "views/ui.js", "claude/subagents.js", "views/agents.js"].map(read).join("\n") +
      "\nglobalThis.Agents = Agents;",
    context,
  );
  const mod = new context.Agents();
  mod.init({}, { timer: { every() {} }, notify() {}, focus_handle: () => ({}), spawn() {} });
  // readView() sets the listed statuses before rows are drawn.
  mod.listed = new Map();
  return { mod, commands };
}

const find = (node, id) => (node?.id === id ? node : node?.nodes?.map((n) => find(n, id)).find(Boolean));
const text = (node) => (typeof node === "string" ? node : (node?.nodes ?? []).map(text).join(" "));
const view = { all: [], childrenByParent: new Map(), shown: null, byPriority: false, nested: true, now: 0, label: () => "Work" };
const parent = { address: "t1", pane: "p-t1", status: "working", tab: "a", program: { name: "Claude Code" } };

test("Claude helpers hang under their agent, running and done, and a click focuses the agent", () => {
  const { mod, commands } = agentsView();
  mod.claude.visible.set("t1", [
    { id: "s/a1", description: "Explore auth", type: "Explore", model: "sonnet", state: "running" },
    { id: "s/a2", description: "Review diff", type: "general-purpose", model: null, state: "done" },
  ]);
  const rows = mod.agentWithSubs(parent, 0, view, new Proxy({}, { get: (_t, k) => String(k) }));
  assert.deepEqual(plain(rows.map((r) => r.id)), ["ag-t1", "cc-s/a1", "cc-s/a2"]);
  assert.match(text(rows[1]), /svg:mods\/e9l-sidebar\/icons\/bot\.svg Explore auth Explore svg:mods\/e9l-sidebar\/icons\/spinner\.svg/);
  assert.match(text(rows[2]), /Review diff general-purpose svg:mods\/e9l-sidebar\/icons\/check\.svg/);
  assert.equal(rows[1].tooltip, "Explore · sonnet");
  // The fold button counts them too.
  assert.ok(find(rows[0], "fold-t1"));
  rows[2].handlers.click();
  assert.deepEqual(plain(commands), [{ name: "pane.focus", args: { pane: "p-t1" } }]);
});

test("folding the agent hides its Claude helpers, and an agent without any draws one row", () => {
  const { mod } = agentsView();
  const t = new Proxy({}, { get: (_t, k) => String(k) });
  assert.deepEqual(plain(mod.agentWithSubs(parent, 0, view, t).map((r) => r.id)), ["ag-t1"]);
  mod.claude.visible.set("t1", [{ id: "s/a1", description: "X", type: null, model: null, state: "stopped" }]);
  mod.folded.add("t1");
  assert.deepEqual(plain(mod.agentWithSubs(parent, 0, view, t).map((r) => r.id)), ["ag-t1"]);
  mod.folded.delete("t1");
  const [, row] = mod.agentWithSubs(parent, 0, view, t);
  assert.match(text(row), /svg:mods\/e9l-sidebar\/icons\/x\.svg/);
  assert.equal(row.tooltip, "Claude sub-agent");
});

test("the icons the helper rows draw ship with the mod", () => {
  for (const name of ["bot", "check", "x", "spinner"]) assert.ok(fs.existsSync(path.join(runtime, `icons/${name}.svg`)), name);
});

// ── Nested helpers ────────────────────────────────────────────────────────────

const helper = (id, parent, state = "running") => ({
  id, parent, description: id, type: null, model: null, state,
});
const theme = new Proxy({}, { get: (_t, k) => String(k) });
const ids = (rows) => plain(rows.map((r) => r.id));

test("helpers hang under the helper that started them, one level deeper each", () => {
  const { mod } = agentsView();
  mod.claude.visible.set("t1", [
    helper("w1", null, "done"),
    helper("w2", null),
    helper("p1", "w1", "done"),
    helper("i1", "w1"),
    helper("p2", "w2"),
  ]);
  const subs = mod.claudeSubs(parent, false);
  assert.deepEqual(
    plain(subs.map((s) => `${s.claude.id}:${s.lines.join("")}`)),
    ["w1:├", "p1:│├", "i1:│└", "w2:└", "p2:└"],
  );
  assert.deepEqual(ids(mod.agentWithSubs(parent, 0, view, theme)), ["ag-t1", "cc-w1", "cc-p1", "cc-i1", "cc-w2", "cc-p2"]);
});

test("a helper whose starter is not shown hangs on the agent itself", () => {
  const { mod } = agentsView();
  mod.claude.visible.set("t1", [helper("i1", "gone")]);
  assert.deepEqual(plain(mod.claudeSubs(parent, false).map((s) => s.lines)), [["└"]]);
});

test("every helper with children folds on its own, with a count colored by the most urgent", () => {
  const { mod } = agentsView();
  mod.claude.visible.set("t1", [helper("w1", null, "done"), helper("w2", null), helper("p1", "w1"), helper("x1", "p1")]);
  let rows = mod.agentWithSubs(parent, 0, view, theme);
  assert.ok(find(rows[1], "fold-cc-w1"), "a Worker with children has a chevron");
  assert.ok(find(rows[2], "fold-cc-p1"), "a nested helper with children too");
  assert.ok(!find(rows[4], "fold-cc-w2"), "a helper without children has none");
  // Folding the Worker hides its whole branch, and only that.
  find(rows[1], "fold-cc-w1").handlers.click({}, { stop_propagation() {}, notify() {} });
  rows = mod.agentWithSubs(parent, 0, view, theme);
  assert.deepEqual(ids(rows), ["ag-t1", "cc-w1", "cc-w2"]);
  const fold = find(rows[1], "fold-cc-w1");
  assert.match(text(fold), /chevron-right\.svg 2/);
  // Folding a deeper one hides only below it.
  mod.folded.delete("cc-w1");
  mod.folded.add("cc-p1");
  assert.deepEqual(ids(mod.agentWithSubs(parent, 0, view, theme)), ["ag-t1", "cc-w1", "cc-p1", "cc-w2"]);
});

test("unfolded skips a folded entry's deeper entries, whatever kind they are", () => {
  const { mod } = agentsView();
  const e = (address, depth) => ({ t: { address }, lines: Array(depth).fill("├") });
  const subs = [e("a", 1), e("b", 2), e("c", 3), e("d", 2), e("e", 1)];
  mod.folded.add("b");
  const out = mod.unfolded(subs);
  assert.deepEqual(plain(out.map((o) => o.s.t.address)), ["a", "b", "d", "e"]);
  assert.deepEqual(plain(out.map((o) => o.below.length)), [3, 1, 0, 0]);
});

test("a shown Worker shows every step below it, finished ones too, even after a fresh read", async () => {
  const { meta, tracker } = machine();
  meta("w1", { description: "Worker 1" });
  meta("p1", { description: "Plan 1", parentAgentId: "w1", finished: true });
  meta("i1", { description: "Implement 1", parentAgentId: "w1", finished: true });
  meta("x1", { description: "Deep 1", parentAgentId: "i1", finished: true });
  meta("old", { description: "Old worker", finished: true });
  meta("o1", { description: "Old plan", parentAgentId: "old", finished: true });
  await tracker.poll(0);
  assert.deepEqual(states(tracker.list("t1")).sort(), ["Deep 1:done", "Implement 1:done", "Plan 1:done", "Worker 1:running"]);
});

test("a helper's name shows exactly as Claude Code recorded it, and the row focuses the agent", () => {
  const { mod, commands } = agentsView();
  mod.claude.visible.set("t1", [helper("#2190 Plan Writer [2]", null)]);
  const [, row] = mod.agentWithSubs(parent, 0, view, theme);
  assert.match(text(row), /#2190 Plan Writer \[2\]/);
  row.handlers.click();
  assert.deepEqual(plain(commands), [{ name: "pane.focus", args: { pane: "p-t1" } }]);
});
