// The space menu: a right-click on a space row opens it as a popup with props
// { view: "space-menu", target: { id } }. ↑/↓ move, Enter runs, Esc closes.
// Adapted from Herdr Desktop's shipped menu mod (Apache-2.0): its space items, plus
// Choose icon… and Open on GitHub. An item is [label, command, args, icon].
import { div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { run, props, closeOverlay, openOverlay, theme, keys, spaces, panes, exec } from "herdr";
import { githubRepository } from "../git/pr-status.js";
import { spaceFolder } from "../git/checkouts.js";
import { phosphorIcon } from "./icon-picker.js";

const MENU_TIMEOUT_MS = 10000; // a hung Git call must not hold the menu's extra items back

// A space's checkout: "main" (a repo's own), "linked" (a worktree), or null.
async function checkout(git) {
  const top = await git(["rev-parse", "--show-toplevel"]);
  const common = await git(["rev-parse", "--path-format=absolute", "--git-common-dir"]);
  if (top.code !== 0 || common.code !== 0) return null;
  return common.stdout.trim() === `${top.stdout.trim()}/.git` ? "main" : "linked";
}

// The space's GitHub page from its origin remote, else its first remote.
async function githubUrl(git) {
  let remote = await git(["remote", "get-url", "origin"]);
  if (remote.code !== 0) {
    const names = await git(["remote"]);
    const first = names.code === 0 ? names.stdout.trim().split(/\r?\n/)[0] : "";
    if (!first) return null;
    remote = await git(["remote", "get-url", first]);
  }
  const repo = remote.code === 0 ? githubRepository(remote.stdout) : null;
  return repo ? `https://github.com/${repo}` : null;
}

function items(id, git, github) {
  return [
    ["Rename", "space.rename", { id }, "pencil-simple"],
    ["Choose icon…", "icon-picker", { view: "icon-picker", space: id }, "smiley"],
    ...(github ? [["Open on GitHub", "open-url", { url: github }, "github-logo"]] : []),
    ...(git
      ? [
          ["New worktree", "worktree", { space: id, action: "new" }, "git-branch"],
          ["Open worktree", "worktree", { space: id, action: "open" }, "git-branch"],
        ]
      : []),
    ...(git === "linked" ? [["Remove worktree", "worktree", { space: id, action: "remove" }, "git-branch"]] : []),
    ["Close", "space.close", { id }, "x"],
  ];
}

// The key bound to a command, for the hint on the right.
function shortcut(name, args) {
  const value = args && Object.values(args)[0];
  const k = keys().find((b) => b.section === "global" && (b.action === name || b.action === `${name}:${value}`));
  return k ? k.keys : "";
}

export class SpaceMenu {
  init(_props, cx) {
    this.at = 0;
    this.git = null;
    this.github = null;
    this.handle = cx.focus_handle();
    this.handle.focus();
    const space = spaces().find((s) => s.id === props()?.target?.id);
    const folder = space && spaceFolder(space, panes());
    if (!folder) return;
    const git = (args) => exec("git", args, { cwd: folder, on: space.machine, timeout: MENU_TIMEOUT_MS });
    cx.spawn(async (cx) => {
      this.git = await checkout(git).catch(() => null);
      if (this.git) this.github = await githubUrl(git).catch(() => null);
      cx.notify();
    });
  }

  list() {
    return items(props()?.target?.id, this.git, this.github);
  }

  choose(i, cx) {
    const it = this.list()[i];
    if (!it) return;
    closeOverlay(props()?.overlay);
    if (it[1] === "worktree")
      openOverlay({ mod: "worktree", kind: "dialog", ...(it[2].action === "open" ? { width: 560, height: 480 } : { width: 440, height: 260 }), props: it[2] });
    else if (it[1] === "icon-picker") openOverlay({ mod: "e9l-sidebar", kind: "dialog", width: 480, height: 540, props: it[2] });
    else if (it[1] === "open-url") cx.open_url(it[2].url);
    else run(it[1], it[2]);
  }

  render() {
    const t = theme();
    const list = this.list();
    return v_flex()
      .id("space-menu")
      .track_focus(this.handle)
      .w_full()
      .min_h(0)
      .p(5)
      .bg(t.popover)
      .text_size(12.8)
      .on_key_down((e, cx) => {
        if (e.key === "down") this.at = (this.at + 1) % list.length;
        else if (e.key === "up") this.at = (this.at + list.length - 1) % list.length;
        else if (e.key === "enter") this.choose(this.at, cx);
        else if (e.key === "escape") closeOverlay(props().overlay);
        else return;
        cx.notify();
      })
      .children(
        list.map((it, i) =>
          v_flex()
            .when(i > 0 && it[1] === "space.close", (el) => el.child(div().mx(7).my(4).h(1).bg(t.border)))
            .child(
              h_flex()
                .id(`mi-${i}`)
                .h(31)
                .px(8)
                .gap(9)
                .rounded(7)
                .items_center()
                .justify_between()
                .text_color(t.foreground)
                .when(i === this.at, (el) => el.bg(t.selected))
                .hover((s) => s.bg(t.hover))
                .on_click((_e, cx) => this.choose(i, cx))
                .child(svg(phosphorIcon(it[3])).size(14).flex_none().text_color(t.muted))
                .child(div().flex_1().child(it[0]))
                .child(div().text_size(11).text_color(t.dim).child(shortcut(it[1], it[2]))),
            ),
        ),
      );
  }
}
