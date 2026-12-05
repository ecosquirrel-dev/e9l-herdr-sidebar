// e9l Sidebar: spaces, agents, both in one block (lists), a footer, a right panel toggle,
// a tab bar with Settings, and the space menu and icon picker it opens as overlays. A
// layout puts one copy per block, and `view` in its props picks which part.
// Based on Better Sidebar by Tawsif Aqib (Apache-2.0); modified for e9l Sidebar: adds the
// space-menu, icon-picker and tabs parts and the tree view. See NOTICE.
import { View } from "gpui-kit";
import { props } from "herdr";
import { Spaces } from "./views/spaces.js";
import { Agents } from "./views/agents.js";
import { Lists } from "./views/lists.js";
import { Footer } from "./views/footer.js";
import { PanelToggle } from "./views/panel-toggle.js";
import { Tabs } from "./views/tabs.js";
import { SpaceMenu } from "./views/space-menu.js";
import { IconPicker } from "./views/icon-picker.js";
import { Transcript } from "./claude/transcript.js";

const PARTS = {
  lists: Lists,
  tree: Lists,
  agents: Agents,
  footer: Footer,
  "panel-toggle": PanelToggle,
  tabs: Tabs,
  "space-menu": SpaceMenu,
  "icon-picker": IconPicker,
  // A Claude helper's session, in the pane a click on its row opens.
  transcript: Transcript,
};

export default class E9lSidebar extends View {
  init(given, cx) {
    const Part = PARTS[props()?.view] ?? Spaces;
    this.part = new Part();
    this.part.init(given, cx);
  }

  render(cx) {
    return this.part.render(cx);
  }
}
