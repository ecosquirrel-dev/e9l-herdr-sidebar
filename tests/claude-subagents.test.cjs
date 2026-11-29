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
    `${source}\nglobalThis.ClaudeSubagents = ClaudeSubagents; globalThis.claudeSlug = claudeSlug; globalThis.claudeSubagentState = claudeSubagentState;`,
    context,
  );
  return { live, meta, context, tracker: new context.ClaudeSubagents() };
}

const MIN = 60000;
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

test("running helpers show under their terminal; ones over at first read stay hidden", async () => {
  const { meta, tracker } = machine();
  meta("a1", { description: "Explore auth", agentType: "Explore", model: "sonnet" });
  meta("a2", { description: "Old review", finished: true });
  assert.equal(await tracker.poll(0), true);
  assert.deepEqual(states(tracker.list("t1")), ["Explore auth:running"]);
  assert.equal(tracker.list("t1")[0].type, "Explore");
  assert.equal(tracker.list("t9").length, 0);
});

test("a helper seen running lingers ten minutes after it ends, then goes", async () => {
  const { meta, tracker } = machine();
  meta("a1", { description: "Explore auth" });
  await tracker.poll(0);
  meta("a1", { description: "Explore auth", finished: true });
  assert.equal(await tracker.poll(1 * MIN), true);
  assert.deepEqual(states(tracker.list("t1")), ["Explore auth:done"]);
  assert.equal(await tracker.poll(10 * MIN), false);
  assert.deepEqual(states(tracker.list("t1")), ["Explore auth:done"]);
  assert.equal(await tracker.poll(11 * MIN), true);
  assert.equal(tracker.list("t1").length, 0);
});

test("a helper that started and ended between two polls still lingers", async () => {
  const { meta, tracker } = machine();
  await tracker.poll(0);
  meta("a3", { description: "Quick lookup", finished: true, stoppedByUser: true });
  await tracker.poll(MIN);
  assert.deepEqual(states(tracker.list("t1")), ["Quick lookup:stopped"]);
});

test("an ended helper's meta file is read once, a running one on every poll", async () => {
  const { live, meta, tracker } = machine();
  meta("a1", { description: "Runs" });
  await tracker.poll(0);
  meta("a1", { description: "Runs", finished: true });
  await tracker.poll(1);
  await tracker.poll(2);
  await tracker.poll(3);
  const metaReads = live.reads.filter((f) => f.endsWith("agent-a1.meta.json")).length;
  assert.equal(metaReads, 2);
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

test("a session file without helpers yet still counts as read, so a quick helper lingers", async () => {
  const { meta, tracker } = machine();
  await tracker.poll(0);
  meta("q", { description: "Quick", finished: true });
  await tracker.poll(1);
  assert.deepEqual(states(tracker.list("t1")), ["Quick:done"]);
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
    { id: "s/a1", description: "Explore auth", type: "Explore", model: "sonnet", state: "running", endedAt: null },
    { id: "s/a2", description: "Review diff", type: "general-purpose", model: null, state: "done", endedAt: 0 },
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
  mod.claude.visible.set("t1", [{ id: "s/a1", description: "X", type: null, model: null, state: "stopped", endedAt: 0 }]);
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
