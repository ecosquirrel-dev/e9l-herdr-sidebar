<div align="center">

# e9l Sidebar

**A calmer, richer spaces sidebar for Herdr: every space framed, iconed and colored, with its repository one hover away.**

A [Herdr](https://herdr.dev) mod built on
[Better Sidebar](https://github.com/munza/herdr-mods/tree/main/better-sidebar)
by Tawsif Aqib. It keeps everything Better Sidebar does and adds Phosphor icons,
name-seeded colors, a GitHub hover card and a space menu.

![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-blue)
![Herdr mod](https://img.shields.io/badge/herdr-mod-7c3aed)
![Windows](https://img.shields.io/badge/Windows-tested-2ea043)
![macOS](https://img.shields.io/badge/macOS-untested-d29922)
![Linux](https://img.shields.io/badge/Linux-untested-d29922)

<img src="preview.png" alt="The e9l Sidebar: seven spaces, each in a rounded frame with a colored Phosphor icon, a bold name and its agents beneath" width="302">

</div>

---

## Contents

- [Features](#features)
- [Quick start](#quick-start)
- [Using it](#using-it)
- [Settings](#settings)
- [How it works](#how-it-works)
- [Privacy and safety](#privacy-and-safety)
- [Uninstall](#uninstall)
- [Credits](#credits)
- [Contributing](#contributing)
- [License](#license)

## Features

| | |
|---|---|
| **Framed spaces** | Each space sits in a rounded frame together with its tabs and agents; a main checkout shares its frame with its worktrees |
| **Phosphor icons** | Right-click a space, **Choose icon…**, search 1512 Phosphor icons and pick one; the initial comes back with **Use initial**. A new space gets a random one |
| **Recent across machines** | Sorted by Recent, spaces of every machine share one list, newest first; each names its machine at the right, this computer by its host name. No machine rows: a server shows below the list only when it holds spaces and needs a login, a rebuild or its connection back |
| **Quiet rows** | Under a space, agent and tab rows sit tighter and leave out the time and the program name the icon already shows |
| **Seeded colors** | A space's muted color follows from its name: the same on every machine, twelve distinct hues, a rename recolors it |
| **Hover card** | Rest on a space to see its GitHub repository, branch, ahead/behind and changed files, the latest release, open issues and PRs, and 14 days of commits in the space's color |
| **Open on GitHub** | Right-click a space to open its repository page |
| **Quiet spaces fade** | A space without a commit or an agent status change for a week is drawn faded |
| **Tree view** | `view: "tree"` shows only spaces with their tabs and agents beneath, with no Spaces/Agents switch |
| **Claude sub-agents** | Under each Claude Code agent, the helpers it started with the Agent tool: what they were asked, their type, running or done. Helpers a helper started nest beneath it, and each level folds on its own; a running Worker shows all its steps, and its branch goes when it ends |
| **Everything from Better Sidebar** | Branches, pull request status, nested worktrees, machines, sorting, the combined Spaces and Agents tabs. Pinning agents is left out: every agent stays beneath its space |

## Quick start

### Install with your agent

Inside Herdr, ask your agent:

```text
Add this mod: herdr.dev/mods/ecosquirrel-dev/e9l-herdr-sidebar
```

### Install by hand

1. Copy `mods/e9l-sidebar/` to `~/.config/herdr-app/mods/e9l-sidebar/`.
2. Point your layout's spaces block at the mod. Herdr's shipped layouts are
   read-only, so clone one first (`herdr-app do layout.clone '{"name":"main","as":"my-main"}'`),
   then in `~/.config/herdr-app/layouts/my-main.json` set the block that shows
   the spaces list to:

   ```json
   "content": { "mod": "e9l-sidebar", "props": { "view": "tree" } }
   ```

   The `view` prop picks what the block shows:

   | `view` | Shows |
   |---|---|
   | `"tree"` | Each space with its tabs and agents beneath it, under the plain Spaces header. The look in the preview. |
   | `"lists"` | Spaces and Agents under two tabs. |
   | left out | The spaces alone, without their tabs and agents. |
   | `"agents"` | The agents list alone, for a separate block. |
   | `"tabs"` | Herdr's tab bar with a Settings button after Files and Changes. For the layout's tab bar block, in place of `"mod": "tabs"`. |

   With `tree`, hide your layout's separate agents block (`"hidden": true`).
   With `tabs`, the sidebar footer has nothing left to offer but Add machine, so
   you can hide that block as well.
3. Optional: merge `keys.json` into `~/.config/herdr-app/keys.json` for
   `cmd-shift-b`, which toggles a right panel when the layout has a
   `{ "view": "panel-toggle" }` block.
4. Check the mod:

   ```sh
   herdr-app check ~/.config/herdr-app/mods/e9l-sidebar
   ```

## Using it

### Hover card

Rest the pointer on a space for its repository at a glance: branch and changed
files, the latest release, open issues and PRs, and the commits of the last
14 days in the space's own color.

<img src="docs/hover-card.png" alt="The hover card beside the ASTRON space: ecosquirrel-dev/e9l-claude-astron, main with 4 files changed, no release yet, 8 open issues, 0 open PRs, and 14 commit bars in the space's blue" width="558">

### Session card

Rest the pointer on a Claude Code session for its model and effort, what it cost so
far, and rings: how close its context is to auto-compact (your `autoCompactWindow`),
how much of the model's whole window it fills, and how much of the 5-hour and 7-day
limits is used, with when each starts over, as far as Claude Code reports them.
Green below half, yellow from half, red from 80%.

Claude Code hands these figures only to its status line, so the card needs a copy.
`tools/statusline-tee.js` keeps one per session in `~/.claude/statusline/` and passes
the data on to your own status line unchanged. Put it in front of your status line
command in `~/.claude/settings.json`:

```json
"statusLine": {
  "type": "command",
  "command": "node <path to this repo>/tools/statusline-tee.js <your status line command>"
}
```

Without it the card says "No status yet".

### Worker card

Rest the pointer on a Claude helper whose description says Worker for its steps by
sub-agent type with their minutes, a timeline with one lane per type, where rounds of
fixing and testing show as repeating bars.

### Step card

Rest the pointer on any other Claude helper (a planner, a code writer, a reviewer)
for its type and model, how long it ran and how many tool calls it made, a chart of
those calls over its run, where pauses show as gaps, and, while it runs, what it does
now.

### Space menu

Right-click a space for Rename, **Choose icon…**, **Open on GitHub** (when the
space has a GitHub remote), the worktree actions and Close.

<img src="docs/space-menu.png" alt="The space menu over ORBIT-CHAT: Rename, Choose icon…, Open on GitHub, New worktree, Open worktree and Close, each with its icon" width="358">

### Icon picker

**Choose icon…** opens the picker: type to filter the 1512 Phosphor icons,
click one to put it on the space's avatar, or **Use initial** to go back to the
letter.

<img src="docs/icon-picker.png" alt="The icon picker for ORBIT-CHAT: a search field, a grid of Phosphor icons and the buttons Use initial and Cancel" width="480">

### Keys and clicks

| Input | Action |
|---|---|
| Click a space | Show it |
| Drag a space | Reorder it within its machine (Manual sort only) |
| Rest the pointer on a space | Open its hover card |
| Right-click a space | Rename, Choose icon…, Open on GitHub, worktrees, Close |
| **Choose icon…** | Search and pick a Phosphor icon; `Esc` closes |
| Sort menu beside `+` | Recent (the default), Manual or Name |
| `+` | New space: here at once, or with servers set up, a menu of this computer and every server with its state |

## Settings

Add a `settings` object to the installed `mods/e9l-sidebar/mod.json`; Herdr
reloads the mod when you save it. Unknown keys and wrong types are reported,
never fatal.

| Setting | Default | Meaning |
|---|---|---|
| `pull_request_status` | `true` | Show each space's pull request through the GitHub CLI. Turn off without `gh`. |
| `combined` | `true` | In a `lists` block, put Spaces and Agents under tabs; off puts spaces above agents. |
| `agent_name` | `"tab"` | Name agent rows after their tab (`"tab"`) or the terminal's live title (`"title"`). |
| `git.retry_after` | `"15s"` | How long a failed Git read waits before it is tried again. |

The thresholds of the new features are constants at the top of their files:
`STALE_MS` and `STALE_OPACITY` in `views/spaces.js`, `CARD_TTL_MS`, `DAYS` and
`CARD_WIDTH` in `views/space-card.js`.

## How it works

```mermaid
flowchart LR
    A[Pointer rests on a space] --> B{Card younger than 60 s?}
    B -->|yes| E[Show the kept card]
    B -->|no| C[git: origin, status, log of 14 days]
    C --> D[gh: latest release, open issues, open PRs]
    D --> E
```

- **Colors.** An FNV-1a hash of the name, mixed by MurmurHash3's finalizer,
  picks one of twelve hues 30° apart (saturation 32%, lightness 44%). In
  alphabetical order every space takes its hue, or the next free one when an
  earlier name holds it, so up to twelve spaces never share a color. The
  colors are written to Herdr's shared `space.colors`, so Herdr's own menus
  show them too.
- **Icons.** The choice is kept in Herdr's shared state as `space.icons`, per
  machine. The icons are the regular weight of Phosphor Icons, bundled in
  `mods/e9l-sidebar/phosphor/`. A space that appears on a machine the sidebar
  already knows gets a random icon from `RANDOM_ICONS` in `views/spaces.js`,
  one no other space shows while any is left; the first look at a machine only
  records its spaces (local storage `spaces.known`), so older ones keep their
  initial.
- **Stale spaces.** A space fades when both its last commit and the last
  status change of its tabs are older than seven days. The shown space and a
  space with no known time never fade.
- **One folder.** The space menu and the icon picker are views of the same mod,
  opened as overlays with `props.view` set to `space-menu` or `icon-picker`.

## Privacy and safety

- The mod runs **`git`** in each space's folder, on the space's machine. It
  reads refs, remotes, `status` and `log`, and never changes a repository.
- It runs the **GitHub CLI (`gh`)** locally with your existing login for pull
  request status and the hover card, at most once a minute per checkout.
  Without `gh`, navigation keeps working.
- It runs **`hc machine ls`** to list your machines, and **`hc get <terminal>`**
  for a Claude terminal whose process id Herdr does not report.
- It makes no other network requests and sends no telemetry.
- Outside its own folder it reads `mods/better-config/mod.json`, to show a
  Mod settings button when Better Config is installed, and for local Claude Code
  terminals `~/.claude/sessions/<pid>.json` and the sub-agent
  `~/.claude/projects/<project>/<session>/subagents/*.meta.json` files. When the
  pointer rests on a Claude helper row, it opens the transcripts (`*.jsonl`) of that
  helper (and for a Worker, of its steps), and takes from them only each line's timestamp and, for a running
  Worker, its last tool call's name and the short description the Worker wrote for
  it ("Watch the review run"). To tell which phase a running Worker is in (review,
  CI, merge), its tool calls' descriptions and commands are tested against fixed
  patterns, and only the phase is kept. It never shows or keeps commands, and never
  reads prompts, answers or tool results.
- When the pointer rests on a Claude Code session, it reads
  `~/.claude/statusline/<session>.json`, the copy `tools/statusline-tee.js` keeps of
  what Claude Code hands its status line, and shows the model, effort, cost, context
  and limits from it. For where auto-compact sets in it reads `autoCompactWindow` from
  `~/.claude/settings.json`, and nothing else from that file.

## Uninstall

1. Point your layout's spaces block back at `spaces` (or another mod).
2. Delete `~/.config/herdr-app/mods/e9l-sidebar/`.
3. Remove the `cmd-shift-b` line from `~/.config/herdr-app/keys.json` if you
   added it.

## Credits

- **[Better Sidebar](https://github.com/munza/herdr-mods/tree/main/better-sidebar)**
  by Tawsif Aqib, Apache-2.0: the sidebar this mod is built on, taken at commit
  `35425e6`. Its tests ship here too, adapted to the changes.
- **[Herdr Desktop](https://github.com/herdrdev/herdr-app)**, Apache-2.0: the
  spaces, agents and menu mods Better Sidebar and the space menu adapt.
- **[Phosphor Icons](https://github.com/phosphor-icons/core)**, MIT: the icon
  set.

See [NOTICE](NOTICE) for the full attribution. Every file changed from Better
Sidebar says so in its header comment.

## Contributing

Issues and pull requests are welcome, especially reports from macOS and Linux.
Run the tests with:

```sh
node --test tests/*.test.cjs
```

[RECIPE.md](RECIPE.md) describes the mod so that another agent can rebuild it
from scratch; keep it in sync with the code.

## License

[Apache-2.0](LICENSE). The bundled Phosphor icons are
[MIT](mods/e9l-sidebar/phosphor/LICENSE.txt).
