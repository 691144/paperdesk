# PaperDesk UX review: one app, many views (7 December 2026)

Scope: the whole interface, judged strictly as a user. Sources: I used the live app at paperdesk-app.vercel.app on a 1366 px screen, plus an inventory of every label, menu and control in `web/` (file:line references are given where they help; they point at the code as it was before the changes).

**Status: implemented on 7 December 2026**, all seven phases, with the decisions recorded at the end. Section 8 lists what each phase changed.

## The problem in one paragraph

PaperDesk has one data model: desks hold notes, and a note can sit in a column and carry tags, badges, a due date and a priority. The interface does not show that model. It shows four views and three view-like dialogs (Agenda, Quick Look, Focus), and each one brings its own words, its own toolbar, its own card design and its own way to arrange things. The same object is called a *column* on the board, a *frame* on the canvas and a *fence* in the code. The word *group* means five different things. Grid cards are text only, while board and canvas cards are rich. The calendar is a pop-up, not a view. The note menu has about 35 items in mixed Title Case and sentence case. A user learns each view as if it were a separate app.

**Goal:** one vocabulary, one card, one toolbar, one menu structure, and every view a different way of drawing the same filtered, sorted, grouped set of notes.

## 1. The key idea: every view is "filter, sort, group, then draw"

| View | Draws the notes as… | "Group by" becomes… |
|---|---|---|
| **Canvas** | free positions on paper (ink, links, frames) | frames on the paper |
| **Board** | cards in columns | the columns |
| **Calendar** | cards in time columns (day, week or month) | fixed: due date |
| **Grid** | cards in a flowing grid | section headings |
| **List** (explorer) | rows, with a tree and a preview pane | tree branches |

If every view reads the same three settings (Filter, Sort, Group by) from one place, switching views keeps your filter, and each view only adds its own layout options. Today Kanban has its own separate "Group: Columns / Tags" setting (`kanban.js:222`, stored in `pd.kanban`), grid and list have another (`views.js:24`, stored in `pd.views`), and canvas has neither.

## 2. One vocabulary

| Use this word | Instead of | Notes |
|---|---|---|
| **Desk** | workspace, board (as a container), "Desk Menu", "Workspace Persistence" | The top-level container. "Save desk to file…" under a "File" heading |
| **Column** | frame, fence, lane, "column and frame" | One object (`board.columns[id]`). On the canvas it is drawn as a frame, but call it a column: "Show columns as frames". Rename the "Frames" button to **Columns** |
| **Note** | card, element, item (for whole notes) | Kanban's "Add a card", "N cards" and "Make it a card" become "Add a note", "N notes" and "Make it a note" |
| **Task** | checklist item, item | Lines inside a checklist |
| **Group by** | Group (dropdown), the Kanban "Group" seg | Only the view setting |
| **Cluster** | group, "Group canvas", "Linked cluster", "Auto-Generated Groups", "Link Notes into Group" | Notes joined by links. Frees "group" for Group by. The details-table "Group" column becomes "Cluster" |
| **Expand** | "Expand to canvas", "Expand to Full Canvas" | It maximises a note; "canvas" here clashes with the Canvas view |
| **Open** | "Open in app", "Open with {app}", "Open / Execute Note", "Launch Application" | One verb with the target as a hint: "Open · Web browser" |
| **Link** | "Link notes", "Link Notes into Group", "Start Interactive Link…", "Link to Note (Dialog)…", "Link to another note" | One command, **Link to…** (picks a note in a dialog; dragging from the link handle still works on the canvas) |
| **Style** | "Look", "Desk Theme and Note Look…", "Colour and Style…" | "Style…" for a note, "Desk style…" for the desk |
| **Done** / **Priority** | the Verified badge (secretly done), the Urgent badge (secretly high priority) | Keep one face each. Drop Verified and Urgent from the badge set, or show them as "Done" and "High priority" chips |
| **Arrange** | Tidy up, Undo tidy, "Tidy Up Notes in Grid", "Tidy the notes in this frame" | See section 4 |

Rules: **sentence case everywhere** ("Due date…", not "Due Date…"); the same name, icon and shortcut for an action in every place; and an ellipsis only when a dialog follows.

## 3. The views

### 3.1 Canvas: keep it, but stop it duplicating Grid

Question: *do we need the tidy canvas at all?* We need the canvas (free placement, ink, links and frames are what make PaperDesk a desk). We don't need **a tidy canvas**. "Tidy up" squeezes every note to 270×190 in a 5-wide grid (`app.js:2247`); it is a worse Grid view that also overwrites your layout. Once Grid shows the same rich cards (3.4), the reason for it is gone.

- Remove **Tidy up / Undo tidy** from the top bar. Replace it with **Arrange ▾** in the canvas view options, holding **Arrange in a grid**, **Arrange by column** (into frames) and **Arrange inside each frame**. Every one goes through normal undo, with a toast: *"Notes arranged. Undo"*. A state toggle whose label flips is what makes "Undo tidy" unclear, and with frames on the button already does something else and cannot be undone (`fences.js:459`).
- **Frames → "Show columns as frames"**, a checkbox in the canvas view options (shortcut G kept). The frame layout choices (Even, Mosaic, Free) are renamed so they no longer clash with Grid's: **Same size / Fit to notes / Free**.
- The tool rail (Select, Pan, Text, Draw, Eraser, Link, Badges) stays canvas-only, which is right.

### 3.2 Board (Kanban): the column view of anything

- Rename the button to **Board** (shortcut K kept, and it switches back to the previous view instead of always to Canvas).
- Replace the "Columns / Tags" seg with the shared **Group by**: Column (default; the only one where you can add and reorder columns), Tag, Priority, Type, Badge, Desk. Dragging between columns sets that property.
- Board gets the same Filter (type, badge, done) as every other view. "Hide done" becomes the shared **Show done** filter.
- Density (Compact / Normal / Rich) becomes the shared **Card size**, used by Grid and Calendar too. Width (Narrow / Normal / Wide) can live inside Card size: Small, Medium, Large set both.
- The canvas frame menu and the board column menu become one **column menu** with the same items and words. Today they differ ("Move left/right" vs "Move earlier/later", "Collapse" vs "Roll up", "Delete column…" vs "Delete column and frame…").

### 3.3 Calendar: a Board grouped by time

Today it is a pop-up opened from a top-bar icon (`agenda.js:209`), with an Agenda list and a Month grid, and nothing appears in the workspace.

Proposal: **Calendar becomes the fifth view**, drawn exactly like the Board:

- **Scale: Days · Weeks · Months.** Days shows 7 day columns (with Prev, Today and Next), Weeks shows a column per week across about 6 weeks, and Months shows a column per month across a quarter or a year.
- Two fixed columns: **Overdue** first and **No date** last. The latter is the calendar's Inbox, so you can drag undated notes onto a day.
- Dragging a note to a column sets its due date (keeping the time). The same Shift+Arrow keys as today.
- The same cards, Card size, Filter and Scope ("This desk / All desks"; the current Agenda is always all desks).
- The Agenda list is not lost: it is **List grouped by Due date**. Align the bucket names. Today Group by Due date says "Next two days" (`views.js:26`) and the Agenda says "Tomorrow / Next six days" (`plan-core.js:122`). Use one set: Overdue, Today, Tomorrow, This week, Later, No date, Done.
- Keep the month grid as an optional "Month grid" layout only if people miss it. The column calendar covers the same need and matches the Board.

### 3.4 Grid: one grid, rich cards

Question: *what is the real difference between Even and Gallery?* Gallery is Even with wider (300 px instead of 240 px) cards at a fixed height (`app.css:377-382`). From a user's seat the difference is card size, not a different way of working. Mosaic only changes whether cards keep a fixed height.

- Merge **Even, Gallery and Mosaic** into one Grid with two options: **Card size** (Small, Medium, Large; shared with Board and Calendar) and **Equal heights** (on = Even or Gallery, off = Mosaic).
- **Use the board card renderer in Grid.** Grid cards are text only today (`app.js:1174`), while Board cards show pictures, ink, charts, the audio player, tickable tasks and Markdown (`kanban.js:126-216`). One card component, drawn at three sizes, should serve Grid, Board, Calendar and the explorer's middle pane.
- Grid's Group by draws section headings (as today).

### 3.5 List → Explorer: three panes

Today: a flat table with no tree and no preview. Clicking a row opens the Quick Look pop-up.

Proposal, modelled on OneNote and File Explorer:

```
┌ Tree ────────────┬ Notes ─────────────────────┬ Note ──────────────────────┐
│ ▾ Main desk  16  │ Sort: Due ▾   ☐ Details    │ Launch day action items    │
│    Inbox      9  │ ▸ Launch day action items  │ ☐ Install PaperDesk …      │
│    To do      4  │   A web page to keep…      │ ☐ Drop a file onto …       │
│    Doing      2  │   Email to write           │ …the full editable note    │
│    Done       1  │   …                        │   (Quick Look's stage,     │
│ ▸ Side scratch 3 │                            │    with its info panel)    │
│ ▸ Tags           │                            │                            │
│ ▸ Clusters       │                            │                            │
│ ▸ Saved views    │                            │                            │
└──────────────────┴────────────────────────────┴────────────────────────────┘
```

- **Tree:** Desks, then their columns (Inbox first); below them Tags, Clusters and Saved views. Selecting a branch is the filter. The tree branches follow Group by (group by Tag, and the desk branches open into tags).
- **Notes pane:** compact rows by default. A **Details** toggle swaps to today's editable table (Due, Priority, Column, Tags…), so nothing is lost. Arrow keys move the selection.
- **Note pane:** the note itself, editable, using the existing Quick Look and expanded-note stage (`app.js:1203-1314`) with its info panel. Nothing pops up over the list.
- Drag rows onto tree branches to move notes between desks and columns.
- Panes can be resized and closed. On a phone they stack (tree → list → note) with a Back button, as the phone list already does.
- This also gives the app the "where am I" overview it lacks: desks, columns and clusters are visible in one place.

### 3.6 Quick Look, Expand and Focus

- **Quick Look** stays as the "peek" for Canvas, Board, Grid and Calendar (Space). In the explorer it is the right-hand pane.
- **Expand** (F) and **Focus mode** (W) are close cousins: both show one note full size. Make Focus mode the "Expand" of text notes (open a text note full size = Focus editor), so there is one "full size" command with the best editor for each type.

## 4. One view bar instead of five control sets

Today, Grid and List show up to seven controls (layout seg, Type, Badge, Column, Sort, Group, Scope). Board shows five different ones. Canvas shows none, plus Tidy and Frames in the top bar. The user's suggestion of one menu with branches is the right direction.

**Proposed bar, the same in every view:**

```
Main desk ▾   [Canvas│Board│Calendar│Grid│List]   ⌕ Search…   ⚲ Filter (2) ✕   ⚙ View ▾   16 notes
```

- **Filter (n)** opens one panel with sections Type, Badge, Column, Priority, Due, Done (show or hide), and Scope (this desk / all desks). Active filters show as removable chips under the bar, so you always see why notes are missing. The search box's `type:` and `tag:` operators and the canvas badge tray feed the same filter.
- **View ▾** opens one menu with branches:
  - **Group by ▸** (not on Canvas or Calendar)
  - **Sort ▸** (not on Canvas)
  - **Card size ▸** Small, Medium, Large
  - **Layout ▸**, which depends on the view: Grid: Equal heights; List: Details; Calendar: Days, Weeks or Months; Canvas: Show columns as frames, frame layout, Arrange ▸
  - separator, then **Save as view…** and the saved views. This removes the separate Saved views icon (`savedviews.js:86`). A saved view should also keep card size and frames, which it does not today (`savedviews.js:22`).
- **Every view remembers its own last layout.** Today leaving Grid and coming back resets to Even, and List always lands on Details (`app.js:762`).

## 5. Top bar: less on the bar, more in one menu

Today the bar has 19 controls: desk switch, desk tabs, cluster tabs, search, 4 view buttons, Tidy up, Frames, Install app, Look, AI, Agenda, Saved views, Sync, Theme.

- **Keep on the bar:** desk switch, search, view switcher, Filter, View, AI, Sync status.
- **Move to one "⋯" app menu:** Desk style (Look), Theme, Install app, Save to file / Open file / Export, Sync and backup settings, Move my desks.
- **Gone from the bar:** Tidy and Frames (now in View), Agenda (now the Calendar view), Saved views (now in View).
- **Cluster tabs** stop sitting next to desk tabs, where they look like desks. They live in the tree (explorer) and in the desk switch under a "Clusters" heading.

## 6. Context menus: one structure, short, the same everywhere

Today right-click is routed by a capture listener (`freeboard-menus.js:208-257`). Problems:

- The note menu has about 35 items. Canvas-only actions (Bring to front, Zoom to note, Pin, Start interactive link) also appear on board cards and grid rows.
- The background menu shows "Create Note on Canvas" and "Freehand Draw on Paper" in Grid and List.
- Right-clicking a frame or a column header opens the desk menu, not the column menu. The column menu opens only from "⋯".
- Labels mix Title Case with sentence case, and the same actions carry different names from the note action bar.

**Rules:** at most about 12 top-level rows, then submenus; the same order in every view; view-specific items only in one final section; right-click and "⋯" always open the same menu for the same thing.

**Note menu (every view):**

```
Open                      Enter      ← type-specific verb as hint: Play, Open PDF, Compose email…
Quick look                Space
Expand                    F
─────────
Mark done / Not done
Due date…                            ← includes Move to tomorrow and Repeat
Priority             ▸
Tags…
Badges               ▸
Move to              ▸    column ▸ / desk ▸
─────────
Link to…                  L
Style…
AI                   ▸
Send to app…              S
─────────
[view section]            Canvas: Bring to front · Pin in place · Zoom to note
                          Board/Grid/List: (none)
─────────
Duplicate
Delete                    Del
```

**Background menu:** Add ▸ (the one Add menu, below), Paste, Select all; then the view section (Canvas: Draw, Arrange ▸, Zoom to fit, Overview map; Board: Add column); then Desk ▸ (Rename, Desk style, Save to file, Export). View switching leaves this menu; it is already the view switcher.

**Column menu** (right-click a frame or column header, or "⋯"): Rename…, Colour ▸, Move left/right, Add column after, Sort by due date, Mark all done, Select its notes, Collapse, Delete column…

**Note action bar** (canvas selection) shows the first items of the same menu with the same icons and names, plus "⋯" for the full menu. Today it has its own labels ("Open in app", "Move to another desk", "Colour and style").

## 7. Other things that should behave the same everywhere

- **One Add menu.** Today there are four: the desktop canvas menu ("Create Note on Canvas", Title Case), the phone capture sheet ("Add to your desk"), the old form dialog behind the sheet's "More…", and Kanban's own kind menu with different labels ("Text note" vs "Text Note", "Event" vs "Calendar Event", "Link" vs "Web Hyperlink…"). Keep one list (Note, Checklist, Document, Voice memo, Drawing, Reminder, Event, Picture or file, Link, More ▸) in the same order everywhere. It adds into the current context: the column you are in, the day on the calendar, the branch in the tree.
- **Quick add in every grouped view.** Board columns have "Add a note & press Enter"; give calendar columns, grid sections and tree branches the same line.
- **Keyboard:** K and G read `e.key`, so they fail on a Greek layout, while the rest use the layout-independent `keyOf(e)` (`app.js:2468`). Give Grid, List and Calendar number shortcuts (1–5 for the five views). Show one redo hint (the menu says Ctrl Y, the button says Ctrl Shift Z).
- **Counts:** "16 notes" in every view header, and the same word in column counts (not "cards").
- **Empty states** in the same voice, each with the one action that fixes it ("Nothing due. Drag a note onto a day or set a due date").

## 8. Order of work

| Phase | What | Size | Risk |
|---|---|---|---|
| 1. Words | Vocabulary (section 2), sentence case, one name per action, Frames → Columns, cluster rename, aligned due buckets, K/G key fix, one redo hint | small | none: labels only, plus tests that match on labels |
| 2. Menus | The new note, background and column menus; right-click on frames and column headers; the action bar matching the menu; one Add menu | medium | low |
| 3. View bar | Filter panel with chips, View menu with branches, saved views inside it, per-view memory, top bar decluttered | medium | medium: touches every view header |
| 4. One card | The board card renderer used in Grid; Even, Gallery and Mosaic folded into Card size and Equal heights; Tidy replaced by Arrange with undo | medium | low |
| 5. Calendar view | Board-style time columns, Overdue and No date, drag to reschedule; the Agenda dialog retired | medium | medium |
| 6. Explorer | Three-pane List with tree, notes and the note stage; phone stacking | large | medium |
| 7. Shared Group by | Board grouping by any property; one group/sort/filter state for all views | medium | medium: changes the stored preferences (needs a migration from `pd.kanban` and `pd.views`) |

Phases 1 and 2 give most of the "this is one app" effect for the least work. Phases 4 to 6 answer the larger points (Grid vs Canvas, Calendar, Explorer). Each phase can ship on its own, and the device checks (`tools/device-checks.mjs`, a11y names) need their expected labels updated in the same commit.

## Decisions taken

1. **Clusters:** link groups are now called clusters everywhere (tabs, tree, dialogs, menus, the details table). "Group by" keeps the word group.
2. **Calendar:** column calendar only (days, weeks or months). The month grid and the Agenda dialog are gone (`agenda.js`, `agenda.css` removed).
3. **Verified and Urgent badges:** kept as they are, still tied to Done and to priority High. Revisit if they confuse people.
4. **Order:** the bigger pieces first (Calendar, Explorer, shared Group by, the one card), then the menus, the words and the checks.

## What was built, by phase

| Phase | Done |
|---|---|
| 1. Words | Columns everywhere (frames are "columns shown as frames"); clusters; cards are notes in labels; sentence case; "Expand (F)", "Open", "Link to…", "Move to desk", "Style"; one set of due buckets (`DUE_BUCKETS` in `plan-core.js`); K and G work on any keyboard layout (`keyOf`); K goes back to the previous view |
| 2. Menus | One note menu in every view (`freeboard-menus.js`), a short background menu with Add ▸ and Desk ▸, the same column menu on board columns and canvas frames, right-click on column and frame titles, one Add menu in the same order everywhere |
| 3. View bar | Five views in the top bar (`1`–`5`); one Filter menu with branches and chips under the top bar; one View menu showing only what applies to the current view, with Saved views inside; Desk style, theme, files, sync and install moved into the More menu (`viewbar.js`) |
| 4. One card | The Grid draws the board's cards; Even, Gallery and Mosaic became Card size and Equal heights; Tidy became View → Arrange → In a grid, undone with Ctrl Z like anything else (old tidied desks can still be put back) |
| 5. Calendar view | `calendar` view: lanes by day, week or month with Overdue/Earlier, Later and No date; paging; drag and quick add set the date (`calendarLanes`, `calendarLaneOf`, `dueForLane`) |
| 6. Explorer | List on a computer: tree (all notes, desks with columns, tags, clusters), notes (rows or the details table, with its own wider width) and the note pane (editable, info under the note when the pane is narrow); keyboard, drag onto the tree, resizable panes (`explorer.js`, `explorer.css`); the phone keeps the simple list |
| 7. Shared Group by | One stored set of view settings (`pd.views`, migrated once from `pd.kanban`); the Board groups by column, tag, priority, due date, type or badge, and a drop sets that value |

Checked in the browser at 1440 × 880 and on a 375 × 812 phone. The unit tests cover the new date rules, and the device checks cover the Calendar and List views.
