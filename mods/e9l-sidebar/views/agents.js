// Based on Better Sidebar by Tawsif Aqib (Apache-2.0); modified for e9l Sidebar: renamed to e9l-sidebar. See NOTICE.
// Adapted from Herdr's shipped agents mod, with grouping by main space and by
// name prefix. Agents in grouped or priority views; parents take their most urgent sub-agent's place.

import { div, image, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import {
  agents,
  terminals,
  panes,
  focused,
  spaces,
  run,
  theme,
  shared,
  setShared,
  setAgentOrder,
  window,
  layout,
  checking,
} from "herdr";
import { findNode } from "./find-node.js";
import { ClaudeSubagents, claudeRepeats } from "../claude/subagents.js";
import { WorkerCards } from "../claude/worker-card.js";
import { SessionCards } from "../claude/session-card.js";
import { StepCards } from "../claude/step-card.js";
import { loadSettings } from "../settings.js";
import { DEFAULT_SETTINGS } from "../defaults.js";
import { TEXT, Icon, IconButton, GroupHeader, Menu, MenuLabel, MenuOption } from "./ui.js";

// The mod a helper's transcript pane runs: this one, with `view: "transcript"`.
const TRANSCRIPT_MOD = "e9l-sidebar";

// The sidebar's rail goes by its width, not a flag: dragging its edge narrows it too.
const narrow = () => (findNode(layout(), "sidebar")?.size?.px ?? Infinity) < 160;

// To the rail (on macOS wide enough for the traffic lights), or back to the width it had.
function toggleSidebar() {
  const width = findNode(layout(), "sidebar")?.size?.px;
  if (!narrow()) setShared("sidebar.width", width);
  // Mods edited before the rail went by width still read the flag.
  setShared("sidebar.collapsed", !narrow());
  run("layout.resize", {
    id: "sidebar",
    px: narrow() ? (shared("sidebar.width") ?? 268) : window()?.platform === "macos" ? 76 : 44,
  });
}

// Drops what an agent puts before its title: a status glyph or spinner and the
// separator after it ("✦  Working", "⠋ - Thinking"), and Codex's blinking
// "[ ! ] " / "[ . ] " mark. Stops at an opening bracket or quote, so a title
// that starts with one ("[web] login") keeps it.
const clean = (s) =>
  (s ?? "")
    .replace(/^[^\p{L}\p{N}\p{Ps}\p{Pi}]+/u, "")
    .replace(/^\[ [!.] \] /, "")
    .trim();

function lead(tab, all) {
  const mine = all.filter((p) => p.tab === tab.id && p.terminal);
  return mine.find((p) => p.program?.agent) ?? mine.find((p) => p.focused) ?? mine[0];
}

function title(tab, l) {
  const prog = l?.program?.name;
  const live = clean(l?.title);
  // clean() would strip a path's leading ~ or /: test the title with only its status glyph gone.
  const path = /^[~/]|^[A-Za-z]:\\/.test((l?.title ?? "").replace(/^[^\p{L}\p{N}~/]+/u, ""));
  const telling =
    live &&
    live !== (l?.terminal ?? l?.address) &&
    live !== prog &&
    !path &&
    !live.includes("@") &&
    live.toLowerCase() !== l?.program?.key;
  // A tab nobody named takes the agent's own title, as Herdr's tab bar does. Its name is
  // then only its position ("2"): the tab bar shows the program instead, and so do we.
  const base = tab.named ? tab.name : (prog ?? "Terminal");
  return (tab.name === prog || !tab.named) && telling ? live : base;
}
const RANK = { blocked: 4, done: 3, working: 2, idle: 1 };
// A sub-agent without a pane isn't in agents(): its raw word, error counting as
// blocked. It's never done: it reports to its parent, and the parent's done is the news.
const kidStatus = (k, listed) => {
  const s = listed.get(k.address) ?? k.status;
  return s === "error" ? "blocked" : s === "done" ? "idle" : s;
};
// A Claude helper its description calls a Worker ("Worker #2298", "Re-plan Worker for
// issue 12") leads a branch of steps: bold, like the session name above it, so the
// levels of a tree read apart at a glance.
const WORKER = /\bworker\b/i;
const SORTS = [
  { id: "priority", label: "Priority", icon: "clock" },
  { id: "grouped", label: "Grouped by space", icon: "layers" },
  { id: "parent", label: "Grouped by main space", icon: "git-branch" },
  { id: "prefix", label: "Grouped by prefix", icon: "tag" },
];
const sortOf = () => {
  const id = shared("agents.sort");
  return SORTS.find((s) => s.id === id) ?? SORTS[0];
};
const SECTION = { 4: "Needs you", 3: "Done", 2: "Working", 1: "Idle" };
const SECTION_STATUS = { 4: "blocked", 3: "done", 2: "working" };

// PR-12, INS-4 and PLAT-work, also after a folder such as feature/INS-4: capitals
// need nothing more, while lower case needs a number so herdr-mods is no prefix.
const PREFIX = /(?:^|\/)(?:([A-Z][A-Z0-9]*)-\S|([A-Za-z][A-Za-z0-9]*)-\d)/;
export function namePrefix(...names) {
  for (const name of names) {
    const match = PREFIX.exec(name ?? "");
    if (match) return (match[1] ?? match[2]).toUpperCase();
  }
  return null;
}

// How `sort` gathers agents: a group's key and heading. Null keeps priority's sections.
function grouping(sort, tabName) {
  if (sort === "grouped") return (a) => ({ id: `sp-${a.space}`, label: a.space_name || "" });
  if (sort === "parent") {
    const parents = shared("e9l-sidebar.space-parents") ?? {};
    return (a) => {
      const parent = parents[a.space];
      return parent
        ? { id: `repo-${parent.key}`, label: parent.label }
        : { id: `sp-${a.space}`, label: a.space_name || "" };
    };
  }
  if (sort === "prefix")
    return (a) => {
      const prefix = namePrefix(a.space_name, tabName(a));
      return prefix
        ? { id: `prefix-${prefix}`, label: `${prefix}-` }
        : { id: "prefix-none", label: "No prefix" };
    };
  return null;
}

function duration(ms) {
  const m = Math.floor(ms / 60000);
  if (m < 1) return "<1m";
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}h` : `${Math.floor(h / 24)}d`;
}

// Height of an agent or tab row under its space: tighter than the Agents list's 30, so a
// space's rows read as one block.
const NESTED_ROW_HEIGHT = 24;
// A sub-agent row, and tighter the steps under a Worker, so a Worker's branch reads as one block.
const SUB_ROW_HEIGHT = 24;
const WORKER_STEP_HEIGHT = 20;

// The agent's icon from the app's program table: a one-color glyph or a picture.
function icon(p, size, color) {
  if (!p?.icon) return null;
  return p.tint
    ? svg(p.icon).size(size).flex_none().text_color(color)
    : image(p.icon).w(size).h(size).flex_none();
}

// What a row calls an agent: its tab's title, or failing that its own.
function agentLabel(paneByTab = new Map(), tabCounts = new Map(), tabById = null) {
  const map = tabById ?? new Map(spaces().flatMap((s) => s.tabs).map((tab) => [tab.id, tab]));
  return (a) => {
    const tab = map.get(a.tab);
    if (!tab) return a.title || a.program?.name || "";
    const pane = paneByTab.get(tab.id);
    const many = tabCounts.get(tab.id) > 1;
    // The agent knows its own program and title when its tab's lead pane isn't known.
    return title(many ? { ...tab, named: false } : tab, many ? a : (pane ?? a));
  };
}

// Same group next to each other, so the list reads, and next-agent keys move, in order.
function gatherGroups(list, groupOf, sortId) {
  const gathered = new Map();
  for (const a of list) {
    const { id } = groupOf(a);
    gathered.set(id, [...(gathered.get(id) ?? []), a]);
  }
  const ids = [...gathered.keys()];
  if (sortId === "prefix")
    ids.sort((x, y) => (x === "prefix-none") - (y === "prefix-none") || x.localeCompare(y));
  return ids.flatMap((id) => gathered.get(id));
}

export class Agents {
  init(_props, cx) {
    this.sortOpen = false;
    this.sortFocus = cx.focus_handle();
    this.folded = new Set();
    // Each agent's last state and when it changed (ms), kept across restarts.
    try {
      this.changed = JSON.parse(localStorage.getItem("changed") ?? "{}");
    } catch {
      this.changed = {};
    }
    if (!this.changed || typeof this.changed !== "object" || Array.isArray(this.changed)) this.changed = {};
    this.nameBy = DEFAULT_SETTINGS.agent_name;
    cx.timer.every(30000, (cx) => cx.notify());
    // Claude Code's own helpers live in files, not terminals: read them every few seconds.
    this.claude = new ClaudeSubagents();
    this.workerCards = new WorkerCards();
    this.sessionCards = new SessionCards();
    this.stepCards = new StepCards();
    if (!checking()) {
      const pollClaude = (cx) =>
        cx.spawn(async (cx) => {
          if (await this.claude.poll()) cx.notify();
        });
      pollClaude(cx);
      // Often enough that a helper's start shows while it runs, rare enough to stay cheap.
      cx.timer.every(3000, pollClaude);
    }
    // The spaces view reports problems with the settings; this one only needs the name.
    cx.spawn(async (cx) => {
      const { settings } = await loadSettings("e9l-sidebar", DEFAULT_SETTINGS);
      this.nameBy = settings.agent_name;
      cx.notify();
    });
  }

  // Stamps agents whose state changed. Done and idle count as one: looking at a
  // finished agent turns done into idle, and looking isn't the agent doing anything.
  track(list, now) {
    let dirty = false;
    for (const a of list) {
      const s = a.status === "done" ? "idle" : a.status;
      if (this.changed[a.address]?.s === s) continue;
      this.changed[a.address] = { s, at: now };
      dirty = true;
    }
    if (!dirty) return;
    // Gone and old: the list alone is empty right after a start.
    const listed = new Set(list.map((a) => a.address));
    for (const [k, c] of Object.entries(this.changed))
      if (!listed.has(k) && now - c.at > 30 * 86400000) delete this.changed[k];
    localStorage.setItem("changed", JSON.stringify(this.changed));
  }

  since(a) {
    return this.changed[a.address]?.at ?? 0;
  }

  rank(a) {
    return RANK[a.status] ?? 0;
  }

  // Sort menu for the lists view's tab bar.
  sortMenu() {
    return this.renderSortMenu(sortOf());
  }

  sortOptions(on = sortOf().id) {
    return SORTS.map((s) =>
      MenuOption({
        id: `sort-${s.id}`,
        icon: s.icon,
        label: s.label,
        selected: s.id === on,
        onClick: (cx) => {
          setShared("agents.sort", s.id);
          this.sortOpen = false;
          cx.notify();
        },
      }),
    );
  }

  renderSortMenu(sort) {
    return Menu({
      id: "ag-sort-menu",
      open: this.sortOpen,
      focus: this.sortFocus,
      onOpenChange: (open, cx) => {
        this.sortOpen = open;
        cx.notify();
      },
      trigger: IconButton({
        id: "ag-sort",
        icon: sort.icon,
        label: `Sort agents: ${sort.label}`,
        iconSize: 14,
        muted: true,
      }),
      children: [MenuLabel("Sort agents"), ...this.sortOptions(sort.id)],
    });
  }

  peek(addr) {
    run("terminal.peek", { terminal: addr });
  }

  // Live sub-agents grouped by parent address so tree() builds in one pass.
  liveChildrenMap(all) {
    const map = new Map();
    for (const k of all) {
      if (k.state !== "live" || !k.parent) continue;
      let list = map.get(k.parent);
      if (!list) map.set(k.parent, (list = []));
      list.push(k);
    }
    return map;
  }

  // Live sub-agents of `addr`, depth first, each with the tree lines in front of it.
  tree(all, addr, lead = [], childrenByParent = null) {
    const kids = childrenByParent
      ? (childrenByParent.get(addr) ?? [])
      : all.filter((k) => k.parent === addr && k.state === "live");
    return kids.flatMap((k, i) => {
      const last = i === kids.length - 1;
      return [
        { t: k, lines: [...lead, last ? "└" : "├"] },
        ...this.tree(all, k.address, [...lead, last ? "" : "│"], childrenByParent),
      ];
    });
  }

  // The tree's lines in front of a sub-agent row: a rail, or a rail with its branch.
  // `rowHeight` puts the branch's turn at the row's middle.
  treeLines(lines, t, rowHeight = SUB_ROW_HEIGHT) {
    return lines.map((l) =>
      div()
        .self_start()
        .mt(-4)
        .w(7)
        .h(rowHeight / 2 + 4)
        .mr(3)
        .flex_none()
        .when(Boolean(l), (el) => el.border_l(1.5).border_color(t.input))
        .when(l === "└" || l === "├", (el) => el.border_b(1.5).rounded_bl(6)),
    );
  }

  subRow(t, s, shown, compact, below = []) {
    const k = s.t;
    const st = kidStatus(k, this.listed);
    const pic = icon(k.program, 14, t.foreground);
    const on = k.address === shown;
    return h_flex()
      .id(`sub-${k.address}`)
      .pl(15)
      .pr(8)
      .rounded(8)
      .h(24)
      .flex_none()
      .gap(0)
      .items_center()
      .text_size(TEXT.subRow)
      .when(on, (el) => el.bg(t.raised))
      .hover((s) => s.bg(t.hover))
      .on_click(() =>
        this.listed.has(k.address)
          ? run("pane.focus", { terminal: k.address })
          : this.peek(k.address),
      )
      .children(this.treeLines(s.lines, t))
      .when(Boolean(pic), (el) => el.child(div().mr(8).child(pic)))
      .child(
        div()
          .flex_1()
          .truncate()
          .text_color(on ? t.foreground : t.muted)
          .child(k.name || k.template || k.program?.name || k.address),
      )
      .when(below.length > 0, (el) => el.child(this.foldButton(k.address, below, t)))
      .child(this.status(t, { status: st }, compact));
  }

  // compact: a ! for blocked where a header already says "Needs you".
  status(t, a, compact = false) {
    const color = t[a.status] ?? t.dim;
    if (a.status === "working")
      return Icon("spinner").size(16).mx(1).flex_none().text_color(t.working).spin(900);
    if (a.status === "blocked" && compact)
      return div()
        .size(14)
        .flex_none()
        .rounded(4)
        .bg(t.blocked + "26")
        .text_size(TEXT.avatar)
        .font_bold()
        .text_color(t.blocked)
        .flex()
        .items_center()
        .justify_center()
        .child("!");
    if (a.status === "blocked")
      return div()
        .flex_none()
        .px(6)
        .h(18)
        .rounded(5)
        .bg(t.blocked + "26")
        .text_size(TEXT.avatar)
        .font_semibold()
        .text_color(t.blocked)
        .flex()
        .items_center()
        .child("Needs you");
    // Idle: a ring; done: a dot. Larger than Better Sidebar draws them (7px there, a 12px spinner).
    if (a.status === "idle")
      return div()
        .size(9)
        .mx(4)
        .flex_none()
        .rounded_full()
        .border(2)
        .border_color(t.idle ?? t.dim);
    return div()
      .size(9)
      .mx(4)
      .flex_none()
      .rounded_full()
      .bg(a.status === "done" ? color : t.dim + "00");
  }

  // opts, from the lists view: `view` already read, `heading: false` under its tabs.
  render(opts = {}) {
    const t = theme();
    const view = opts.view ?? this.readView();
    setAgentOrder(view.list.map((a) => a.address));
    const rows = view.collapsed
      ? view.list.flatMap((a, i) => this.agentWithSubs(a, i, view, t))
      : view.groups.flatMap((group, index) => this.groupRows(group, index, view, t));

    return v_flex()
      .size_full()
      .min_h(0)
      .bg(t.chrome)
      // Under the lists view's tabs, the tab bar's space divides it instead.
      .when(opts.heading !== false, (el) => el.border_t(1).border_color(t.border))
      .text_size(TEXT.body)
      .when(!view.collapsed && opts.heading !== false, (el) => el.child(this.heading(view.sort, t)))
      .when(view.list.length === 0 && !view.collapsed, (el) => el.child(this.emptyMessage(t)))
      .child(
        v_flex()
          .id("ag-list")
          .flex_1()
          .min_h(0)
          .px(view.collapsed ? 0 : 8)
          .overflow_y_scrollbar()
          .mode("always")
          .children(rows),
      )
      .when(view.collapsed, (el) => el.child(this.expandRow(t)));
  }

  // ── What to show ──────────────────────────────────────────────────────────

  // Everything one render needs: the agents in order, in their groups.
  readView() {
    const sort = sortOf();
    const all = terminals();
    const now = Date.now();
    const unordered = agents();
    this.listed = new Map(unordered.map((a) => [a.address, a.status]));
    this.track(unordered, now);
    // A kept sub-agent (one with a pane) is in agents() too: where a tree shows
    // it, it gets no row of its own.
    const childrenByParent = this.liveChildrenMap(all);
    const nested = new Set(
      unordered.flatMap((a) => this.tree(all, a.address, [], childrenByParent).map((s) => s.t.address)),
    );
    const shown = unordered.filter((a) => !nested.has(a.address));

    const byPriority = sort.id === "priority";
    const urgency = this.urgencies(shown, all, childrenByParent);
    const ordered = byPriority ? this.byUrgency(shown, urgency) : shown;

    const sp = spaces();
    const tabById = new Map();
    for (const s of sp) {
      for (const tab of s.tabs ?? []) tabById.set(tab.id, tab);
    }
    const allPanes = panes();
    const panesByTab = new Map();
    for (const p of allPanes) {
      let list = panesByTab.get(p.tab);
      if (!list) panesByTab.set(p.tab, (list = []));
      list.push(p);
    }
    const paneByTab = new Map();
    for (const [id, tab] of tabById) {
      const p = lead(tab, panesByTab.get(id) ?? []);
      if (p) paneByTab.set(id, p);
    }
    const tabCounts = new Map();
    for (const a of shown) tabCounts.set(a.tab, (tabCounts.get(a.tab) ?? 0) + 1);
    const label = agentLabel(paneByTab, tabCounts, tabById);
    const groupOf = grouping(sort.id, label);
    const list = groupOf ? gatherGroups(ordered, groupOf, sort.id) : ordered;
    const focus = focused();
    return {
      sort,
      count: shown.length,
      all,
      sp,
      allPanes,
      panesByTab,
      childrenByParent,
      model: shown,
      now,
      byPriority,
      collapsed: narrow(),
      shown: focus?.agent,
      shownTab: focus?.tab,
      list,
      label,
      groups: this.makeGroups(list, groupOf, byPriority, urgency),
    };
  }

  // An agent's urgency is its own or its most urgent sub-agent's.
  urgencies(list, all, childrenByParent = null) {
    const kids = (a) =>
      this.tree(all, a.address, [], childrenByParent).map((s) => RANK[kidStatus(s.t, this.listed)] ?? 0);
    return new Map(list.map((a) => [a.address, Math.max(this.rank(a), ...kids(a))]));
  }

  byUrgency(list, urgency) {
    const rankOf = (a) => urgency.get(a.address);
    return [...list].sort(
      (x, y) => rankOf(y) - rankOf(x) || this.since(y) - this.since(x) || y.seq - x.seq,
    );
  }

  // Groups in list order: spaces (grouped) or priority sections. Agents of a
  // space are next to each other in agents(), so neighbours make a group.
  makeGroups(list, groupOf, byPriority, urgency) {
    const groups = [];
    for (const a of list) {
      const rank = urgency.get(a.address) || RANK.idle;
      const group = groupOf ? groupOf(a) : { id: `sec-${rank}`, label: SECTION[rank] };
      if (groups.at(-1)?.id === group.id) groups.at(-1).members.push(a);
      else
        groups.push({ ...group, status: byPriority ? SECTION_STATUS[rank] : null, members: [a] });
    }
    return groups;
  }

  toggleFold(id, cx) {
    if (!this.folded.delete(id)) this.folded.add(id);
    cx.notify();
  }

  // ── Drawing ───────────────────────────────────────────────────────────────

  heading(sort, t) {
    return h_flex()
      .px(16)
      .h(41)
      .pt(14)
      .pb(5)
      .flex_none()
      .items_center()
      .justify_between()
      .child(div().text_size(TEXT.label).font_medium().text_color(t.dim).child("Agents"))
      .child(this.renderSortMenu(sort));
  }

  emptyMessage(t) {
    return div()
      .px(12)
      .text_size(TEXT.small)
      .text_color(t.dim)
      .child(
        "No agent status yet. Agents show up here when they report their status. Older versions and agents inside tmux may not.",
      );
  }

  // Under the compact rail, the way back to the full sidebar.
  expandRow(t) {
    return h_flex()
      .h(28)
      .items_center()
      .justify_center()
      .child(
        div()
          .id("collapse")
          .text_size(TEXT.body)
          .text_color(t.dim)
          .hover((s) => s.text_color(t.foreground))
          .on_click(toggleSidebar)
          .child("»"),
      );
  }

  groupRows(group, index, view, t) {
    const members = this.folded.has(group.id)
      ? []
      : group.members.flatMap((a, i) => this.agentWithSubs(a, i, view, t));
    return [this.groupHeader(group, index, view, t), ...members];
  }

  // Folded, a group's header also says its most urgent state.
  groupHeader(group, index, view, t) {
    const folded = this.folded.has(group.id);
    const top = group.members.reduce(
      (most, a) => ((RANK[a.status] ?? 0) > (RANK[most] ?? 0) ? a.status : most),
      null,
    );
    const showTop = folded && !view.byPriority && top && top !== "idle";
    return GroupHeader({
      id: group.id,
      label: group.label,
      count: group.members.length,
      labelColor: t[group.status],
      folded,
      divided: index > 0,
      action: showTop ? this.status(t, { status: top }, true) : null,
      onClick: (cx) => this.toggleFold(group.id, cx),
    });
  }

  agentWithSubs(a, i, view, t) {
    if (view.collapsed) return [this.railRow(a, i, t)];
    const kids = this.tree(view.all, a.address, [], view.childrenByParent);
    // Claude's own helpers first, then the terminals it started, on one tree.
    const subs = [...this.claudeSubs(a, kids.length > 0), ...kids];
    const row = this.agentRow(a, subs, view, t);
    if (this.folded.has(a.address)) return [row];
    return [
      row,
      ...this.unfolded(subs).map(({ s, below }) =>
        s.claude ? this.claudeRow(t, s, a, below) : this.subRow(t, s, view.shown, view.byPriority, below),
      ),
    ];
  }

  // The tree entries still to draw, each with the entries below it: a folded entry
  // hides everything deeper until the next entry on its own level or higher.
  unfolded(subs) {
    const out = [];
    for (let i = 0; i < subs.length; i++) {
      const depth = subs[i].lines.length;
      let end = i + 1;
      while (end < subs.length && subs[end].lines.length > depth) end++;
      out.push({ s: subs[i], below: subs.slice(i + 1, end) });
      if (this.folded.has(subs[i].t.address)) i = end - 1;
    }
    return out;
  }

  // A Claude agent's helpers as a tree, each under the helper that started it;
  // `more` when terminal sub-agents follow them. A helper whose starter isn't
  // shown hangs on the agent itself. `t` carries the address the fold keys by and
  // the word the fold button colors by: running counts as working.
  claudeSubs(a, more) {
    // Repeated runs of one helper draw as one row; the Worker card still reads every run.
    const list = claudeRepeats(this.claude?.list(a.address) ?? []);
    const ids = new Set(list.map((c) => c.id));
    const kids = new Map();
    for (const c of list) {
      const under = ids.has(c.parent) ? c.parent : null;
      kids.set(under, [...(kids.get(under) ?? []), c]);
    }
    // `inWorker`: some helper above this level is a Worker; its steps draw tighter.
    const walk = (under, lead, tail, inWorker) => {
      const mine = kids.get(under) ?? [];
      return mine.flatMap((c, i) => {
        const last = i === mine.length - 1 && !tail;
        return [
          {
            claude: c,
            t: { address: `cc-${c.id}`, status: c.state === "running" ? "working" : "idle" },
            lines: [...lead, last ? "└" : "├"],
            tight: inWorker,
          },
          ...walk(c.id, [...lead, last ? "" : "│"], false, inWorker || WORKER.test(c.description)),
        ];
      });
    };
    return walk(null, [], more, false);
  }

  // A helper has no terminal of its own: a click goes to the Claude terminal that started
  // it and shows the helper's session in a pane below it, running or ended. One such pane
  // at a time: the one a click opened before closes, and a second click on the same helper
  // only closes it. A repeated helper shows every run.
  openTranscript(c, a) {
    run("pane.focus", { pane: a.pane });
    // The sidebar is a layout block, never a pane: a pane of this mod is a transcript.
    const open = panes().filter((p) => p.mod === TRANSCRIPT_MOD);
    for (const p of open) run("pane.close", { pane: p.pane });
    if (open.length && this.transcriptOf === c.id) {
      this.transcriptOf = null;
      return;
    }
    this.transcriptOf = c.id;
    run("pane.split", {
      direction: "down",
      pane: a.pane,
      mod: TRANSCRIPT_MOD,
      props: {
        view: "transcript",
        title: c.description,
        runs: (c.runs ?? [c]).map((r) => ({ title: r.description, transcript: r.transcript, meta: r.meta })),
      },
    });
  }

  // A Claude helper: what it was asked, quietly its type, and running, done or stopped.
  claudeRow(t, s, a, below = []) {
    const c = s.claude;
    const state =
      c.state === "running"
        ? this.status(t, { status: "working" })
        : Icon(c.state === "done" ? "check" : "x", 12).mx(1).text_color(c.state === "done" ? t.done : t.dim);
    const height = s.tight ? WORKER_STEP_HEIGHT : SUB_ROW_HEIGHT;
    const worker = WORKER.test(c.description);
    const row = h_flex()
      .id(`cc-${c.id}`)
      .pl(15)
      .pr(8)
      .rounded(8)
      .h(height)
      .flex_none()
      .gap(0)
      .items_center()
      .text_size(TEXT.subRow)
      .cursor_pointer()
      .hover((st) => st.bg(t.hover))
      // No tooltip: every helper has a card (below), and one popup at a time is enough.
      .on_click(() => this.openTranscript(c, a))
      .children(this.treeLines(s.lines, t, height))
      .child(div().mr(8).child(Icon("bot", 14).text_color(t.dim)))
      .child(
        h_flex()
          .flex_1()
          .min_w(0)
          .gap(5)
          .items_center()
          .child(
            div()
              .min_w(0)
              .truncate()
              // A Worker stays bright whatever its state: the icon at the right says it.
              .text_color(c.state === "running" || WORKER.test(c.description) ? t.foreground : t.muted)
              .when(WORKER.test(c.description), (el) => el.font_bold())
              .child(c.description),
          ),
        // The type (general-purpose, build-code-writer, …) is in the tooltip only.
      )
      .when(below.length > 0, (el) => el.child(this.foldButton(s.t.address, below, t)))
      .child(state);
    // Any other helper shows what it is, how long it ran and its calls over that time.
    if (!worker)
      return this.stepCards.wrap(
        row.on_hover((on, cx) => on && this.stepCards.want(c, cx)),
        c,
        t,
      );
    // A Worker shows its steps and their timeline when the pointer rests on it.
    const steps = (this.claude?.list(a.address) ?? []).filter((x) => x.parent === c.id);
    return this.workerCards.wrap(
      row.on_hover((on, cx) => on && this.workerCards.want([c, ...steps], cx)),
      c,
      steps,
      t,
    );
  }

  railRow(a, i, t) {
    return h_flex()
      .id(`ag-${a.address}`)
      .h(26)
      .px(8)
      .flex_none()
      .items_center()
      .gap(4)
      .hover((s) => s.bg(t.hover))
      .on_click(() => run("pane.focus", { pane: a.pane }))
      .child(
        div()
          .flex_1()
          .min_w(0)
          .whitespace_nowrap()
          .text_right()
          .text_color(t.muted)
          .child(String(i + 1)),
      )
      .child(
        h_flex()
          .w(14)
          .flex_none()
          .items_center()
          .justify_center()
          .child(this.status(t, a, true)),
      );
  }

  agentRow(a, subs, view, t) {
    const pic = icon(a.program, 16, t.foreground);
    const hovered = this.hovered === a.address;
    const when = this.since(a);
    // An agent on another machine (`vps/t7`) says which.
    const machine = a.address.includes("/") ? a.address.split("/")[0] : null;
    // A local Claude Code session: its card shows model, cost, context and limits.
    const session = this.claude?.sessions?.get(a.address);
    const row = h_flex()
      .id(`ag-${a.address}`)
      .px(8)
      .h(view.nested ? NESTED_ROW_HEIGHT : 30)
      .flex_none()
      .rounded(8)
      .items_center()
      .gap(9)
      .when(a.focused, (el) => el.bg(t.selected))
      .cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .on_hover((on, cx) => {
        if (on) this.hovered = a.address;
        else if (hovered) this.hovered = null;
        if (on && session) this.sessionCards.want(session, cx);
        cx.notify();
      })
      .on_click(() => run("pane.focus", { pane: a.pane }))
      .when(Boolean(pic), (el) => el.child(this.agentIcon(a, pic, subs)))
      .child(this.agentName(a, view, t, pic))
      .when(Boolean(machine), (el) =>
        el.child(div().text_size(TEXT.badge).text_color(t.dim).child(machine)),
      )
      .when(subs.length > 0, (el) => el.child(this.foldButton(a.address, subs, t)))
      // How long ago, in the Agents list only; under its space the row stays short.
      .when(!hovered && !view.nested && Boolean(when), (el) =>
        el.child(
          div()
            .flex_none()
            .text_size(TEXT.caption)
            .text_color(t.dim)
            .child(duration(view.now - when)),
        ),
      )
      .child(this.status(t, a, view.byPriority));
    return session ? this.sessionCards.wrap(row, session, this.rowName(a, view.label(a)), t) : row;
  }

  // A tab with no agent, under its space in the lists view: its program and its name.
  tabRow(w, tab, lit, t, view = null) {
    const tabPanes = view?.panesByTab
      ? (view.panesByTab.get(tab.id) ?? [])
      : panes().filter((p) => p.tab === tab.id);
    const l = lead(tab, tabPanes);
    // The tab's title, as Herdr's tab bar shows it: not tab.name, a position ("2") when unnamed.
    const name = title(tab, l);
    const prog = l?.program?.name;
    // A mod's pane runs no program, but any of them may publish its own icon in
    // shared("pane-heads"), as a file tab does, else the mod may publish one, as Better Tabs reads them.
    const mods = tabPanes.filter((p) => p.mod);
    const heads = view ? (view.paneHeads ??= shared("pane-heads") ?? {}) : (shared("pane-heads") ?? {});
    const head = heads[mods.find((p) => heads[p.pane]?.icon)?.pane];
    const icons = view ? (view.modIcons ??= shared("mod-icons") ?? {}) : (shared("mod-icons") ?? {});
    const pub = head
      ? { icon: head.icon, tint: !head.color }
      : { icon: icons[mods[0]?.mod], tint: true };
    const pic = icon(l?.program, 16, t.dim) ?? icon(pub, 16, t.dim);
    return h_flex()
      .id(`tab-${tab.id}`)
      .px(8)
      .h(NESTED_ROW_HEIGHT)
      .flex_none()
      .rounded(8)
      .items_center()
      .gap(9)
      .when(lit, (el) => el.bg(t.selected))
      .cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .on_click(() => {
        run("space.select", { id: w.id });
        run("tab.select", { id: tab.id });
      })
      .child(pic ?? div().w(16).flex_none())
      .child(
        h_flex()
          .flex_1()
          .min_w(0)
          .gap(5)
          .items_center()
          .child(div().min_w(0).truncate().text_color(lit ? t.foreground : t.muted).child(name))
          // The icon names the program; only a tab without one spells it out.
          .when(!pic && Boolean(prog) && prog !== name, (el) => el.child(this.programName(prog, t))),
      );
  }

  // The program, quietly after a row's name under its space.
  programName(prog, t) {
    return div().flex_1().min_w(0).truncate().text_size(TEXT.caption).text_color(t.dim).child(prog);
  }

  // With sub-agents, clicking the icon folds them.
  agentIcon(a, pic, subs) {
    return div()
      .id(`agent-fold-${a.address}`)
      .when(subs.length > 0, (el) =>
        el.on_click((_e, cx) => {
          cx.stop_propagation();
          this.toggleFold(a.address, cx);
        }),
      )
      .child(pic);
  }

  // What a row is called: its tab's title, as Herdr's tab bar shows it, or with
  // `agent_name: "title"` the terminal's live title, what the agent says it's doing.
  // Either falls back to the other. The icon says which agent it is.
  rowName(a, label) {
    // `label` already holds the tab's title; `a.tab_name` is the bare name, a position ("2")
    // for a tab nobody named, so it only stands in when there is no label.
    const tab = label || a.tab_name;
    return this.nameBy === "title" ? clean(a.title) || tab : tab;
  }

  // The row's name, then quietly its space; nested under its space's row, its program, but
  // only when no icon already names it.
  agentName(a, view, t, pic = null) {
    const label = view.label(a);
    const namesSpace = !view.nested;
    const name = this.rowName(a, label);
    const prog = a.program?.name;
    const idle = a.status === "idle" && !a.focused;
    return h_flex()
      .flex_1()
      .min_w(0)
      .gap(5)
      .items_center()
      .child(
        div()
          .min_w(0)
          .max_w(namesSpace ? 140 : 200)
          .truncate()
          .text_color(idle ? t.muted : t.foreground)
          // Bold, so the session stands out from its tabs and helpers beneath.
          .font_bold()
          .child(name),
      )
      // The space, quietly after the name.
      .when(namesSpace && Boolean(a.space_name), (el) =>
        el.child(div().flex_1().min_w(0).truncate().text_size(TEXT.caption).text_color(t.dim).child(a.space_name)),
      )
      // Under its space, the program instead.
      .when(view.nested && !pic && Boolean(prog) && prog !== name, (el) => el.child(this.programName(prog, t)));
  }

  // The fold chevron of the row keyed `key`, over every entry below it; folded,
  // the count too, colored by the most urgent one.
  foldButton(key, subs, t) {
    const statuses = subs.map((s) => kidStatus(s.t, this.listed));
    const top = statuses.reduce((m, s) => ((RANK[s] ?? 0) > (RANK[m] ?? 0) ? s : m), null);
    const open = !this.folded.has(key);
    return div()
      .id(`fold-${key}`)
      .h(18)
      .px(3)
      .gap(3)
      .flex()
      .items_center()
      .rounded(4)
      .text_size(TEXT.caption)
      .text_color(open ? t.dim : (t[top] ?? t.dim))
      .cursor_pointer()
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_click((_e, cx) => {
        cx.stop_propagation();
        this.toggleFold(key, cx);
      })
      .child(Icon(`chevron-${open ? "down" : "right"}`, 11))
      .when(!open, (el) => el.child(String(subs.length)));
  }
}
