// The icon picker: a dialog that picks a Phosphor icon for one space. The choice lives in
// shared("space.icons") as { [space id]: icon name }; the spaces view draws it in place of
// the initial. Opened from the space menu as a dialog with props { view: "icon-picker", space }.
import { div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { props, closeOverlay, theme, spaces, shared, setShared, settings } from "herdr";
import { NAMES } from "./phosphor-names.js";

const CELL = 46; // one icon cell, its hover square included
const LIST_HEIGHT = 368; // eight rows of cells, scrolled
const FOCUS_RETRY_MS = 300; // the dialog takes the keyboard a moment after it opens
export const phosphorIcon = (name) => `mods/e9l-sidebar/phosphor/${name}.svg`;

export class IconPicker {
  init(_props, cx) {
    this.query = "";
    this.input = InputState.new({ value: "", placeholder: "Search icons, e.g. rocket, database, chat" });
    this.input.on("change", (_e, cx) => {
      this.query = this.input.value();
      cx.notify();
    });
    this.input.focus();
    cx.timer.after(FOCUS_RETRY_MS, () => this.input.focus());
    this.handle = cx.focus_handle();
  }

  matches() {
    const words = this.query.toLowerCase().split(/\s+/).filter(Boolean);
    return words.length ? NAMES.filter((n) => words.every((w) => n.includes(w))) : NAMES;
  }

  choose(name) {
    const p = props() ?? {};
    const icons = { ...(shared("space.icons") ?? {}) };
    if (name) icons[p.space] = name;
    else delete icons[p.space];
    setShared("space.icons", icons);
    closeOverlay(p.overlay);
  }

  key(e, cx) {
    if (e.key === "escape") {
      closeOverlay(props()?.overlay);
      cx.stop_propagation();
    }
  }

  cell(name, current, t) {
    const on = name === current;
    return h_flex()
      .id(`si-${name}`)
      .size(CELL - 4)
      .m(2)
      .flex_none()
      .items_center()
      .justify_center()
      .rounded(8)
      .cursor_pointer()
      .tooltip(name)
      .text_color(on ? t.accent_foreground : t.foreground)
      .when(on, (el) => el.bg(t.accent))
      .when(!on, (el) => el.hover((s) => s.bg(t.hover)))
      .on_click(() => this.choose(name))
      .child(svg(phosphorIcon(name)).size(20));
  }

  render() {
    const t = theme();
    const p = props() ?? {};
    const space = spaces().find((s) => s.id === p.space);
    const current = (shared("space.icons") ?? {})[p.space];
    const list = this.matches();
    const button = (id, text, action) =>
      h_flex().id(id).h(30).px(12).items_center().rounded(8).border_1().border_color(t.input).bg(t.raised)
        .text_size(12.5).cursor_pointer().hover((s) => s.bg(t.hover)).on_click(action).child(text);
    return v_flex()
      .id("icon-picker")
      .track_focus(this.handle)
      .on_key_down((e, cx) => this.key(e, cx))
      .w_full()
      .p(16)
      .gap(10)
      .bg(t.popover)
      .text_color(t.foreground)
      .child(
        h_flex().items_center()
          .child(div().flex_1().text_size(15).font_semibold().truncate().child(`Icon for ${space?.name ?? "space"}`))
          .child(div().text_size(11).text_color(t.dim).child("Esc")),
      )
      .child(Input.new(this.input).h(34).px(10).rounded(9).border_1().border_color(t.input).bg(t.background).text_size(12.8))
      .child(
        // The cells wrap to the dialog's width, so the column count follows its size. The
        // width left over after the last full column is split between both sides.
        div().id("si-grid").h(LIST_HEIGHT).w_full().overflow_y_scrollbar()
          .on_size_change((size, cx) => {
            const width = size.width / (settings().zoom || 1);
            if (Math.abs(width - (this.gridWidth ?? 0)) > 0.5) {
              this.gridWidth = width;
              cx.notify();
            }
          })
          .child(h_flex().w_full().flex_wrap().pl(this.gridWidth ? (this.gridWidth % CELL) / 2 : 0)
            .children(list.map((n) => this.cell(n, current, t))))
          .when(!list.length, (el) => el.child(div().pt(8).pl(4).text_size(12).text_color(t.dim).child("No icon found"))),
      )
      .child(
        h_flex().items_center().gap(8)
          .child(div().flex_1().text_size(11.5).text_color(t.dim).child(`${list.length} icons · Phosphor`))
          .when(Boolean(current), (el) => el.child(button("si-reset", "Use initial", () => this.choose(null))))
          .child(button("si-cancel", "Cancel", () => closeOverlay(p.overlay))),
      );
  }
}
