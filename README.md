# PlainTasks for Obsidian

An opinionated todo-list plugin for [Obsidian](https://obsidian.md), inspired by the beloved [PlainTasks](https://packagecontrol.io/packages/PlainTasks) plugin for SublimeText.

Manage your tasks directly inside your Markdown notes using plain-text symbols, keyboard shortcuts, and automatic archiving — all without leaving your vault.

---

## Features

| Feature | Description |
| --- | --- |
| **New task** | Insert a new pending task on the line below the cursor |
| **Toggle done** | Mark a task as completed (or undo it back to pending) |
| **Toggle cancelled** | Mark a task as cancelled (or undo it back to pending) |
| **Archive** | Move all done/cancelled tasks to a separate archive file |
| **Timestamps** | Automatically append `@done(…)` or `@cancelled(…)` with date and time |
| **Settings** | Configurable archive file name, date format, and timestamp toggle |

---

## Task format

PlainTasks uses three Unicode symbols to represent task states:

| Symbol | Meaning |
| --- | --- |
| `☐` | Pending task |
| `✔` | Completed task |
| `✘` | Cancelled task |

Example note:

```
☐ Buy groceries
☐ Write weekly report
✔ Call the dentist @done(2025-03-10 14:30)
✘ Book flight to Paris @cancelled(2025-03-09 09:00)
```

---

## Keyboard shortcuts

| Action | macOS | Windows / Linux |
| --- | --- | --- |
| New task | `Cmd + Enter` | `Ctrl + Enter` |
| Toggle done | `Cmd + D` | `Ctrl + D` |
| Toggle cancelled | `Cmd + Alt + C` | `Ctrl + Alt + C` |
| Archive tasks | `Cmd + Shift + A` | `Ctrl + Shift + A` |

> All shortcuts can be remapped in **Settings → Hotkeys**.

---

## Archiving tasks

When you run **Archive done and cancelled tasks** (`Cmd/Ctrl + Shift + A`), the plugin:

1. Scans the current note for all `✔` and `✘` lines.
2. Removes those lines from the current note.
3. Appends them to an archive file (default: `done.md`) located in the **same folder** as the source note.
4. Groups the archived tasks under a heading that includes the archive date and a link back to the source note.

**Example archive entry:**

```markdown
# Done

## Archived on 2025-03-10 (from [[My Tasks]])

✔ Call the dentist @done(2025-03-10 14:30)
✘ Book flight to Paris @cancelled(2025-03-09 09:00)
```

If the archive file does not exist, it is created automatically.

---

## Settings

Open **Settings → PlainTasks** to configure:

| Setting | Default | Description |
| --- | --- | --- |
| Archive file name | `done` | Name of the archive file (`.md` extension added automatically) |
| Append date when completing | `true` | Add `@done(…)` / `@cancelled(…)` timestamp on toggle |
| Date format | `YYYY-MM-DD HH:mm` | [Moment.js](https://momentjs.com/docs/#/displaying/format/) format for timestamps |

---

## Installation

### From the Community Plugin list (recommended)

1. Open Obsidian **Settings → Community plugins**.
2. Disable **Safe mode** if prompted.
3. Click **Browse** and search for **PlainTasks**.
4. Click **Install**, then **Enable**.

### Manual installation

1. Download `main.js`, `styles.css`, and `manifest.json` from the [latest release](../../releases/latest).
2. Copy them to `<your vault>/.obsidian/plugins/obsidian-plaintasks/`.
3. Reload Obsidian and enable the plugin under **Settings → Community plugins**.

---

## Development

```bash
# Clone the repository
git clone https://github.com/<your-username>/obsidian-plaintasks.git
cd obsidian-plaintasks

# Install dependencies
npm install

# Build (production)
npm run build

# Watch mode (development)
npm run dev
```

Copy the built files (`main.js`, `styles.css`, `manifest.json`) to your vault's plugin folder to test.

---

## License

[MIT](LICENSE)

---

## Acknowledgements

This plugin is inspired by [PlainTasks](https://github.com/aziz/PlainTasks) by [aziz](https://github.com/aziz) for SublimeText. All credit for the original concept goes to the PlainTasks contributors.
