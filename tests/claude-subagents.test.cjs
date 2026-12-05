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
    `${source}\nglobalThis.ClaudeSubagents = ClaudeSubagents; globalThis.claudeSlug = claudeSlug; globalThis.claudeSubagentState = claudeSubagentState; globalThis.claudeShown = claudeShown; globalThis.claudeRepeats = claudeRepeats; globalThis.claudeRepeatBase = claudeRepeatBase;`,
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

test("a session that parked its work in a background job shows the job's helpers too", async () => {
  const { live, meta, tracker } = machine();
  // The terminal's session handed its work to job "j-1", a process of its own outside any terminal.
  live.files[`${HOME}/.claude/sessions/42.json`] = JSON.stringify({ sessionId: SESSION, cwd: CWD, parkedJobId: "j-1" });
  live.files[`${HOME}/.claude/sessions/77.json`] = JSON.stringify({ sessionId: "s-job", cwd: CWD, kind: "bg", jobId: "j-1" });
  live.files[`${HOME}/.claude/sessions/78.json`] = JSON.stringify({ sessionId: "s-other", cwd: CWD, kind: "bg", jobId: "j-2" });
  meta("a1", { description: "Explore auth" });
  const JOB = `${HOME}/.claude/projects/D--vscode-my-repo/s-job/subagents`;
  live.files[`${JOB}/agent-w.meta.json`] = JSON.stringify({ description: "Worker #111" });
  live.files[`${JOB}/agent-p.meta.json`] = JSON.stringify({ description: "#111 Plan Writer #1", parentAgentId: "w" });
  await tracker.poll(0);
  assert.deepEqual(
    plain(tracker.list("t1").map((c) => `${c.id}<${c.parent}`)),
    ["s-1/agent-a1<null", "s-job/agent-w<null", "s-job/agent-p<s-job/agent-w"],
  );
  // The job's session is looked up once, then kept.
  const lookups = live.reads.filter((r) => r.endsWith("78.json")).length;
  await tracker.poll(10000);
  assert.equal(live.reads.filter((r) => r.endsWith("78.json")).length, lookups);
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

test("a helper's run number is the trailing #N; a leading issue number stays", () => {
  const { context } = machine();
  assert.equal(context.claudeRepeatBase("#2299 Test Writer #2"), "#2299 Test Writer");
  assert.equal(context.claudeRepeatBase("Worker #2299"), "Worker");
  assert.equal(context.claudeRepeatBase("Plan the fix"), "Plan the fix");
});

test("runs of one helper under one parent become one row that keeps its place and counts up", () => {
  const { context } = machine();
  const h = (id, description, parent = "w") => ({ id, description, parent, state: "done" });
  const rows = context.claudeRepeats([
    { id: "w0", description: "Worker #2301", parent: null, state: "running" },
    { id: "w", description: "Worker #2299", parent: null, state: "running" },
    h("code", "#2299 Code Writer #1"),
    h("test1", "#2299 Test Writer #1"),
    h("plan", "#2299 Plan Writer #1"),
    h("test2", "#2299 Test Writer #2"),
    h("deep", "Read the spec", "test2"),
    // Another issue's Worker is not a second run, and the same name under it is another helper.
    { id: "w2", description: "Worker #2298", parent: null, state: "running" },
    h("test3", "#2299 Test Writer #1", "w2"),
  ]);
  assert.deepEqual(
    plain(rows.map((c) => `${c.id}<${c.parent}:${c.description}`)),
    [
      "w0<null:Worker #2301",
      "w<null:Worker #2299",
      "code<w:#2299 Code Writer #1",
      "test1<w:#2299 Test Writer #2",
      "plan<w:#2299 Plan Writer #1",
      "deep<test1:Read the spec",
      "w2<null:Worker #2298",
      "test3<w2:#2299 Test Writer #1",
    ],
  );
  assert.deepEqual(plain(rows[3].runs.map((c) => c.id)), ["test1", "test2"]);
});

test("a repeated helper's row runs while any run runs, else shows how the last run ended", () => {
  const { context } = machine();
  const run = (id, state) => ({ id, description: `Test Writer #${id}`, parent: "w", state });
  const state = (...runs) => context.claudeRepeats(runs)[0].state;
  assert.equal(state(run(1, "running"), run(2, "done")), "running");
  assert.equal(state(run(1, "done"), run(2, "running")), "running");
  assert.equal(state(run(1, "done"), run(2, "stopped")), "stopped");
  assert.equal(state(run(1, "stopped"), run(2, "done")), "done");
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
        // A hover card: its trigger is drawn, its content only kept for a look.
        if (key === "trigger") return (c) => (target.trigger = c, target.nodes.push(c), proxy);
        if (key === "content") return (c) => ((target.content = c), proxy);
        if (key === "when") return (c, build) => (c && build(proxy), proxy);
        return (...args) => {
          if (key === "id") target.id = args[0];
          if (key === "on_click") target.handlers.click = args[0];
          if (key === "tooltip") target.tooltip = args[0];
          if (key === "font_bold") target.bold = true;
          if (key === "text_color") target.color = args[0];
          if (key === "h") target.height = args[0];
          return proxy;
        };
      },
    });
    return proxy;
  };
  const commands = [];
  const paneList = [];
  const context = {
    Date, JSON, Map, Set, Math, console,
    div: element, svg: (p) => element().child(`svg:${p}`), image: element, v_flex: element, h_flex: element,
    Popover: { new: element },
    HoverCard: { new: (id) => element().id(id) },
    agents: () => [], terminals: () => [], panes: () => paneList, focused: () => null, spaces: () => [],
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
    ["settings.js", "defaults.js", "views/find-node.js", "views/ui.js", "claude/subagents.js", "claude/worker-card.js", "claude/session-card.js", "claude/step-card.js", "views/agents.js"].map(read).join("\n") +
      "\nglobalThis.Agents = Agents;",
    context,
  );
  const mod = new context.Agents();
  mod.init({}, { timer: { every() {} }, notify() {}, focus_handle: () => ({}), spawn() {} });
  // readView() sets the listed statuses before rows are drawn.
  mod.listed = new Map();
  return { mod, commands, context, paneList };
}

const find = (node, id) => (node?.id === id ? node : node?.nodes?.map((n) => find(n, id)).find(Boolean));
const text = (node) => (typeof node === "string" ? node : (node?.nodes ?? []).map(text).join(" "));
// The text of every bold element in a row. The fake answers any unset key with a
// function, so only `true` means font_bold() ran.
const boldText = (node) =>
  typeof node === "string" ? [] : [...(node?.bold === true ? [text(node)] : []), ...(node?.nodes ?? []).flatMap(boldText)];
const view = { all: [], childrenByParent: new Map(), shown: null, byPriority: false, nested: true, now: 0, label: () => "Work" };
const parent = { address: "t1", pane: "p-t1", status: "working", tab: "a", program: { name: "Claude Code" } };

test("Claude helpers hang under their agent, running and done, and a click opens the session", () => {
  const { mod, commands } = agentsView();
  mod.claude.visible.set("t1", [
    { id: "s/a1", description: "Explore auth", type: "Explore", model: "sonnet", state: "running" },
    { id: "s/a2", description: "Review diff", type: "general-purpose", model: null, state: "done" },
  ]);
  const cards = mod.agentWithSubs(parent, 0, view, new Proxy({}, { get: (_t, k) => String(k) }));
  // Each helper's row sits in its card: the card's trigger.
  const rows = cards.map((r) => (typeof r.trigger === "object" ? r.trigger : r));
  assert.deepEqual(plain(cards.map((r) => r.id)), ["ag-t1", "step-card-s/a1", "step-card-s/a2"]);
  assert.deepEqual(plain(rows.map((r) => r.id)), ["ag-t1", "cc-s/a1", "cc-s/a2"]);
  // The type is not in the row, only in its card, and the row has no tooltip beside it.
  assert.match(text(rows[1]), /svg:mods\/e9l-sidebar\/icons\/bot\.svg Explore auth svg:mods\/e9l-sidebar\/icons\/spinner\.svg/);
  assert.match(text(rows[2]), /Review diff svg:mods\/e9l-sidebar\/icons\/check\.svg/);
  assert.doesNotMatch(text(rows[2]), /general-purpose/);
  assert.equal(typeof rows[1].tooltip, "function", "no tooltip");
  // The fold button counts them too.
  assert.ok(find(rows[0], "fold-t1"));
  // A done helper's row goes to the agent too, and opens its session beside it.
  rows[2].handlers.click();
  assert.deepEqual(plain(commands.map((c) => c.name)), ["pane.focus", "pane.split"]);
  assert.deepEqual(plain(commands[0].args), { pane: "p-t1" });
  assert.equal(commands[1].args.props.title, "Review diff");
});

test("folding the agent hides its Claude helpers, and an agent without any draws one row", () => {
  const { mod } = agentsView();
  const t = new Proxy({}, { get: (_t, k) => String(k) });
  assert.deepEqual(plain(mod.agentWithSubs(parent, 0, view, t).map((r) => r.id)), ["ag-t1"]);
  mod.claude.visible.set("t1", [{ id: "s/a1", description: "X", type: null, model: null, state: "stopped" }]);
  mod.folded.add("t1");
  assert.deepEqual(plain(mod.agentWithSubs(parent, 0, view, t).map((r) => r.id)), ["ag-t1"]);
  mod.folded.delete("t1");
  const [, card] = mod.agentWithSubs(parent, 0, view, t);
  assert.match(text(card.trigger), /svg:mods\/e9l-sidebar\/icons\/x\.svg/);
});

test("the icons the helper rows draw ship with the mod", () => {
  for (const name of ["bot", "check", "x", "spinner"]) assert.ok(fs.existsSync(path.join(runtime, `icons/${name}.svg`)), name);
});

// ── Nested helpers ────────────────────────────────────────────────────────────

const helper = (id, parent, state = "running") => ({
  id, parent, description: id, type: null, model: null, state,
});
const theme = new Proxy({}, { get: (_t, k) => String(k) });
// A Worker's row sits in its hover card: the row itself is the card's trigger. The fake
// answers an unset key with a function, so only an object is a trigger.
const rowOf = (r) => (typeof r.trigger === "object" ? r.trigger : r);
const ids = (rows) => plain(rows.map((r) => rowOf(r).id));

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

test("the session name and every helper called a Worker are bold, the other steps are not", () => {
  const { mod } = agentsView();
  mod.claude.visible.set("t1", [
    { ...helper("w1", null), description: "Worker #2298" },
    { ...helper("p1", "w1", "done"), description: "Plan #2298" },
    { ...helper("w2", null, "done"), description: "Re-plan Worker for issue 12" },
    { ...helper("e1", null), description: "Explore workers.js" },
  ]);
  const rows = mod.agentWithSubs(parent, 0, view, theme);
  assert.deepEqual(ids(rows), ["ag-t1", "cc-w1", "cc-p1", "cc-w2", "cc-e1"]);
  assert.deepEqual(plain(rows.map(boldText)), [["Work"], ["Worker #2298"], [], ["Re-plan Worker for issue 12"], []]);
});

test("a Worker's text stays foreground when done, while another finished step is muted", () => {
  const { mod } = agentsView();
  mod.claude.visible.set("t1", [
    { ...helper("w2", null, "done"), description: "Worker #12" },
    { ...helper("p1", "w2", "done"), description: "Plan #12" },
  ]);
  const [, worker, plan] = mod.agentWithSubs(parent, 0, view, theme);
  // The color of the element that holds the row's description.
  const colorOf = (node, label) =>
    typeof node === "string" || !node
      ? null
      : node.nodes.includes(label)
        ? node.color
        : node.nodes.map((n) => colorOf(n, label)).find(Boolean);
  assert.equal(colorOf(worker, "Worker #12"), "foreground");
  assert.equal(colorOf(plan, "Plan #12"), "muted");
});

test("every step under a Worker draws tighter, at any depth; the Worker and other helpers do not", () => {
  const { mod } = agentsView();
  mod.claude.visible.set("t1", [
    { ...helper("w1", null), description: "Worker #7" },
    helper("p1", "w1"),
    helper("x1", "p1"),
    helper("e1", null),
    helper("e2", "e1"),
  ]);
  const rows = mod.agentWithSubs(parent, 0, view, theme);
  assert.deepEqual(ids(rows), ["ag-t1", "cc-w1", "cc-p1", "cc-x1", "cc-e1", "cc-e2"]);
  assert.deepEqual(plain(rows.slice(1).map((r) => rowOf(r).height)), [24, 20, 20, 24, 24]);
});

// ── A Worker's card ───────────────────────────────────────────────────────────

const stamp = (iso, extra = {}) => JSON.stringify({ type: "assistant", timestamp: iso, ...extra });

test("a transcript's span is its first and last timestamp; lines without one are skipped", () => {
  const { context } = agentsView();
  const text = [
    JSON.stringify({ type: "meta" }),
    stamp("2026-12-05T10:00:00Z"),
    stamp("2026-12-05T10:04:00Z"),
    stamp("2026-12-05T10:06:30Z"),
    "not json",
    "",
  ].join("\n");
  assert.deepEqual(plain(context.transcriptSpan(text)), {
    start: Date.parse("2026-12-05T10:00:00Z"),
    end: Date.parse("2026-12-05T10:06:30Z"),
  });
  assert.equal(context.transcriptSpan(""), null);
  assert.equal(context.transcriptSpan(null), null);
});

test("durations read in minutes and hours", () => {
  const { context } = agentsView();
  const min = 60000;
  assert.deepEqual(
    [0, 59000, 6 * min, 60 * min, 72 * min].map(context.workerDuration),
    ["<1 min", "<1 min", "6 min", "1 h", "1 h 12 min"],
  );
});

test("lanes group a Worker's steps by type in the order each first ran, minutes summed", () => {
  const { context } = agentsView();
  const min = 60000;
  const step = (id, type, state, from, to) => ({ id, type, state, span: { start: from * min, end: to * min } });
  const steps = [
    step("f1", "build-implementer", "done", 10, 20),
    step("p1", "build-planner", "done", 0, 6),
    step("t1", "build-test-writer", "done", 20, 25),
    step("f2", "build-implementer", "done", 25, 30),
    step("t2", "build-test-writer", "running", 30, 31),
    { id: "x", type: null, state: "stopped", span: null },
  ];
  const lanes = plain(context.workerLanes(steps, (s) => s.span, 40 * min));
  assert.deepEqual(lanes.map((l) => l.type), ["build-planner", "build-implementer", "build-test-writer", "other"]);
  // A running step reaches up to now: 5 + 10 minutes for the tests.
  assert.deepEqual(lanes.map((l) => l.total / min), [6, 15, 15, 0]);
  assert.deepEqual(lanes.map((l) => l.steps.length), [1, 2, 2, 1]);
  assert.deepEqual(lanes.map((l) => l.state), ["done", "done", "running", "stopped"]);
  assert.deepEqual(lanes.map((l) => l.color), ["ansi4", "ansi2", "ansi3", "ansi5"]);
});

test("a Worker row carries a card; resting on it reads only its steps' transcripts, once they ended", async () => {
  const { mod } = agentsView();
  const at = (m) => `2026-12-05T10:${String(m).padStart(2, "0")}:00Z`;
  const files = {
    "/w.jsonl": [
      stamp(at(0)),
      stamp(at(35), { message: { content: [{ type: "tool_use", id: "x", name: "Bash", input: { description: "Wait for PR checks" } }] } }),
      stamp(at(40)),
    ].join("\n"),
    "/p.jsonl": [stamp(at(1)), stamp(at(7))].join("\n"),
    "/i.jsonl": [stamp(at(8)), stamp(at(29))].join("\n"),
  };
  const reads = [];
  mod.workerCards.read = async (file) => (reads.push(file), files[file] ?? null);
  mod.claude.visible.set("t1", [
    { ...helper("w1", null), description: "Worker #7", transcript: "/w.jsonl" },
    { ...helper("p1", "w1", "done"), type: "build-planner", transcript: "/p.jsonl" },
    { ...helper("i1", "w1", "done"), type: "build-implementer", transcript: "/i.jsonl" },
    { ...helper("e1", null), description: "Explore", transcript: "/e.jsonl" },
  ]);
  const rows = mod.agentWithSubs(parent, 0, view, theme);
  assert.equal(rows[1].id, "worker-card-w1");
  assert.equal(typeof rows[1].trigger.tooltip, "function", "a Worker's row has no tooltip beside its card");
  assert.equal(rows[4].id, "step-card-e1", "a helper that is no Worker has the step card");
  assert.equal(typeof rows[4].trigger.tooltip, "function", "and no tooltip beside it");

  const pending = [];
  const cx = { spawn: (fn) => pending.push(fn(cx)), notify() {} };
  mod.workerCards.want([mod.claude.list("t1")[0], ...mod.claude.list("t1").slice(1, 3)], cx, 0);
  await Promise.all(pending.splice(0));
  assert.deepEqual(reads.sort(), ["/i.jsonl", "/p.jsonl", "/w.jsonl"]);

  const now = Date.parse(at(40));
  const card = mod.workerCards.card(mod.claude.list("t1")[0], mod.claude.list("t1").slice(1, 3), theme, now);
  const shown = text(card);
  assert.match(shown, /Worker #7/);
  assert.match(shown, /running for 40 min/);
  assert.doesNotMatch(shown, /\d+ steps?\b/, "no step count under the title");
  // The card ends at the timeline's clock times: no "Now" on a Worker's card.
  assert.match(shown, /TIMELINE[\s\S]*\d\d:\d\d\s+now\s*$/);
  assert.doesNotMatch(shown, /\bNow\b/);
  // Neither done nor running steps carry a mark; only a stopped type does.
  assert.match(shown, /STEPS\s+build-planner\s+6 min/);
  assert.match(shown, /build-implementer\s+21 min/);
  assert.doesNotMatch(shown, /[✓⟳×]/);
  assert.match(shown, /TIMELINE/);

  // Ended steps keep their times; only the running Worker is read again, and not too soon.
  reads.length = 0;
  mod.workerCards.want([mod.claude.list("t1")[0], ...mod.claude.list("t1").slice(1, 3)], cx, 1000);
  await Promise.all(pending.splice(0));
  assert.deepEqual(reads, []);
  mod.workerCards.want([mod.claude.list("t1")[0], ...mod.claude.list("t1").slice(1, 3)], cx, 60000);
  await Promise.all(pending.splice(0));
  assert.deepEqual(reads, ["/w.jsonl"]);
});

test("a helper's name shows exactly as Claude Code recorded it, and its row opens its session below the agent", () => {
  const { mod, commands, paneList } = agentsView();
  const h = { ...helper("#2190 Plan Writer [2]", null, "done"), transcript: "/a.jsonl", meta: "/a.meta.json" };
  mod.claude.visible.set("t1", [h]);
  // The pane an earlier click opened goes; the agent's own pane stays.
  paneList.push({ pane: "p-t1", terminal: "t1" }, { pane: "p-old", terminal: null, mod: "e9l-sidebar" });
  const [, card] = mod.agentWithSubs(parent, 0, view, theme);
  const row = rowOf(card);
  assert.match(text(row), /#2190 Plan Writer \[2\]/);
  row.handlers.click();
  assert.deepEqual(plain(commands), [
    { name: "pane.focus", args: { pane: "p-t1" } },
    { name: "pane.close", args: { pane: "p-old" } },
    {
      name: "pane.split",
      args: {
        direction: "down",
        pane: "p-t1",
        mod: "e9l-sidebar",
        props: {
          view: "transcript",
          title: "#2190 Plan Writer [2]",
          runs: [{ title: "#2190 Plan Writer [2]", transcript: "/a.jsonl", meta: "/a.meta.json" }],
        },
      },
    },
  ]);
  // A second click on the same helper only closes its pane.
  commands.length = 0;
  paneList.splice(0, paneList.length, { pane: "p-t1", terminal: "t1" }, { pane: "p-new", terminal: null, mod: "e9l-sidebar" });
  row.handlers.click();
  assert.deepEqual(plain(commands.map((c) => `${c.name} ${c.args.pane}`)), ["pane.focus p-t1", "pane.close p-new"]);
});

// ── A session's card ──────────────────────────────────────────────────────────

const statusCopy = {
  session_id: "s-1",
  model: { id: "claude-opus-5-5", display_name: "Opus 5.5" },
  effort: { level: "medium" },
  cost: { total_cost_usd: 11.374 },
  context_window: { total_input_tokens: 268900, context_window_size: 1000000, used_percentage: 27 },
  rate_limits: {
    five_hour: { used_percentage: 0, resets_at: 3 * 3600 },
    seven_day: { used_percentage: 24.4, resets_at: 4 * 86400 },
  },
};

test("tokens and resets read short", () => {
  const { context } = agentsView();
  assert.deepEqual([950, 268900, 1234567].map(context.sessionTokens), ["950", "268.9K", "1.2M"]);
  assert.equal(context.sessionTokens(undefined), null);
  assert.deepEqual([600, 3 * 3600, 4 * 86400].map((s) => context.sessionResets(s, 0)), ["resets 10m", "resets 3h", "resets 4d"]);
  assert.equal(context.sessionResets(undefined, 0), null);
});

test("without a compact point there is a Window ring and the limits as sent", () => {
  const { context } = agentsView();
  const rings = plain(context.sessionRings(statusCopy, 0)).map((r) => ({ ...r, percent: Math.round(r.percent) }));
  assert.deepEqual(rings, [
    { label: "Window", percent: 27, detail: "268.9K / 1M" },
    { label: "5h", percent: 0, detail: "resets 3h" },
    { label: "7d", percent: 24, detail: "resets 4d" },
  ]);
  // A limit Claude Code doesn't send has no ring.
  const bare = { context_window: { total_input_tokens: 50000, context_window_size: 200000 } };
  assert.deepEqual(plain(context.sessionRings(bare, 0).map((r) => [r.label, r.percent])), [["Window", 25]]);
});

test("Compact and Window are rings of their own, the compact point from the settings first", () => {
  const { context } = agentsView();
  const live = (version, used) => ({
    version,
    context_window: { total_input_tokens: 326307, context_window_size: 1000000, used_percentage: used },
    rate_limits: { seven_day: { used_percentage: 24, resets_at: 86400 } },
  });
  const show = (rings) => plain(rings).map((r) => `${r.label} ${Math.round(r.percent)}% ${r.detail}`);
  // From 2.1.336 on used_percentage is the way to compact: the point is worked back.
  assert.deepEqual(show(context.sessionRings(live("2.1.337", 82), 0)), [
    "Compact 82% 326.3K / 400K",
    "Window 33% 326.3K / 1M",
    "7d 24% resets 1d",
  ]);
  // Before, it was the share of the window and says nothing of compact: only the
  // configured autoCompactWindow tells.
  assert.deepEqual(show(context.sessionRings(live("2.1.334", 33), 0)).map((s) => s.split(" ")[0]), ["Window", "7d"]);
  assert.deepEqual(show(context.sessionRings(live("2.1.334", 33), 0, 400000)).slice(0, 1), ["Compact 82% 326.3K / 400K"]);
  // A compact point at the window's end is no point of its own.
  assert.equal(context.compactPoint(live("2.1.337", 33)), null);
});

test("the compact window comes from the model's settings, else the general one", async () => {
  const { mod, context } = agentsView();
  context.home = () => "/h";
  mod.sessionCards.read = async () =>
    JSON.stringify({ autoCompactWindow: 300000, modelSettings: { "claude-opus-5-5": { autoCompactWindow: 400000 }, x: {} } });
  await mod.sessionCards.readCompactWindows(0);
  assert.equal(mod.sessionCards.compactFor("claude-opus-5-5"), 400000);
  assert.equal(mod.sessionCards.compactFor("claude-sonnet-5-5"), 300000);
  // Read at most once a minute.
  mod.sessionCards.read = async () => JSON.stringify({});
  await mod.sessionCards.readCompactWindows(30000);
  assert.equal(mod.sessionCards.compactFor("claude-opus-5-5"), 400000);
  await mod.sessionCards.readCompactWindows(61000);
  assert.equal(mod.sessionCards.compactFor("claude-opus-5-5"), null);
});

test("a Claude session's row carries its card; resting on it reads that session's status copy", async () => {
  const { mod, context } = agentsView();
  context.home = () => "/h";
  const reads = [];
  mod.sessionCards.read = async (file) => (reads.push(file), JSON.stringify(file.endsWith("settings.json") ? {} : statusCopy));
  assert.equal(mod.agentWithSubs(parent, 0, view, theme)[0].id, "ag-t1", "no card while the session is unknown");
  mod.claude.sessions.set("t1", "s-1");
  const [row] = mod.agentWithSubs(parent, 0, view, theme);
  assert.equal(row.id, "session-card-s-1");
  assert.equal(rowOf(row).id, "ag-t1");

  const pending = [];
  const cx = { spawn: (fn) => pending.push(fn(cx)), notify() {} };
  mod.sessionCards.want("s-1", cx, 0);
  await Promise.all(pending.splice(0));
  assert.deepEqual(reads, ["/h/.claude/statusline/s-1.json", "/h/.claude/settings.json"]);
  // Fresh for a few seconds: no read again.
  mod.sessionCards.want("s-1", cx, 1000);
  assert.equal(pending.length, 0);

  const shown = text(mod.sessionCards.card("s-1", "e9l-herdr-sidebar", theme, 0));
  assert.match(shown, /e9l-herdr-sidebar\s+\$11\.37/);
  assert.match(shown, /Opus 5\.5 · medium/);
  assert.match(shown, /ring-025\.svg\s+27%\s+Window\s+268\.9K \/ 1M/);
  assert.match(shown, /ring-100\.svg\s+0%\s+5h\s+resets 3h/, "an empty ring draws only its track");
  assert.match(shown, /ring-025\.svg\s+24%\s+7d\s+resets 4d/);
  assert.match(text(mod.sessionCards.card("s-2", "x", theme, 0)), /No status yet/);
});

test("every ring step the card can ask for ships with the mod", () => {
  for (let p = 0; p <= 100; p += 5) {
    const name = `ring-${String(p).padStart(3, "0")}.svg`;
    assert.ok(fs.existsSync(path.join(runtime, "icons", name)), name);
  }
});

// ── A step's card ─────────────────────────────────────────────────────────────

test("calls are counted per slice of the run; outside it they go to the nearest slice", () => {
  const { context } = agentsView();
  assert.deepEqual(plain(context.callBuckets([0, 1, 5, 9, 10, 99, -5, NaN], 0, 10, 5)), [3, 0, 1, 0, 3]);
  assert.deepEqual(plain(context.callBuckets([], 0, 10, 3)), [0, 0, 0]);
});

test("a step's card: kind, run, and its calls over time", async () => {
  const { mod } = agentsView();
  const at = (m) => `2026-12-05T11:${String(m).padStart(2, "0")}:00Z`;
  const call = (m, id, description) =>
    stamp(at(m), { message: { content: [{ type: "tool_use", id, name: "Bash", input: { command: "npm test", description } }] } });
  const file = [stamp(at(20)), call(21, "a", "Build"), call(22, "b", "Run tests"), stamp(at(30))].join("\n");
  const reads = [];
  mod.stepCards.read = async (f) => (reads.push(f), file);
  const step = { ...helper("c1", "w1", "running"), description: "#2300 Code Writer #1", type: "build-code-writer", model: "sonnet", transcript: "/c.jsonl" };

  const pending = [];
  const cx = { spawn: (fn) => pending.push(fn(cx)), notify() {} };
  mod.stepCards.want(step, cx, 0);
  await Promise.all(pending.splice(0));
  const now = Date.parse(at(34));
  const shown = text(mod.stepCards.card(step, theme, now));
  assert.match(shown, /#2300 Code Writer #1\s+build-code-writer · sonnet\s+running for 14 min · 2 calls/);
  // It ends at the clock times beneath the chart: no "Now" line.
  assert.match(shown, /\d\d:20\s+now\s*$/);
  assert.doesNotMatch(shown, /\bNow\b|Run tests/);
  // The command was only counted: it shows nowhere.
  assert.doesNotMatch(shown, /npm test/);

  // A running step is read again only after a few seconds; an ended one never.
  mod.stepCards.want(step, cx, 1000);
  assert.equal(pending.length, 0);
  const done = { ...step, state: "done" };
  mod.stepCards.want(done, cx, 10000);
  await Promise.all(pending.splice(0));
  assert.match(text(mod.stepCards.card(done, theme, now)), /done after 10 min · 2 calls\s+.*\d\d:20\s+\d\d:30\s*$/s);
  mod.stepCards.want(done, cx, 99999);
  assert.equal(pending.length, 0);
  assert.equal(reads.length, 2);
});

test("a terminal's new session id draws the view again, though its helpers stay the same", async () => {
  const { live, tracker } = machine();
  // No helpers at all: only the session id is news.
  assert.equal(await tracker.poll(0), true, "the first session id is news");
  assert.equal(tracker.sessions.get("t1"), SESSION);
  assert.equal(await tracker.poll(1000), false, "nothing new");
  // /clear: the same process, a new session.
  live.files[`${HOME}/.claude/sessions/42.json`] = JSON.stringify({ sessionId: "s-2", cwd: CWD });
  assert.equal(await tracker.poll(2000), true);
  assert.equal(tracker.sessions.get("t1"), "s-2");
});
