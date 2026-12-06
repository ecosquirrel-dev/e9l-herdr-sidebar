// Based on Better Sidebar by Tawsif Aqib (Apache-2.0); modified for e9l Sidebar: renamed to
// e9l-sidebar, and the `tree` view. See NOTICE.
// Spaces and agents in one block. Combined (the default): tabs for Spaces, with
// each space's tabs and agents under it, and Agents. With `combined: false` in the settings: the
// two lists one above the other, as two blocks of this mod would draw them.
// `view: "tree"`: only the Spaces tab's content under the plain Spaces header, with no tab bar.
import { div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { focused, theme, setAgentOrder, props } from "herdr";
import { Spaces } from "./spaces.js";
import { Agents } from "./agents.js";
import { TEXT, Badge, Rail } from "./ui.js";

const TABS = ["spaces", "agents"];

export class Lists {
  init(given, cx) {
    this.spaces = new Spaces();
    this.spaces.init(given, cx);
    this.agents = new Agents();
    this.agents.init(given, cx);
    this.treeOnly = props()?.view === "tree";
    const saved = localStorage.getItem("lists.tab");
    this.tab = this.treeOnly ? "spaces" : TABS.includes(saved) ? saved : "spaces";
  }

  pick(tab, cx) {
    this.tab = tab;
    localStorage.setItem("lists.tab", tab);
    cx.notify();
  }

  render() {
    const t = theme();
    const collapsed = this.spaces.collapsed();
    const root = v_flex()
      .id("e9l-sidebar-lists")
      .size_full()
      .min_h(0)
      .bg(t.chrome)
      .text_size(TEXT.body)
      .on_size_change((size, cx) => this.spaces.resized(size, cx));
    this.spaces.under = null;
    this.spaces.quiet = null;
    this.spaces.above = null;
    // The tree on the rail: the spaces as numbers, nothing else.
    if (this.treeOnly && collapsed)
      return root.child(this.spaces.header(t, true)).child(this.spaces.body(t, true));
    // The rail has no room for tabs: both lists, as numbers.
    if (!this.treeOnly && (!this.spaces.settings.combined || collapsed))
      return root
        .child(
          v_flex()
            .flex_1()
            .min_h(0)
            .child(this.spaces.header(t, collapsed))
            .child(this.spaces.body(t, collapsed)),
        )
        .child(v_flex().flex_1().min_h(0).child(this.agents.render()));

    const view = this.agents.readView();
    if (this.treeOnly) root.child(this.spaces.header(t, false));
    else {
      root.child(this.tabBar(t, view));
      if (this.tab !== "spaces") return root.child(this.agents.render({ view, heading: false }));
    }

    // Spaces, each with its agents and then its other tabs beneath, in tab order, so rows don't move as
    // their state changes; next-agent keys follow that order.
    const nested = { ...view, sort: { id: "grouped" }, byPriority: false, nested: true };
    const order = [];
    // The agents as they are listed: a kept sub-agent is under its parent, so
    // it is not drawn again under its space.
    const all = view.model;
    const hasAgentTab = new Set(all.map((a) => a.tab));
    const agentsByTab = new Map();
    const focusedSpaces = new Set();
    for (const a of all) {
      if (a.focused) focusedSpaces.add(a.space);
      let list = agentsByTab.get(a.tab);
      if (!list) agentsByTab.set(a.tab, (list = []));
      list.push(a);
    }
    // The row sits in a box that takes the width beside the rails. A row in a hover card (a
    // Worker's) is the card's inner element: styled directly, its outer wrapper would stay
    // as narrow as its text and pull the row's right-hand parts in, as spaces.js knows too.
    const nest = (lines, row) =>
      h_flex().children(lines.map((l) => Rail(l))).child(div().flex_1().min_w(0).child(row.w_full()));
    // A space's agents hang from its line; a main space's worktrees come after them,
    // so its line carries on, and a worktree's own agents sit one step further in.
    // Every tab shows: a tab with agents as its agents, any other as itself.
    const shownTab = "shownTab" in view ? view.shownTab : focused()?.tab;
    this.spaces.under = ({ w, tree, kids }) => {
      // Agents (Claude Code and the like) first, plain tabs (a shell) after them; each part
      // keeps tab order, so rows still don't move as their state changes.
      const agentItems = w.tabs.flatMap((tab) =>
        hasAgentTab.has(tab.id) ? (agentsByTab.get(tab.id) ?? []).map((a) => ({ a })) : [],
      );
      const tabItems = w.tabs.flatMap((tab) =>
        hasAgentTab.has(tab.id) || tab.settled ? [] : [{ tab }],
      );
      const items = [...agentItems, ...tabItems];
      for (const x of items) if (x.a) order.push(x.a.address);
      const before = tree ? [tree.startsWith("└") ? "" : "│"] : [];
      return items.flatMap((x, i) => {
        const last = i === items.length - 1 && !kids;
        const [row, ...subs] = x.a
          ? this.agents.agentWithSubs(x.a, i, nested, t)
          : [this.agents.tabRow(w, x.tab, x.tab.id === shownTab, t, view)];
        return [nest([...before, last ? "└" : "├"], row), ...subs.map((s) => nest([...before, last ? "" : "│"], s))];
      });
    };
    // One row lit: a space whose focused agent or tab shows beneath it leaves it to that row.
    this.spaces.quiet = (w) =>
      focusedSpaces.has(w.id) || w.tabs.some((tab) => tab.id === shownTab && !hasAgentTab.has(tab.id));
    const frame = this.spaces.createFrame({ sp: view.sp, ps: view.allPanes });
    const body = this.spaces.body(t, false, frame);
    setAgentOrder(order);
    return root.child(body);
  }

  // Tabs side by side from the left, the picked one filled.
  tabBar(t, view) {
    const tab = (id, label, count) =>
      h_flex()
        .id(`lists-tab-${id}`)
        .px(10)
        .h(24)
        .gap(5)
        .justify_center()
        .items_center()
        .rounded(6)
        .cursor_pointer()
        .text_size(TEXT.label)
        .font_medium()
        .text_color(this.tab === id ? t.foreground : t.dim)
        .when(this.tab === id, (el) => el.bg(t.selected))
        .when(this.tab !== id, (el) => el.hover((s) => s.bg(t.hover).text_color(t.foreground)))
        .on_click((_e, cx) => this.pick(id, cx))
        .child(label)
        // The count badge the group headers use.
        .when(count !== null, (el) => el.child(Badge(count)));
    return h_flex()
      .px(8)
      .pt(6)
      .pb(6)
      .mb(4)
      .border_b(1)
      .border_color(t.border)
      .flex_none()
      .gap(6)
      .items_center()
      .child(
        h_flex()
          .flex_1()
          .gap(2)
          .child(tab("spaces", "Spaces", null))
          .child(tab("agents", "Agents", view.count)),
      )
      .child(this.tab === "spaces" ? this.spaces.headerButtons() : this.agents.sortMenu());
  }
}
