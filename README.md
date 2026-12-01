# <img src="icon.svg" width="36" height="36" alt="" align="absmiddle"> Workspace Status

**A DeepSeek Harness plugin that gives each workspace folder its project's
favicon and colors it by what its sessions are doing.**

Workspace Status rolls the state of every session in a workspace into one
leading glyph in the sidebar: red while something waits on you, pulsing amber
while work runs, green while a finished session's completion is still unread.
When the workspace folder has a favicon, that image replaces the folder glyph
and the status becomes a ring around it. It reads the same statuses the session
rows already use, so there is no extra state to maintain.

![Illustrative dark-theme layout: the sidebar's workspace icon with a status ring and the three states](docs/preview.svg)

## What you get

- **Project favicon** — a `favicon.ico`, `favicon.svg`, or other common project
  icon replaces the folder glyph. The folder returns when a project has none.
- **Red** — a session waits for your approval, plan review, or answer.
- **Pulsing amber** — any session, or one of its direct subagents, is running.
- **Green** — a session finished while you were not looking; it clears once
  every finished session in that workspace has been opened.
- **Ungrouped sessions** — the bucket for sessions outside every workspace
  follows the same color rule.

The color is a ring around a favicon, or the folder glyph itself when a project
has no icon.

## How it finds a favicon

For each workspace it looks for a renderable image in this order:

1. The root: `favicon.ico`, `favicon.png`, `favicon.svg`, `favicon.webp`,
   `favicon.jpg`, `favicon.jpeg`, `favicon.gif`, then `apple-touch-icon.png`,
   then `icon.*`, then `logo.*`.
2. The same names in `public/`, `static/`, `app/`, `src/`, `assets/`, and
   `www/`.

A real favicon anywhere outranks a launcher icon or logo, and the root outranks
a subdirectory. The first file that is at most 256 KiB and carries the image
signature for its extension is used, and the browser then confirms that it
decodes. A corrupt or oversized root favicon falls through to the next
candidate, including one in a nested directory. Reads go through the shipped
Workspace file service, so nothing is executed and no new endpoint is opened.

Icons are read once when a workspace first appears and are cached for the page.
Reload the window, or turn the favicon switch off and on, to pick up a new or
changed icon; the plugin does not poll the filesystem. Directories are
inspected one level deep, so a monorepo's nested app folder gets its icon when
that folder is itself the workspace.

## How it decides the colors

Each workspace resolves to the busiest state among its visible sessions, with
**red → amber → green** precedence. Amber covers both a running parent and its
running direct subagents, so a session waiting on subagents stays busy until
they finish. Green is the same unread-completion reminder the session rows
show; opening a session acknowledges it, and the ring clears when the last
unread session in that workspace is opened.

Archived, blank, and subagent conversations do not speak for a workspace.
Subagent work reaches its parent through the running child count — the same
direct children the header subagent dropdown lists. External tasks in the
catalog never count as running. Busy pulses are suppressed under
`prefers-reduced-motion`.

## Settings

**Settings → General → Workspace Status** holds two switches, both on by
default:

- **Show status colors** — the red, amber, and green rollup.
- **Show project favicons** — replace the folder glyph with the workspace's
  favicon. Turning it off and on again re-reads every workspace.

## Technical notes

- **Host coupling:** DSH does not yet expose a slot for decorating a workspace
  header row, so the layer paints the shipped leading glyph through
  `data-row-key="workspace:<id>"`, and reads the shipped `folderActive` class
  token to keep the blue active-workspace ring. If that markup changes, the
  layer stops painting and folders return to their normal colors; a renamed
  class token only costs the blue ring. Nothing else breaks.
- **One source of truth:** the rollup reads the shipped Session status and
  Workspace snapshots; `completionUnread` is the same green reminder the
  session rows use, and main-view retention acknowledges it.
- **Favicon reads:** the shipped Workspace file service
  (`remote.workspaceFiles`) supplies directory listings and bounded byte reads.
  The plugin reads at most 256 KiB per candidate, checks the image signature,
  and drops the image if the browser cannot decode it. Listing uses a session
  that belongs to the workspace; a workspace with no sessions uses a short
  ordered probe of absolute paths instead. A session that cannot authorize the
  read is skipped for the next one, so a favicon appears only while at least
  one usable session exists.
- **Theme-native colors:** the ring uses the theme's own error, warning, and
  success tokens, so light and dark themes both work. The existing glyph stays
  in the DOM, so the hover swap to the expand chevron and the open/closed shape
  keep working when no favicon is shown.
- **Limits:** an approval requested inside a subagent's own conversation shows
  amber (the parent is busy) rather than red; only a workspace session's own
  pending approval or question is red. A newly saved or changed favicon needs a
  reload (or turning the favicon switch off and on); the plugin does not poll
  the filesystem. A file larger than 256 KiB is ignored.

## Install

1. In DSH, open **Plugins → Add plugin**.
2. Enter `https://github.com/awychoi/dsh-workspace-status`, or the absolute path
   to a local checkout.
3. Enable the bundle. The sidebar's workspace icons pick up each project's
   favicon and recolor as sessions run, finish, or wait for you.

## Uninstall

Remove **Workspace Status** from DSH's plugin list and restart DSH. The workspace
glyphs return to their normal appearance, and the switches remain in
`localStorage` only.

## License

MIT. Copyright © 2026 awychoi.

Not affiliated with DeepSeek.
