# PaperDesk

An infinite, borderless desk for dumping thoughts, files, voice memos, web snapshots and tasks. It is one installable web app (PWA) for desktop and mobile, works offline, and can sync between your devices through your own Google Drive or OneDrive. There are no PaperDesk accounts and no server of ours in between.

![The desk: notes of every kind on an endless sheet of paper, linked by lines](docs/screenshots/desk.png)

| Board | Dark slate theme | Phone |
| --- | --- | --- |
| ![The same notes as cards on the Board in Inbox, To do, Doing and Done](docs/screenshots/kanban.png) | ![The desk in the dark theme](docs/screenshots/dark.png) | ![PaperDesk on a phone](docs/screenshots/phone.png) |

The screenshots show the example desk a fresh copy starts with; `node tools/screenshots.mjs` takes them again (with the local server running).

## Get started

1. Open **https://paperdesk-app.vercel.app/** (or run it locally, see the end of this file). If you used the old address, `691144.github.io/paperdesk`, open it once and click **Move my desks** in the banner (see [Moving from the old address](#moving-from-the-old-address)).
2. Install it:
   - **Windows / Mac / Linux (Edge or Chrome):** click the install icon in the address bar, or **… → Install as an app…** in the top bar.
   - **Android (Chrome):** menu → **Install app** / **Add to Home screen**.
   - **iPhone / iPad (Safari):** Share → **Add to Home Screen**.
3. To sync: click the cloud button in the top bar → pick **Google Drive** or **OneDrive** → **Connect**, and approve once. Do the same on each device with the same account.

## How sync works

- Every device keeps its own full copy and works offline.
- Sync runs about 2 seconds after a change, when the app opens or comes back to the front, every 45 seconds while it is open, and when the connection returns.
- Changes merge note by note and field by field: moving a note on one device and renaming it on another keeps both changes. If the **same text** was changed on two devices before they synced, the newer edit wins and the other version is kept as a **Conflict copy** note. An edit beats a delete.
- Saving uses the drive's "only if unchanged since I read it" check, so two devices saving at once re-merge instead of overwriting each other.
- Files stored: `paperdesk-sync.json`, plus one file per attachment (images, audio, PDFs), in Google Drive's hidden app-data folder or `Apps/PaperDesk` in OneDrive. PaperDesk cannot see anything else in your drive.
- Safety: once a day the app keeps a copy of your desks (30 days kept), restorable from the Sync dialog with **Restore**. If a sync would remove more than a fifth of your notes (and at least 10), it pauses and asks you first. Deleting notes on this device never triggers the pause.
- Google's sign-in lasts an hour, and Google lets a web app renew it only by visiting Google. When PaperDesk starts with an expired sign-in it renews it straight away (the page goes to Google and back). While you work it never reloads for this: a few minutes before the hour is up the cloud button shows **Renew sign-in**, and one click renews it in a small window that closes by itself. If the window can't open (or, in an app installed on an iPhone, doesn't come back), **Sign in on this page** in the Sync dialog does it in the page. Microsoft's sign-in renews in the background for about a day.
- Undo history is cleared when changes from another device arrive, so undo can't remove them by accident.
- On each device the workspace is saved in the browser's database (IndexedDB), which has far more room than the older localStorage (existing data moves over by itself on first launch). PaperDesk asks the browser to keep it stored persistently; if a save ever fails, a red banner says so and offers **Files & backup**.
- Columns, frames and card order merge like everything else: two columns added on two devices are both kept, and renaming one column while moving another frame keeps both changes.
- **Clocks:** "newer wins" does not trust each device's clock alone. A change is stamped with the later of this device's clock and the newest change it has already synced, so an edit made after a sync always beats what was synced before it, even if this device's clock runs behind. If another device's clock is more than 5 minutes ahead, a notice says so once.
- **iPhone note:** Apple handles sign-in pages unreliably in home-screen apps. If connecting fails there, use PaperDesk in a Safari tab.

Privacy details: [web/privacy.html](web/privacy.html).

## Send to other apps

Select notes (or none, for the whole desk) and press **S**, the paper-plane button on a note, **Send to…** on the selection bar, or right-click → *Send to an app…*. A guided dialog lists 55+ destinations and, for each, the ways that tool accepts new items, best first:

| Route | How it works | Examples |
| --- | --- | --- |
| **Automatic** | PaperDesk creates the items through the tool's API, straight from your device | OneNote, Microsoft To Do, Planner (work accounts), Google Tasks, Google Docs, Todoist, Trello, Notion, Asana, Linear, GitHub, GitLab, Airtable, Slack, Discord, ntfy, Raindrop; ClickUp and monday.com in beta |
| **Opens the app** | An app link that creates the note | Obsidian, Bear, Things, Drafts, OmniFocus, Apple Shortcuts |
| **By email** | The tool's inbound address | OneNote, Evernote, Trello, Asana, any address |
| **Import a file** | A file in the tool's own import format | Markdown, Markdown folder (.zip), HTML, PDF, CSV (generic, Asana, Jira, ClickUp, monday, Notion, Todoist template, your own columns), Evernote .enex, calendar .ics, outline .opml, JSON |
| **Copy & paste** | Formatted text, Markdown, one line per task, table rows or OPML | Apple Notes, Keep, Reminders, Word, Excel, anything |
| **Save into a folder** | Markdown files written into a folder (Chrome/Edge desktop) | Obsidian vault, Logseq, a synced folder |
| **Web address** | The PaperDesk Send JSON, or your own template, posted to a webhook | Zapier, Make, n8n, Power Automate, IFTTT, Pipedream, Teams, Jira automation, your own API |

Microsoft and Google destinations ask for an extra permission the first time (OneNote: create pages; To Do / Planner: tasks; Google Tasks: tasks; Google Docs: files PaperDesk creates). Other tools use a token you paste once; tokens and saved destinations stay on that device and can be exported under *Export / import setups*.

**Your own tool:** choose *Your own tool…* and describe how it accepts items: a web address (with method, headers and an optional body template), a link or app address template, an email address, a CSV with your columns, a JSON or Markdown file, or a folder. Templates use `{{title}}`, `{{text}}`, `{{markdown}}`, `{{html}}`, `{{tasks_md}}`, `{{due}}`, `{{tags}}`, `{{url}}`, `{{item}}`, `{{items}}` and more, with filters `|url`, `|json`, `|html`, `|upper`, `|lower`, `|trim`, `|first:N`.

**PaperDesk Send format (v1)**, posted by webhooks and saved by the JSON file:

```json
{
  "format": "paperdesk-send", "version": 1, "exportedAt": "2026-11-11T09:00:00.000Z",
  "source": { "app": "PaperDesk", "desk": "Main desk" },
  "items": [{
    "id": "n_abc", "type": "checklist", "typeLabel": "Checklist", "title": "Launch",
    "text": "", "url": "", "tasks": [{ "title": "Ship it", "done": false }],
    "due": "2026-11-12T09:30", "dueDate": "2026-11-12", "dueTime": "09:30", "location": "",
    "tags": ["Urgent"], "priority": "high", "done": false, "desk": "Main desk",
    "created": "2026-11-10T08:00:00.000Z",
    "attachments": [{ "name": "Sketch (ink).png", "mime": "image/png", "dataUrl": "data:image/png;base64,…" }]
  }]
}
```

Drawings on notes are sent as pictures; voice memos and files as attachments where the route supports them.

**Default destination:** tick *Make this my default destination* (or press **Make this my default** after a send, or the star next to a saved destination). From then on, **S** and the paper-plane button go straight to it with one **Send** button; tick *Send right away* to skip even that (the dialog only opens if something needs attention). **Shift+S**, or *Choose another app*, always shows the full list.

## Markdown and note links

Text notes are written as Markdown and shown formatted on the card and in Quick Look (a preview sits under the text box). Supported: headings, **bold**, *italic*, ~~strike~~, `code`, fenced code, lists, `- [ ]` / `- [x]` checkboxes, quotes, `---`, and `[text](https://…)` links. Raw HTML is shown as text, never run.

- **`[[Note title]]`** links to another note, across all desks. Type `[[` to pick a title from a list. A link to a title that doesn't exist yet is drawn dashed.
- **Backlinks**: the Info panel of Quick Look lists the notes that link to this one, and *unlinked mentions* of its title, each with a **Link** button.
- **Renames keep links**: when you rename a note, every `[[old title]]` in every desk becomes `[[new title]]`.

## Five views of the same notes

Every desk can be seen in five ways, picked in the top bar or with `1`–`5`: **Canvas**, **Board**, **Calendar**, **Grid** and **List**. They are views of the same notes, not copies: a note's column, order, done state, due date, priority and tags are fields of the note, so they sync, search and send like everything else, and every view uses the same words and the same menus.

- **Filter** (one menu, with a branch each for Type, Badge, Column, Priority, Due date and Desks, plus *Hide done notes*) applies to every view. Each active filter shows as a chip under the top bar; click its × to remove it, or *Clear all*.
- **View** holds what changes how the current view draws the notes: *Group by*, *Sort*, *Card size*, *Equal heights*, *Details*, the calendar's *Columns*, the canvas's *Arrange* and frames, and **Saved views**. It only lists what applies to the view you are in.
- **Right-click** a note anywhere (canvas, board, calendar, grid, list) for the same note menu: open, Quick look, expand, mark done, due date, priority, tags, badges, move to a column or desk, link, style, AI, send, duplicate, delete. Right-click a column's title (on the board or a frame on the canvas) for the same column menu.

### Canvas
The paper: place, size and draw. **View → Arrange → In a grid** lines the notes up (undo with `Ctrl/⌘ Z`). Columns can be **shown as frames** (`G`, or **View → Show columns as frames**): a frame behind the notes of each column, like desktop "fences". Drag a note into a frame to put it in that column, or out of every frame to send it back to the Inbox; double-click inside a frame to write a note in that column. Drag a frame's header onto another frame to reorder the columns, or anywhere else to place it freely; drag a corner to resize it. **View → Frames**:
  - **All the same size**: a grid of frames of one size.
  - **Fit to their notes**: frames share a width, and each is as tall as its notes need, packed like masonry.
  - **Free**: place and resize frames yourself; each frame can still grow to fit its notes.

  Moving a frame freely or resizing one switches to *Free*. Pinned notes stay where they are and the frames make room around them. A note in a column shows a small column chip; click it to move the note. `[` and `]` move the selected notes one column left or right.

### Board
Lanes of cards (`2`, or `K`, which goes back to the previous view when pressed again). By default the lanes are the desk's columns, with an **Inbox** for notes in no column. **View → Group by** turns them into a lane per tag, priority, due date (Overdue, Today, Tomorrow, This week, Later, No date), type or badge. Type in a lane's box and press Enter to add a card there (`#words` become tags, a lone web address becomes a link note); the `…` next to the box adds any other note type, including files. Dragging a card to another lane sets that lane's value: its column, tag, priority, due date or badge. Columns can be dragged to reorder them; each can collapse, change colour, be renamed, sorted by due date, or marked all done.

**Cards show what the note is:** a picture, the ink, a mini chart, a waveform with a play button, the first page of a PDF, a progress bar and the first items of a checklist, the date of an event. Click a card to open it in Quick Look, where an extra **Task** section sets the column, done, due date and time, and tags. **View → Card size** (small, medium, large) is shared by the Board, the Calendar and the Grid.

### Calendar
The same lanes, one per **day**, **week** or **month** (`3`; **Days / Weeks / Months** above the lanes, or **View → Columns**), with ‹ **Today** › to page through time. Before the first lane, **Overdue** (or **Earlier** when you page ahead), after the last one **Later**, and **No date** at the end; Overdue and Later show only when they hold something. Drag a card onto another lane to reschedule it (a date already inside that week or month is kept), or onto **No date** to clear it. Type in a lane's box to add a note due that day. With **Filter → Desks → All desks** it shows every desk.

### Grid
The same rich cards as the board, in a grid (`4`). **View → Equal heights** off lets each card be as tall as it needs (masonry). Group by and Sort make sections.

### List
On a computer, an explorer in three panes (`5`):
- a **tree** with All notes, each desk with its Inbox and columns, every tag and every cluster;
- the **notes** of the branch you picked, as compact rows or, with **View → Details**, an editable table (due date, priority, column, tags);
- the **note** itself, editable, with its info, without covering the list.

Up and Down move through the notes, Enter goes to the note, Space opens Quick Look and double-click expands. Drag a note onto a desk, column or tag in the tree to move or tag it. Drag the lines between the panes to resize them. On a phone the List view is a simple list.

### Tasks
- **Checklist items** can have a due date and time, tags and one level of subtasks (the `…` on an item; Enter in a subtask adds the next one). Ticking every subtask ticks the item. Drag an item by its grip to reorder it, or out of the note onto the paper to **make it a note** (*Make it a note* is also in the item menu, in every view). Tags on items count in the Tags views and in search.
- **Moving a note to another desk** keeps its column when that desk has a column with the same name.

### Import from IzzyTasks

In IzzyTasks, export a board (it saves a `.json` file). In PaperDesk open **… → Sync and backup… → Files & backup… → Import IzzyTasks board…** and pick the file (several at once is fine). Each board becomes a new desk with the same columns, shown as frames:

- tasks become cards, with their description, tags, done state, due date and time, and highlight colour;
- a task with subtasks becomes a checklist; deeper levels of subtasks become the items' subtasks;
- picture and document attachments become picture and file cards next to the task, linked to it.

## Search operators

The search box understands operators next to ordinary words, for example `meeting tag:work due:<7d -is:done`. Put `-` in front of an operator to exclude, and quotes around values with spaces (`tag:"my tag"`).

| Operator | Matches |
|---|---|
| `type:` | note type, by id or label (`type:checklist`, `type:voice`) |
| `tag:` | a note tag or a checklist item tag |
| `desk:` | part of the desk name |
| `col:` | part of a column name (`col:inbox` for notes in no column) |
| `priority:` | `high`, `medium` or `low` |
| `due:` | `today`, `tomorrow`, `overdue`, `week`, `none`, `any`, `<7d` (within 7 days), `>3d` (more than 3 days away), or a date `2026-03-12` |
| `is:` | `done`, `open`, `late`, `recurring` |
| `has:` | `due`, `tags`, `priority`, `link`, `audio`, `image`, `tasks` |

Search looks at the desk you are on. To search every desk, pick **Filter → Desks → All desks**.

## Group by, sort and saved views

- **Group by** (View menu): none, column, tag, priority, due date, type, badge, or desk. On the Board the groups are its lanes; in the Grid and the List they are sections. Groups keep their own order (Overdue before Later, desks and columns as on the tabs); the sort orders the notes inside each group.
- **Sort** (Grid and List): newest, oldest, recently edited, title A–Z or Z–A, due soonest, priority, or column.
- **Desks** (Filter menu): this desk, or all desks. Each card or row then shows its desk.

In the List's details table you can edit **due date, priority, column and tags** right in the table. The choices are remembered on this device.

**Saved views** (View → Saved views) keep the current setup under a name and apply it later with one click: the view (Canvas, Board, Calendar, Grid, List), the search text, the filters, the grouping, sort and card size. Applying one changes the desk you are on. Saved views are kept on this device and are not synced.

## Badges, tags and one set of fields

Badges are a quick way to set things that are stored once, on the note:

- **Urgent** is priority High, **Verified** is Done (and moves the card to the Done column), and the other labels (Raised, Deadline, Review, Follow up, Question, Flagged, Significant) are ordinary tags (`raised`, `deadline`, `review`, `follow-up`, `question`, `flagged`, `significant`) that keep their icon and colour. So the badge filter, `tag:` search, the board's tag lanes, the Details list and Send all see the same thing.
- **Star**, **Pin** and **Circle** stay as flags on the note.
- Calendar, invitation and reminder notes keep their own editors, but their date and time also show up as the note's due date, so the Calendar view, search and Send include them, and moving one anywhere moves it everywhere.
- Files you add (pictures, PDFs, voice memos) are saved once on this device, not copied into every undo step.

## Priority, repeats and due dates

Notes and checklist items can have a **priority** (High, Medium, Low), a **due date** and a **repeat**. Use the right-click menu or an item's ⋯ menu:

- **Move to tomorrow** sets the due date to tomorrow.
- **Priority** shows a small chip on the card or item.
- **Repeat…** takes `daily`, `weekly`, `monthly`, or a number of days (`3` means every 3 days). Clear it to stop. When a recurring note or item is ticked, it opens again on its next date. It is the same item, not a copy. Monthly keeps the day, and shortens it in short months (Jan 31 → Feb 28).

Due dates are coloured by urgency: **late** in red, **today**, and **soon** (tomorrow or the day after) in amber.

## Documents and Focus mode

For longer writing, press **W**: with a text note selected it opens that note in **Focus mode**, a quiet full-screen page; with nothing selected it starts a new document. It is also in a note's right-click menu (*Focus mode*), its sparkle menu, and as **Document** in the phone Add sheet. You get the title, a wide text column, a live word count and reading time, **Write / Preview** (Markdown, with `[[Note links]]`), a serif font option, **Ctrl/Cmd+B** and **+I**, and the `[[` note picker. Changes save as you type and undo as one step. **Esc** or **Back** returns to the desk.

## Shortcuts and sharing into PaperDesk (phone)

Long-press the installed app icon for shortcuts: New Text Note, Voice Memo, Checklist, Reminder, **Dictate a Note** and **Take a Photo**.

On Android, once PaperDesk is installed it appears in the system **Share** sheet. Share a link, some text, a picture, a PDF, an audio clip or a text file and it lands on the desk you were last on: links become link notes, text becomes a text note (first line is the title), files become file or picture notes. The share goes through the service worker (`sw.js`) and is turned into notes by `launch.js`. iOS does not support share targets, so there use the Paste or Add files buttons.

On a phone, the big **+** button opens a capture sheet instead of the small Add menu: Note, Document, Dictate, Voice memo, Photo, Task, Paste (a copied link becomes a link note, other text a text note), Files, and More… for the full menu. Wider screens are unchanged (`capture.js`).

## Look: desk themes, note styles and colours

**… → Desk style…** in the top bar (or a note's *Style* button, or right-click → *Style…*) opens **Style**:

- **Desk themes** (per desk): paper, grid, wood, leather, cork, chalkboard, glass, linen, blueprint.
- **Note styles**: classic, sticky (post-it with a curl), lined, kraft, glass; and eight colours. Notes are opaque with a shadow; the tilt only shows while you move one.
- **Fit the note to its content**: the note grows and shrinks as you type (text, checklists, reminders, links). Dragging a resize handle turns it off for that note.
- Apply to **selected notes**, **all notes on the desk**, or set the **default for new notes** (kept on this device).

## AI on this device

Press **A** (or the sparkle button in the top bar) for the AI panel, **D** to dictate a note, or use the sparkle button on a note for actions on that note. Everything runs in the browser on your own device: notes, recordings and prompts are never sent anywhere, unless you turn on the optional cloud model (below). The first time, choose models under **Models & settings**; each downloads once from Hugging Face, is stored in the browser, and then works offline. The AI code itself is part of the app.

| Feature | Model | Download |
| --- | --- | --- |
| **Speech to text**: live transcript while recording a voice memo or dictating, *Transcribe* for existing voice memos, and in Quick Look a transcript with times (tap a sentence to hear it) | Whisper large-v3 turbo (best for English, Greek and ~95 more languages); a compact version for phones; Whisper small for browsers without WebGPU | 1.6 GB / 565 MB / 250 MB |
| **Writing and making**: summarize, improve, shorten, fix spelling, translate (English, Greek), continue, suggest a title, turn into a checklist, break tasks into steps, find dates → reminders and events, chart from a note, diagram from a note; for the desk or selection: summary, open tasks, dates, ask a question; **Create** from a description: note, checklist, chart, diagram, drawing, 3D model, reminders | Qwen 3.5 (0.8B, 2B or 4B), run with WebLLM | 447 MB / 1.1 GB / 2.4 GB |
| **Pictures**: a 512 × 512 picture from a description, with new variations | SD-Turbo, run with ONNX Runtime (Stability AI non-commercial licence: personal use) | 2.5 GB |

- **New note types:** *Chart* (bar, horizontal bar, line, area, pie, doughnut; edit the type and numbers in Quick Look, or paste rows from a spreadsheet), *Sketch* (diagrams and drawings made of shapes; *Draw on the paper* turns one into ordinary ink you can erase or add to), *Picture* and *3D model* (turn it in 3D, download a `.glb`, or use the current view as its picture). Charts and sketches are sent to other apps as pictures, with a chart's numbers in the text.
- **3D:** common objects (chair, table, desk lamp, tree, house, mug, car, bookshelf, bed, rocket; in English or Greek) appear instantly as ready-made shapes in the colours you name; *Design it with AI instead*, or any other object, asks the language model. Small models make simple 3D shapes; the 4B model does noticeably better.
- **Speed (measured on an Intel Iris Xe laptop GPU):** Whisper turbo transcribes at about real time; the 2B model writes a checklist in about 15 seconds and a diagram or 3D design in about a minute; a picture takes about 10 seconds once loaded. Dedicated GPUs and Apple silicon are several times faster. Choose a smaller model in Models & settings if a device is slow. Long notes, such as transcripts, are processed in parts, and a request that stalls the graphics chip is cancelled instead of hanging.
- **Storage:** models are kept in the browser's private storage for this site. PaperDesk checks there is room before a download and says how much is free; delete models you don't use in Models & settings.
- **Languages:** Whisper chooses between the languages you tick (English and Greek by default) for each recording, or detects any language. Writing help answers in the language of your note.
- **Privacy:** the browser's own speech recognition is not used (in Chrome it sends audio to Google). Recordings are transcribed on the device; nothing is uploaded.
- **Task planning** (from IzzyTasks), on any card or note's AI menu: *Generate subtasks*, *How-to guide* (a short list of actions) and *Task results* (a draft, examples or a template that does the task). On a checklist item's `…` menu: *Generate subtasks* and *Task results*. On the Board: **From a goal** turns a goal into a new column of notes, and a column's menu has *Suggest more notes (AI)…*.

### Claude (optional cloud model)

**Models & settings → Cloud model** lets the text features (writing help, checklists, charts, diagrams, task planning, questions about the desk) use Claude instead of the on-device model: tick *Use Claude for text* and paste your own Anthropic API key (from the Claude Console). Choose Claude Opus 5.5 (the default), Sonnet 5.5 or Haiku 5.5, and an effort level (*Low* is fastest). *Test the key* checks it. When it is on, the text of the note or desk for each request goes to Anthropic; speech to text and pictures stay on the device. The key is kept in this browser only: it is not synced and not in backups. The official Anthropic library is part of the app (bundled in `web/vendor`). Opus and Sonnet requests turn on Anthropic's server-side fallback, so a request one model declines can be answered by a suitable fallback model in the same call.


### Other cloud providers

In **Models & settings → Cloud model**, *Provider* also offers **OpenAI-compatible**: OpenAI, OpenRouter, or a model running on your own computer (Ollama at `http://localhost:11434/v1`, LM Studio at `http://localhost:1234/v1`). Enter the address, the model name and, for hosted services, your API key. A local model needs no key and sends nothing off the computer. Ollama needs `OLLAMA_ORIGINS` to allow this page's address before the browser may call it.

### Ask my notes

**A → Ask a question** searches **all desks** by default (untick the box for this desk only; select two or more notes to use just those). PaperDesk picks the eight most relevant notes with a word-ranking search (accents ignored, Greek and English both work), reads them, and answers. The answer lists the notes it used; click one to open it.

## Search inside PDFs and pictures

The text inside a PDF is read automatically a moment after you add it, so search, *Ask my notes* and the AI actions find it. For a picture or a scanned PDF, open the note's sparkle menu and choose **Read text (OCR)** (first 10 pages of a PDF); *Show extracted text…* lets you see or forget it. Reading happens on your device, and the reader code and language data (English, Greek, German, French, Spanish, Italian) are part of the app. Files over 4.5 MB are kept only for the current session, as before.

## One-time setup for whoever hosts PaperDesk

Sync needs one public client ID from Google and one from Microsoft. They are not secrets. Put them in [web/config.js](web/config.js). Until then, people can paste their own IDs under **Sync → Use your own client ID**.

The examples use the published address `https://paperdesk-app.vercel.app/`; add `http://localhost:8080/` too for local testing. Keep the old `https://691144.github.io/paperdesk/` entries for a while, so people can still sync there before they move.

**Google Drive** ([Google Cloud Console](https://console.cloud.google.com/))
1. Create a project, then **APIs & Services → Library → Google Drive API → Enable**.
2. **Google Auth Platform → Branding:** app name *PaperDesk*, support email, home page `https://paperdesk-app.vercel.app/`, privacy policy `https://paperdesk-app.vercel.app/privacy.html`.
3. **Audience:** *External*. While it says *Testing*, only the accounts you add as test users can connect (up to 100). Choose **Publish app** to open it to everyone; the only permission used is `drive.appdata`, which Google does not treat as sensitive.
4. **Data access → Add scopes:** `https://www.googleapis.com/auth/drive.appdata`.
5. **Clients → Create client → Web application.** Authorized JavaScript origins: `https://paperdesk-app.vercel.app` and `http://localhost:8080`. Authorized redirect URIs: `https://paperdesk-app.vercel.app/` and `http://localhost:8080/`.
6. Copy the client ID into `googleClientId` in `web/config.js`.

**OneDrive** ([Microsoft Entra admin center](https://entra.microsoft.com/) → App registrations; a free Azure account works if you only have a personal Microsoft account)
1. **New registration:** name *PaperDesk*; supported account types **Accounts in any organizational directory and personal Microsoft accounts**; redirect URI platform **Single-page application (SPA)**: `https://paperdesk-app.vercel.app/`.
2. **Authentication:** add a second SPA redirect URI `http://localhost:8080/`.
3. **API permissions → Add → Microsoft Graph → Delegated:** `Files.ReadWrite.AppFolder`, `offline_access`, `openid`, `profile`.
4. Copy the **Application (client) ID** into `microsoftClientId` in `web/config.js`.
5. Optional: complete *publisher verification* to remove the "unverified" label people see when approving.

Push the change and the site updates in a minute or two (see [Hosting](#hosting)).

## What's where

| Path | What it does |
| --- | --- |
| `web/index.html` | The page: top bar, canvas, dialogs and icons |
| `web/boot.js` | Opens the browser database (IndexedDB), moves old data out of localStorage, then loads the scripts in order |
| `web/app.js`, `app.css` | The app: desks, notes, links, badges, ink, views, keyboard shortcuts, saving |
| `web/columns-core.js` | Columns, card order (fractional ranks), tags and frame layout: Even, Mosaic, packing (no browser APIs; tested in Node) |
| `web/kanban.js`, `kanban.css` | The Board and Calendar views (lanes by column, tag, priority, due date, type, badge, or by day, week, month), the cards (also used by the Grid), column menus, quick add, column chips on the canvas, the Task section in Quick Look |
| `web/fences.js` | Columns shown as frames on the canvas: layouts, auto-fit, moving notes between columns by dragging |
| `web/tasks.js` | Checklist items with due dates, tags and subtasks; drag an item out to make a card |
| `web/ai-tasks.js` | Task planning with AI: subtasks, how-to guides, task results, a column from a goal, more cards |
| `web/izzy-import.js` | Imports an IzzyTasks board export into a new desk |
| `web/freeboard_features.js` / `.css` | Rich note types, voice recording, screen clips, reminders, files & backup dialog |
| `web/reminder-core.js` | When a reminder note rings (no browser APIs; tested in Node) |
| `web/markdown.js` | Markdown to safe HTML for cards and Quick Look (no browser APIs; tested in Node) |
| `web/notelinks.js`, `notelinks.css` | Markdown on cards, `[[Note title]]` links and the picker, backlinks, renaming |
| `web/search-core.js` | Search operators such as `tag:` `due:` `is:` `type:` (no browser APIs; tested in Node) |
| `web/search.js` | Connects the search box to the operators |
| `web/views.js`, `views.css` | The shared view settings (filters, group by, sort, card size, scope) and the editable details table |
| `web/viewbar.js` | The top bar's view switcher, Filter and View menus, filter chips, the More menu, and the `1`–`5` keys |
| `web/explorer.js`, `explorer.css` | The List view on a computer: tree, notes and note panes |
| `web/savedviews.js` | Saved views: a named view, filters, sort, grouping and scope |
| `web/plan-core.js` | Priority, repeats and due-date urgency rules (no browser APIs; tested in Node) |
| `web/planning.js`, `planning.css` | Priority, repeats and Move to tomorrow on notes and checklist items |
| `web/sync-core.js` | Three-way merge and the sync loop (no browser APIs; tested in Node) |
| `web/sync-cloud.js` | Google Drive and OneDrive sign-in and storage |
| `web/sync.js` | When to sync, applying changes, the Sync dialog and top-bar status |
| `web/send.js`, `send.css` | The Send to dialog: destinations, guided routes, saved destinations, your own tools |
| `web/send-catalog.js` | The destinations and the routes each one supports |
| `web/send-connectors.js` | Direct API connectors (Microsoft Graph, Google, Todoist, Trello, Notion, …) |
| `web/send-formats.js` | Markdown, HTML, CSV, ENEX, ICS, OPML, JSON, templates and zip (no browser APIs; tested in Node) |
| `web/look.js`, `look.css` | Desk themes, note styles and colours, auto-fit, defaults for new notes |
| `web/ai.js`, `ai.css` | AI: the panel, model manager, the optional Claude cloud model, note actions, dictation, charts, sketches, pictures and 3D notes |
| `web/ai-render.js` | Reading model output, charts as SVG, diagram layout, sketches as ink, 3D specs, audio splitting (no browser APIs; tested in Node) |
| `web/ai-asr-worker.js`, `ai-llm-worker.js`, `ai-image-worker.js` | Background threads for Whisper (transformers.js), the language model (WebLLM) and SD-Turbo (ONNX Runtime) |
| `web/ai-store.js` | Model files in the browser's private file system |
| `web/launch.js`, `capture.js`, `capture.css` | App shortcuts (Dictate, Camera), the Android share target, and the phone Add sheet |
| `web/kanban-phone.js`, `kanban-phone.css` | The Board on a phone: menus as bottom sheets and the column jump strip |
| `web/retrieve-core.js` | Word-ranking search that picks notes for "Ask my notes" (no browser APIs; tested in Node) |
| `web/doctext.js` | Reads text from PDFs and pictures (pdf.js, Tesseract OCR) so search finds it |
| `web/focus.js`, `focus.css` | Focus mode for writing long text notes |
| `web/config.js` | Public client IDs, the app's address and the old one it moved from |
| `web/move.js` | At the old address: the "PaperDesk has moved" banner and the hand-over of desks to the new one |
| `web/vendor/`, `web/fonts/` | Third-party libraries and the Geist fonts, copied by `tools/vendor.mjs`; `vendor/manifest.json` lists every file with its SHA-256 |
| `tools/screenshots.mjs`, `docs/screenshots/` | The README screenshots, taken with headless Edge or Chrome |
| `tools/device-checks.mjs` | Checks in a real browser engine that unit tests cannot make: touch, the sign-in window, the accessibility tree, permissions, the move, Trello (see below) |
| `tools/vendor.mjs` | Copies the libraries and fonts from npm at pinned versions (see [Third-party code](#third-party-code)) |
| `vercel.json` | Hosting: serves `web/`, runs the tests before each deploy, sends the security headers |
| `web/sw.js` | Offline support; app files load network-first so updates arrive on the next launch |
| `web/manifest.json` | Install details: name, icons, app shortcuts, share target |
| `web/privacy.html` | Privacy page |
| `tests/` | `node --test tests/*.test.js` |
| `.github/workflows/pages.yml` | Runs the tests and publishes `web/` to the old GitHub Pages address on every push to `main` (it shows the move banner) |
| `PaperDesk.vbs`, `PaperDesk_PWA.ps1`, `serve_pwa.ps1`, `*.bat` | Running the app locally from this folder (see below) |
| `_archive_flutter/` | The retired Flutter app (kept locally, not published) |

## Keyboard shortcuts

| Keys | Action |
| --- | --- |
| `V` `H` `T` `P` `E` `L` | Select · Pan · Text · Draw · Eraser · Link |
| `S` | Send the selected notes (or the desk) to another app, or straight to your default destination |
| `Shift S` | Send, always choosing the destination |
| `A` | AI panel: create, summarize, ask about the desk, models and settings |
| `D` | Dictate a note (speech to text on this device) |
| `B` | Badge tray |
| `1`–`5` | Canvas, Board, Calendar, Grid, List |
| `K` | Board view of the desk (`K` again goes back) |
| `G` | Show or hide columns as frames on the canvas |
| `[` `]` | Move the selected notes one column left or right |
| `W` | Write in Focus mode: the selected text note, or a new document if nothing is selected |
| `N` | Add anything |
| `Ctrl/⌘ K` | Search |
| `Ctrl/⌘ V` | Paste onto the desk (links become web snapshots) |
| `Ctrl/⌘ Z`, `Ctrl/⌘ Shift Z` | Undo, redo |
| `Space` | Quick Look the selected note (Space again closes; ← → browse; `I` toggles info) |
| `F` | Expand the selected note (`F` or `Esc` to go back) |
| `Ctrl/⌘ A` | Select every note on the desk |
| `Delete` | Delete the selected note or notes (undoable) |
| `Ctrl/⌘ +` `-` `0`, `Shift 1` | Zoom in, out, reset, fit all notes |
| `Esc` | Close Quick Look / back to desk / finish editing / back to Select |

Mouse and touch: the scroll wheel zooms around the cursor; drag on empty paper to draw a selection box around several notes (hold Shift to add to the selection; Shift-click toggles one note; drag any selected note to move them all; `Esc` clears); to pan, use the Pan tool, hold Alt while dragging, drag with the middle mouse button, or use one finger on touch screens; with the Draw tool pick pen, highlighter or a shape (line, arrow, rectangle, ellipse, triangle, diamond, star; hold Shift for straight lines and even shapes), a size and colour, and draw on the paper or on a note; the Eraser (E) splits strokes where it passes and removes shapes, and in *Ink and notes* mode also deletes the notes it touches (pinned notes are kept; Undo restores); double-click (or double-tap) paper to write; right-click or long-press paper to add at that spot; drag notes to move (snaps to 8 px); drag corners to resize; pinch to zoom on touch screens and trackpads.

## Develop and run locally

```bash
node --test tests/*.test.js
```

With the local server running (below), `node tools/device-checks.mjs` drives headless Edge or Chrome over the DevTools protocol, with nothing to install. It checks what unit tests cannot reach, each check in a browser of its own with an empty temporary profile:

- `touch`: the Board on a phone, with real touch events: swipes scroll, a long press drags, cards drop in columns, and the board scrolls at the edge.
- `signin`: renewing a Google sign-in in a small window, with Google played locally (no account needed).
- `a11y`: roles and names in the accessibility tree (menus, Board, Calendar, the List explorer, dialogs, the reminder alert, Focus mode), and no unnamed controls.
- `permissions`: a reminder notification through the service worker, a voice memo with the fake microphone, and the screen snipper with the fake screen picker.
- `move`: the hand-over from the old address, with two local addresses playing the two sites.
- `trello`: one request with a made-up key, to confirm Trello accepts the Authorization header from a web page.

Name checks to run only those (`node tools/device-checks.mjs a11y move`), give another address to test a deployment, and set `PD_SHOTS` to a folder to save screenshots. They do not replace checks on real phones, with screen readers, or with real accounts.

To run from this folder without the hosted site:

- Double-click `PaperDesk.vbs`. It starts a local server hidden (it stops by itself after 30 idle minutes) and opens `http://localhost:8080` in an app window of your normal Edge or Chrome profile, so it shares desks with the app if you installed it from that address. (Older versions used a private browser profile; run `PaperDesk_PWA.ps1 -LegacyProfile` to open it and export those desks with **Files & backup**.)
- Or run `Start_PaperDesk_PWA.bat` to start the server in a window. It listens on this PC only. `Install_PWA_Autostart.bat` starts it hidden at every sign-in.
- The server always uses port 8080 and does not move to another port if 8080 is busy: a different port is a different address, with its own empty desks, and sign-in would fail there. Problems are written to `%LOCALAPPDATA%\PaperDesk\server.log`.

Sign-in works locally at `http://localhost:8080/` once that address is registered as above. Data saved at a local address is separate from the hosted site's; move it with **Sync** or **Files & backup**.

### Trying it on a phone over Wi-Fi

`Start_PaperDesk_PWA.bat -Lan` (from a command prompt) also listens on your network and prints an address like `http://192.168.1.20:8080`; Windows may ask to allow it through the firewall. Browsers treat a plain `http://` address that is not `localhost` as **not secure**, so on the phone PaperDesk can only be looked at: it cannot be installed, cannot work offline (no service worker), cannot sync or sign in, and the microphone and camera may be blocked. For real use on a phone, open the published `https://` address instead. Anyone on the same network can reach the server while `-Lan` is on, so stop it when you are done.

## Hosting

PaperDesk is served by Vercel at **https://paperdesk-app.vercel.app/**, its own origin. (Browsers keep saved data per *origin*; at the old address, `https://691144.github.io`, every GitHub Pages project of that account shared PaperDesk's storage, including sign-in tokens and API keys.)

- `vercel.json` serves `web/` with no build; the build step runs the tests, so a failing test stops the deploy. It also sends the security policy as a header (the same as in `index.html`, plus `frame-ancestors 'none'`), `nosniff`, a referrer policy, a permissions policy, `no-cache` for `sw.js` and a one-year cache for `web/vendor/` (whose folders are named with exact versions). It must not send `Cross-Origin-Opener-Policy`: the move hand-over needs `window.opener`.
- The Vercel project `paperdesk` is connected to this GitHub repository: every push to `main` deploys to production, and other branches get preview addresses. Deploy by hand with `npx vercel deploy --prod`.
- A custom domain can be added later under the Vercel project's **Settings → Domains**; then add it to `appUrl` in `web/config.js` (moving the current one to `oldOrigins`), to the sign-in registrations above, and to `privacy.html`.

### Moving from the old address

The GitHub Pages site keeps running and shows a banner: **PaperDesk has moved**. **Move my desks** opens the new address, which receives all desks (files included) and asks before replacing what is there. The two windows talk only to each other: each accepts messages only from the other's exact origin, from the window it opened or was opened by, with a one-time code. If the new address opens without a link back (an installed app on a phone often opens links in another browser), the banner offers **Save desks to a file**, and the new address asks you to open that file. Sign-ins, API keys and AI models are not copied: sign in to sync and download models again at the new address. Installed apps need installing again from the new address.

## Third-party code

Everything the app runs is served with it; nothing loads from a CDN. `node tools/vendor.mjs` fetches each library from npm at an exact version (npm checks the registry's integrity hash), copies only the files the app uses into `web/vendor/<name>@<version>/` with their licences, minifies three.js and bundles the Anthropic SDK with esbuild, copies the Geist fonts into `web/fonts/`, and writes `web/vendor/manifest.json`. `tests/vendor.test.js` checks every file against the manifest and that no app file names a CDN. To update a library, change its version in `tools/vendor.mjs` and in the paths that use it, run the script and the tests, and check the feature in a browser.

| Library | Version | Used for |
| --- | --- | --- |
| three.js | 0.186.1 | 3D notes |
| pdf.js | 6.5.438 | Text in PDFs, OCR of scans |
| Tesseract.js (+ core, 6 languages) | 7.0.0 | Text in pictures (OCR) |
| transformers.js | 4.3.1 | Speech to text; the picture model's tokenizer |
| ONNX Runtime Web | 1.31.1, and the 1.31.0 dev build transformers.js carries | Pictures; speech to text |
| WebLLM | 0.2.86 | Writing help on the device |
| Anthropic SDK | 1.17.0 | The optional Claude connection |
| Geist, Geist Mono | 1.9.2 | Fonts |
