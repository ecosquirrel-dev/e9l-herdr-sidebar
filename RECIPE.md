# e9l Sidebar

A replacement spaces sidebar for a person's Herdr layout, built on Better Sidebar
(munza/herdr-mods, commit `35425e6`). Every space sits in a rounded frame with its
tabs and agents, carries a Phosphor icon on a muted color seeded by its name, and
shows its GitHub repository in a hover card. It requires Herdr Desktop 0.1.16 or newer.

![e9l Sidebar](preview.png)

## What you see

Everything Better Sidebar's recipe describes (branches, PR status, nested worktrees,
machines, sort menu, the combined Spaces and Agents tabs), with these changes in the
expanded list:

- **No pins.** Agent rows have no pin button and there is no Pinned group; every
  agent stays beneath its space. The sort menu starts on Recent.
- **Bold sessions and Workers.** An agent row's name (the session) is bold, and so is
  a Claude helper whose description contains the word "Worker" (any case, whole
  word: "Worker #2298", "Re-plan Worker for issue 12"); a tree's levels read apart.
  A Worker's text stays `foreground` in every state; only its icon at the right
  (spinner, check, x) tells running from done. Other finished helpers are `muted`.
  Every helper below a Worker, at any depth, is 20px high instead of 24, its tree
  branch turning at the row's middle, so a Worker's steps read as one block.
- **Worker card.** Resting on a Worker row for 450ms opens a card to its right
  (`claude/worker-card.js`, 260px, styled as the space card) instead of the row's
  tooltip: the description bold; "running for 47 min" or "done after 1 h 12 min";
  then STEPS,
  one 16px row per sub-agent type in the order each first ran (a dot in the type's
  color, the type, ✕ only when stopped, the minutes its steps took together); then
  TIMELINE, one lane per type in the same color with a bar per step over the Worker's
  run, a running step reaching up to now, and the clock time at both ends ("now" while
  running). Lane colors are `ansi4, ansi2, ansi3, ansi5, ansi6, ansi12, ansi10, ansi13`.
  Times come from the first and last timestamped line of each transcript, read on hover;
  an ended step's are kept, a running one's read again after 5 s.
- **Step card.** Resting on a Claude helper that is no Worker for 450ms opens a card
  (`claude/step-card.js`, 240px, styled as the space card) instead of a tooltip (no
  helper row has one): the description bold; "build-code-writer · sonnet" (type and
  model) in `muted`; "running for 14 min · 46 calls" or "done after …"/"stopped after
  …"; a 30px chart of 24 bars, the tool calls per 1/24 of the run, busier bars taller and
  more opaque in `ansi4`, an empty slice a 1px `border` line; the clock times at both
  ends ("now" while running); while it runs, last, "Now" in `working` and its last tool call's description (or tool
  name) with how long that call has waited, or "Thinking" once its result is in. Read on
  hover from the helper's transcript (timestamps, and each call's time; commands are
  never kept), again after 5 s while running, never again once ended.
- **Session card.** Resting on a local Claude Code agent's row for 450ms opens a card
  (`claude/session-card.js`, 260px, styled as the space card): the row's name bold with
  the session's cost (`$11.37`) at the right, "Opus 5.5 · medium" (model display name
  and effort) in `muted`, then 52px rings, 72px columns centred 4px apart and aligned at
  the top, wrapping past the card's width: Compact (input tokens over the compact point,
  "326.3K / 400K" beneath) when auto-compact sets in before 95% of the window; Window
  (input tokens over `context_window_size`, "326.3K / 1M"); 5h and 7d only when
  `rate_limits` carries that window (Claude Code leaves a window out when it has no
  figures or its reset passed; "resets 3h" beneath). The compact point is the
  person's `autoCompactWindow` from `~/.claude/settings.json` (`modelSettings.<model
  id>`, else top level; read at most once a minute), else, from Claude Code 2.1.336 on,
  input tokens × 100 / `used_percentage` rounded to 10K (before 2.1.336 that measured
  the window, not compact). Token figures drop a ".0". A ring is `icons/ring-100.svg` in
  `border` with `ring-<p>.svg` on top, p rounded to 5, in `ansi2` below 50%, `ansi3`
  from 50%, `ansi1` from 80%; each svg in its own absolute div (an svg ignores absolute
  placement); the percentage centred in the box, "–" when unknown. Data:
  `~/.claude/statusline/<session id>.json`, written by `tools/statusline-tee.js` placed
  in front of the status line command; the session id comes from
  `~/.claude/sessions/<pid>.json`. Read on hover, kept 3 s. Without the copy the card
  says "No status yet".
- **Tree view.** With `props: { view: "tree" }` (the preview) the block shows the
  Spaces header (label, sort menu, plus) and the spaces with their tabs and agents
  beneath, as the combined Spaces tab does, but without the Spaces/Agents tab bar, and
  next-agent keys follow the drawn order. On the rail it shows the space numbers only.
  `lists` keeps Better Sidebar's tabs.
- **Frame.** Each space and the rows beneath it sit in a frame: 1px `border` on all
  sides, radius 10, 3px padding inside, 6px gap to the next frame. A main checkout
  and its worktrees share one frame: the main opens it (top border, rounded top),
  the last worktree closes it (bottom border, rounded bottom). The compact rail has
  no frames.
- **Avatar.** 22px square, radius 6, white bold initial at the avatar text size, or a
  16px Phosphor icon in white when one is picked.
- **Avatar color.** Twelve hues 30° apart at HSL saturation 32%, lightness 44%. A
  space's wished hue is FNV-1a over the lowercased name, mixed by MurmurHash3's
  finalizer, modulo 12. Spaces are taken in alphabetical order (`localeCompare`, ties
  by id); each takes its wished hue or the next free one. Past twelve, hues repeat.
  The space named `~` keeps no color.
- **Name.** Bold, `foreground`.
- **Stale.** A frame drawn at opacity 0.45 when the space is not shown and both its
  last commit and its tabs' last status change are older than 7 days. A space with
  neither time known is never faded.
- **Hover card.** 230px wide, `popover` background, 1px `input` border, radius 10,
  large shadow, 14px padding, to the right of the row (anchor `left_center`), after
  450ms. Lines: the space name (13.5px bold); the `owner/repo` of its origin remote
  in `dim`, or "no GitHub remote"; branch with `↑n ↓n` and "· n files changed" or
  "· clean"; "Release vX · 3 days ago" or "No release yet" in `dim`; one line with
  "**n** open issues   **n** open PRs" (12.5px, numbers bold, a zero in `dim`); the
  caption "COMMITS 14 days · total" and 14 bars, oldest left, 2px apart, 30px tall at
  most, in the space's avatar color at opacity 0.45 to 1 by the day's share of the
  busiest day; an empty day is a 1px `border` line. Beneath, in 10.5px `dim`, the oldest
  bar's day ("Nov 22") left and "now" right. A failed `gh` read shows its
  message at the bottom in `blocked`. "Loading…" until the first read ends.
- **Space menu.** A popup 200px wide: Rename, Choose icon…, Open on GitHub (only with
  a GitHub remote), New worktree and Open worktree (in a Git checkout), Remove
  worktree (in a linked worktree), a separator, Close. Each row 31px with a 14px
  Phosphor icon in `muted` (pencil-simple, smiley, github-logo, git-branch, x) and the
  bound key at the right.
- **Icon picker.** A dialog 480 by 540: title "Icon for <space>", an Esc hint, a
  search field ("Search icons, e.g. rocket, database, chat"), a 368px scrolling grid
  of 46px cells (a 20px icon, hover fill, the picked one filled `accent`) that wraps
  to the width with the leftover split evenly on both sides, and a footer with the
  count, "Use initial" (when an icon is set) and "Cancel".
- **Tab bar.** With `props: { view: "tabs" }` in the layout's tab bar block: Herdr's
  shipped tab bar (0.1.18) unchanged, plus one button after Files and Changes and
  before the window buttons. It is 26px high like its neighbors and shows a 14px
  gear icon in `muted` without a label, the tooltip "Settings", hover fill, and a 6px
  `accent` dot while an app update waits. A click runs `app.settings`. A layout that uses it can hide the
  sidebar footer; Add machine then has no button.

## How it behaves

- Right-click a space opens the space menu for it. Choose icon… opens the picker;
  typing filters names containing every typed word; clicking a cell stores the icon
  and closes; Use initial removes it; Esc closes. Open on GitHub opens
  `https://github.com/<owner>/<repo>` from origin, else the first remote, through the
  event context's `open_url`. Worktree items open Herdr's `worktree` dialog.
- Resting the pointer on a row starts loading its card unless one younger than 60s
  is kept for that checkout. Agent states do not change the card.
- Colors are recomputed during data synchronization (never in render) and written
  to shared `space.colors` only when they differ.
- Under a local Claude Code agent, its Agent-tool helpers hang on the agent's tree,
  before any terminal sub-agents: a bot icon, the helper's description (its
  `agentType` and model only in the tooltip), then a spinner while running, a check when done, an x when
  stopped by the user. Only running helpers and their relatives show: a finished
  helper goes on the next poll unless a running ancestor or descendant keeps it.
  Clicking one focuses the agent's pane. The fold chevron counts and folds them with the rest.
- A helper started by another helper (a Worker's planner, implementer, test writer)
  hangs under that helper, one tree level deeper per generation, with the tree lines
  continued. A running Worker shows all its steps, finished ones with a check; a
  finished helper stays as long as one of its descendants runs; when the Worker ends,
  its whole branch goes at once. A helper whose starter is not shown hangs on the agent. Every row with entries below it,
  Claude helper or terminal sub-agent, gets its own fold chevron: folded, it shows the
  count of everything below it in the most urgent one's color. All start unfolded.
- Everything else behaves as Better Sidebar's recipe says.

## Built from

One runtime folder, `mods/e9l-sidebar/`: Better Sidebar's files with `better-sidebar`
renamed to `e9l-sidebar` (shared key `e9l-sidebar.space-parents`, settings name, ids,
icon paths), plus:

- `views/space-card.js`: `SpaceCards` with `want(key, folder, machine, cx)` and
  `wrap(row, id, key, name, g, theme, color)`, which returns
  `HoverCard.new("space-card-<id>").anchor("left_center").open_delay(450).trigger(row).content(card)`.
  Reads: `git --no-optional-locks remote get-url origin`, `status --porcelain`,
  `log --since=14.days --format=%cd --date=short` on the space's machine; locally
  `gh release list --limit 1 --json tagName,publishedAt`,
  `gh issue list --state open --limit 500 --json number`,
  `gh pr list --state open --limit 200 --json number`, each with `--repo`.
- `views/space-menu.js`: `SpaceMenu`, adapted from Herdr's shipped `menu` mod.
- `views/lists.js`: the `tree` view (`main.js` maps `tree` to `Lists`, which reads
  `props().view`).
- `views/icon-picker.js`: `IconPicker`; writes shared `space.icons`.
- `views/phosphor-names.js`: the icon names; `phosphor/`: the regular-weight SVGs of
  `@phosphor-icons/core` 2.1.1 and their MIT licence.
- `views/spaces.js`: the frame in `grouped()`, `nameSlot`/`slotColor`/`spaceColors`
  and `updateColors`, `stale()`, the avatar, bold names, the hover card around each
  row (`on_hover` starts the load), `menu()` opening the mod itself with
  `props: { view: "space-menu", target: { id } }`, and `icons` in the render frame.
- `git/checkouts.js`: `readCheckout` also returns `committed` (ms) from
  `git log -1 --format=%ct`.
- `main.js`: the `space-menu` and `icon-picker` parts in `PARTS`.

## Watch out

- The space menu and the picker are views of this mod, so they open with
  `mod: "e9l-sidebar"` and a `view` prop; a separate mod folder would break the
  standalone test and the single install.
- `HoverCard` never reports opening; load on the row's `on_hover` instead.
- `row()` returns the hover card, the clickable row is its trigger; tests find the
  row by its id `space-<id>`.
- A render reads shared state three times (sort, `space.colors`, `space.icons`);
  read them through the render frame, not per row.
- The test loader runs every file in one context: top-level names must be unique
  across files (hence `CARD_TIMEOUT_MS` and `MENU_TIMEOUT_MS`).
- Write `mod.json` before `main.js` when installing by hand; a folder seen without
  `"place": "none"` gets docked into the shown layout.
- `v_virtual_list` drew nothing inside the dialog; the picker uses a plain scrolling
  `flex_wrap` grid.
- Colors depend on the set of space names: a new space can move another one's color
  when they wish for the same hue.
- Claude helpers run inside the claude process, so Herdr never lists them. The chain
  is the terminal's `foreground.pid` (else `hc get <t> --json`), then
  `~/.claude/sessions/<pid>.json` for `sessionId` and `cwd`, then
  `~/.claude/projects/<cwd with every non-alphanumeric as "-">/<sessionId>/subagents/*.meta.json`.
  A meta without `finished` or `stoppedByUser` is running. A nested helper's meta
  carries `parentAgentId` (the starter's id without the `agent-` prefix) and
  `spawnDepth`; the tree is built from `parentAgentId`, not the depth. Every poll
  (every 3 s) reads every meta file again, ended ones too: a helper resumed with
  SendMessage loses `finished` and runs again. The poller stays off under `checking()`.
- Read transcripts with `fs/promises` `readFile(path, "utf8")`, never Herdr's
  `readTextFile`: that one stops at 1 MiB and answers null past it, and a Worker's
  transcript grows past that within the hour (Claude Code logs whole API requests in it).

## Done when

- With `view: "tree"` the block shows no Spaces/Agents tab bar.
- With `view: "tabs"` the tab bar shows Files, Changes and Settings in that order
  before the window buttons, and Settings opens the settings window.
- No agent row has a pin button, and an agent the core reports pinned sits beneath its
  space like any other.
- `node --test tests/*.test.cjs` passes and `herdr-app check` succeeds for the
  runtime folder.
- Each space shows a frame, a 22px avatar with its seeded color and a bold name;
  worktrees share their main's frame.
- Right-click shows the space menu; Choose icon… picks an icon that appears on the
  avatar; Use initial brings the letter back; Open on GitHub opens the repository.
- Resting on a space shows the card to the right with repository, local state,
  release, issue and PR counts and 14 colored commit bars.
- Seven or twelve differently named spaces get distinct colors; a rename recolors.
- A space idle for over a week fades; the shown one never does.
- A Claude Code agent that starts a helper shows it beneath itself with a spinner
  within 3 s; once it finishes the row goes within 3 s, unless it belongs to a
  Worker that still runs, where it shows a check until the Worker ends.
- A Worker helper's own helpers show one level under the Worker, and its chevron
  folds just that branch.
- Agent names and Worker helper rows are bold; a helper's other steps are not.
