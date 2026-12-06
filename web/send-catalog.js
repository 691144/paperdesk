/* PaperDesk "Send to" catalog: where notes can go and the ways to get them there.
   Each destination lists its routes best-first. Route kinds:
     direct  – PaperDesk creates the items through the tool's API (conn = connector id)
     scheme  – opens the tool's app with a link that creates the item
     email   – sends an email to the tool's inbound address
     copy    – copies rich text / Markdown / lines to paste
     file    – downloads a file to import
     folder  – writes Markdown files into a folder (Chrome and Edge on desktop)
     webhook – posts the PaperDesk Send JSON (or a template) to a web address
     share   – the device's share sheet (phones, Windows, macOS Safari)
   Steps are plain text; `code` spans are written as `like this`.
   `aka` lists extra search words (apps whose only routes are the generic ones here).
   No browser APIs are needed, so the same code runs in Node for tests. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PDSendCatalog = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const CATS = [
    ['notes', 'Notes apps'], ['tasks', 'Tasks & boards'], ['docs', 'Documents & sheets'], ['calendar', 'Calendars'],
    ['chat', 'Chat & phone'], ['auto', 'Automation'], ['files', 'Files'],
  ];

  const PASTE = (app) => [`Open ${app} where the notes should go.`, 'Paste with Ctrl+V (⌘V on a Mac).'];

  const D = [
    /* ---------------- Notes ---------------- */
    { id: 'onenote', name: 'OneNote', cat: 'notes', mono: 'N', color: '#7719AA', blurb: 'Pages in a notebook section',
      routes: [
        { kind: 'direct', conn: 'onenote' },
        { kind: 'email', to: 'me@onenote.com', per: 'item', steps: ['Send from the email address of your Microsoft account.', 'OneNote files each email as a page in your default notebook. Choose the notebook in OneNote\'s email settings (onenote.com/EmailSettings).'] },
        { kind: 'copy', flavor: 'html', steps: PASTE('OneNote') },
        { kind: 'file', format: 'html', steps: ['In OneNote choose Insert → File, or drag the downloaded file onto a page.'] },
      ] },
    { id: 'applenotes', name: 'Apple Notes', cat: 'notes', mono: 'AN', color: '#C9A200', blurb: 'iPhone, iPad and Mac',
      routes: [
        { kind: 'share', steps: ['Choose Notes in the share sheet.'] },
        { kind: 'copy', flavor: 'html', steps: PASTE('a note in Notes') },
        { kind: 'file', format: 'enex', steps: ['On a Mac, open Notes and choose File → Import to Notes…', 'Pick the downloaded .enex file. Notes keeps checklists and pictures.'] },
      ] },
    { id: 'evernote', name: 'Evernote', cat: 'notes', mono: 'E', color: '#00A82D', blurb: 'Notes with checklists and files',
      routes: [
        { kind: 'file', format: 'enex', steps: ['In the Evernote desktop app choose File → Import → Evernote export files (.enex).', 'Pick the downloaded file. Checklists, tags and pictures come along.'] },
        { kind: 'email', field: true, per: 'item', steps: ['Find your personal Evernote email address in your account settings (paid plans).', 'Each note is sent as its own email; Evernote turns each one into a note.'] },
        { kind: 'copy', flavor: 'html', steps: PASTE('Evernote') },
      ] },
    // Notion's API does not accept requests from web apps (no CORS), so there is no direct route.
    { id: 'notion', name: 'Notion', cat: 'notes', mono: 'No', color: '#2F2F2F', blurb: 'Pages or database rows',
      routes: [
        { kind: 'file', format: 'mdzip', steps: ['In Notion open Settings → Import → Text & Markdown.', 'Choose the downloaded .zip. Each note becomes a page.'] },
        { kind: 'file', format: 'csv:notion', steps: ['Open the Notion database, choose ⋯ → Merge with CSV, and pick the downloaded file. Each note becomes a row.'] },
        { kind: 'copy', flavor: 'md', steps: PASTE('a Notion page') },
      ] },
    { id: 'obsidian', name: 'Obsidian', cat: 'notes', mono: 'Ob', color: '#7C3AED', blurb: 'Markdown files in your vault',
      routes: [
        { kind: 'folder', steps: ['Choose your vault folder (or a folder inside it) once.', 'Each note becomes a Markdown file with tags and dates at the top; pictures go into an attachments folder.'] },
        { kind: 'scheme', app: 'obsidian', steps: ['Obsidian must be installed on this device.', 'Each note opens Obsidian once and becomes a new file.'] },
        { kind: 'file', format: 'mdzip', steps: ['Unzip the download into your vault folder.'] },
      ] },
    { id: 'bear', name: 'Bear', cat: 'notes', mono: 'B', color: '#DA4B3E', blurb: 'Mac, iPhone and iPad',
      routes: [
        { kind: 'scheme', app: 'bear', steps: ['Bear must be installed on this device.', 'Each note opens Bear once and becomes a new note with its badges as tags.'] },
        { kind: 'copy', flavor: 'md', steps: PASTE('a Bear note') },
      ] },
    { id: 'drafts', name: 'Drafts', cat: 'notes', mono: 'Dr', color: '#3A6EA5', blurb: 'Capture on Apple devices',
      routes: [{ kind: 'scheme', app: 'drafts', steps: ['Drafts must be installed on this device.'] }, { kind: 'copy', flavor: 'md', steps: PASTE('Drafts') }] },

    /* ---------------- Tasks ---------------- */
    { id: 'mstodo', name: 'Microsoft To Do', cat: 'tasks', mono: 'TD', color: '#2564CF', blurb: 'Tasks with steps and due dates',
      routes: [{ kind: 'direct', conn: 'mstodo' }, { kind: 'copy', flavor: 'lines', steps: ['Open a list in To Do and paste into "Add a task". Each line can be added as a task.'] }] },
    { id: 'planner', name: 'Microsoft Planner', cat: 'tasks', mono: 'Pl', color: '#31752F', blurb: 'Plans in Microsoft 365 (work or school)',
      routes: [{ kind: 'direct', conn: 'planner' }, { kind: 'copy', flavor: 'text', steps: ['Open the task in Planner and paste into its description.'] }] },
    { id: 'gtasks', name: 'Google Tasks', cat: 'tasks', mono: 'GT', color: '#1A73E8', blurb: 'Tasks with sub-tasks',
      routes: [{ kind: 'direct', conn: 'gtasks' }] },
    { id: 'todoist', name: 'Todoist', cat: 'tasks', mono: 'Td', color: '#E44332', blurb: 'Tasks, sub-tasks and dates',
      routes: [
        { kind: 'direct', conn: 'todoist' },
        { kind: 'file', format: 'todoist', steps: ['In Todoist open the project menu (⋯) → Import from CSV / template.', 'Pick the downloaded file. Checklist items become sub-tasks.'] },
        { kind: 'copy', flavor: 'lines', steps: ['Paste into Todoist\'s quick add. Todoist offers to add each line as its own task.'] },
      ] },
    { id: 'things', name: 'Things 3', cat: 'tasks', mono: 'T3', color: '#3478F6', blurb: 'Mac, iPhone and iPad',
      routes: [{ kind: 'scheme', app: 'things', steps: ['Things must be installed on this device.', 'All notes are added at once; checklists become Things checklists.'] }] },
    { id: 'omnifocus', name: 'OmniFocus', cat: 'tasks', mono: 'OF', color: '#7B4FA0', blurb: 'Mac, iPhone and iPad',
      routes: [{ kind: 'scheme', app: 'omnifocus', steps: ['OmniFocus must be installed on this device. Each note opens OmniFocus once.'] }, { kind: 'copy', flavor: 'lines', steps: PASTE('the OmniFocus inbox') }] },
    { id: 'trello', name: 'Trello', cat: 'tasks', mono: 'Tr', color: '#0C66E4', blurb: 'Cards with checklists',
      routes: [
        { kind: 'direct', conn: 'trello' },
        { kind: 'email', field: true, per: 'item', steps: ['On the board open Board menu → Settings → Email-to-board, and copy the address.', 'Each note is sent as its own email and becomes a card.'] },
        { kind: 'copy', flavor: 'lines', steps: ['Paste into "Add a card". Trello offers to make a card for each line.'] },
      ] },
    { id: 'asana', name: 'Asana', cat: 'tasks', mono: 'As', color: '#F06A6A', blurb: 'Tasks and sub-tasks',
      routes: [
        { kind: 'direct', conn: 'asana' },
        { kind: 'email', to: 'x@mail.asana.com', per: 'item', steps: ['Send from the email address you use for Asana. Each email becomes a task in My Tasks.'] },
        { kind: 'file', format: 'csv:asana', steps: ['In the project choose ⋯ → Import → CSV, and pick the downloaded file.'] },
      ] },
    { id: 'linear', name: 'Linear', cat: 'tasks', mono: 'Li', color: '#5E6AD2', blurb: 'Issues for a team',
      routes: [{ kind: 'direct', conn: 'linear' }, { kind: 'copy', flavor: 'md', steps: ['Paste into a new issue\'s description.'] }] },
    { id: 'clickup', name: 'ClickUp', cat: 'tasks', mono: 'CU', color: '#7B68EE', blurb: 'Tasks with checklists',
      routes: [{ kind: 'direct', conn: 'clickup' }, { kind: 'file', format: 'csv:clickup', steps: ['In ClickUp open Settings → Import/Export → CSV / Excel and pick the downloaded file.'] }] },
    { id: 'monday', name: 'monday.com', cat: 'tasks', mono: 'mo', color: '#FF3D57', blurb: 'Items on a board',
      routes: [{ kind: 'direct', conn: 'monday' }, { kind: 'file', format: 'csv:monday', steps: ['Create a board from Import data → Excel / CSV and pick the downloaded file.'] }] },
    { id: 'jira', name: 'Jira', cat: 'tasks', mono: 'Ji', color: '#0052CC', blurb: 'Issues in a project',
      routes: [
        { kind: 'file', format: 'csv:jira', steps: ['Use Jira\'s "Import issues from CSV" (in the issue search ⋯ menu; admins also have System → External system import).', 'Pick the downloaded file and match the columns.'] },
        { kind: 'webhook', preset: 'jira', steps: ['In Jira create an Automation rule with the trigger "Incoming webhook", add an action "Create issue" using the webhook data, and copy the webhook URL.'] },
      ] },
    { id: 'github', name: 'GitHub Issues', cat: 'tasks', mono: 'GH', color: '#24292F', blurb: 'Issues in a repository',
      routes: [{ kind: 'direct', conn: 'github' }] },
    { id: 'gitlab', name: 'GitLab Issues', cat: 'tasks', mono: 'GL', color: '#E24329', blurb: 'Issues in a project',
      routes: [{ kind: 'direct', conn: 'gitlab' }] },
    { id: 'airtable', name: 'Airtable', cat: 'tasks', mono: 'At', color: '#18BFFF', blurb: 'Rows in a table',
      routes: [{ kind: 'direct', conn: 'airtable' }, { kind: 'file', format: 'csv', steps: ['In the base choose Add or import → CSV file.'] }] },

    /* ---------------- Documents & sheets ---------------- */
    { id: 'gdocs', name: 'Google Docs', cat: 'docs', mono: 'GD', color: '#1A73E8', blurb: 'A new document in your Drive',
      routes: [{ kind: 'direct', conn: 'gdocs' }, { kind: 'copy', flavor: 'html', steps: PASTE('a Google Doc') }] },
    { id: 'pdf', name: 'PDF / print', cat: 'docs', mono: 'PDF', color: '#B42318', blurb: 'Print or save as PDF',
      routes: [{ kind: 'file', format: 'pdf', steps: ['A print window opens. Choose "Save as PDF" as the printer to make a PDF.'] }] },
    { id: 'excel', name: 'Excel / Google Sheets', cat: 'docs', mono: 'XL', color: '#107C41', blurb: 'One row per note',
      routes: [{ kind: 'file', format: 'csv', steps: ['Open the downloaded .csv in Excel, Numbers or Google Sheets (File → Import).'] }, { kind: 'copy', flavor: 'tsv', steps: ['Click a cell in the sheet and paste. Each note lands on its own row.'] }] },
    { id: 'mindmap', name: 'Outliners & mind maps', cat: 'docs', mono: 'OP', color: '#0F766E', blurb: 'Workflowy, Dynalist, XMind, MindNode',
      routes: [{ kind: 'file', format: 'opml', steps: ['Use the app\'s Import → OPML option and pick the downloaded file.'] }, { kind: 'copy', flavor: 'opml', steps: ['Workflowy and Dynalist also accept the OPML text pasted straight into a list.'] }] },

    /* ---------------- Calendars ---------------- */
    { id: 'gcal', name: 'Google Calendar', cat: 'calendar', mono: 'GC', color: '#1A73E8', blurb: 'Dated notes as events',
      routes: [{ kind: 'file', format: 'ics-events', steps: ['In Google Calendar open Settings → Import & export → Import.', 'Pick the downloaded .ics file and the calendar to add it to. Only notes with a date are included.'] }] },
    // Outlook ignores calendar to-dos, so it gets everything as events.
    { id: 'outlookcal', name: 'Outlook calendar', cat: 'calendar', mono: 'OC', color: '#0F6CBD', blurb: 'Dated notes as events',
      routes: [{ kind: 'file', format: 'ics-events', steps: ['Outlook on the web: Calendar → Add calendar → Upload from file.', 'Outlook for Windows/Mac: open the downloaded .ics file. Only notes with a date are included.'] }] },
    { id: 'applecal', name: 'Apple Calendar', cat: 'calendar', mono: 'AC', color: '#E5533D', blurb: 'Mac, iPhone and iPad',
      routes: [{ kind: 'file', format: 'ics-events', steps: ['Open the downloaded .ics file and choose the calendar. Only notes with a date are included.'] }] },

    /* ---------------- Chat & phone ---------------- */
    { id: 'email', name: 'Email', cat: 'chat', mono: '@', color: '#6B665C', blurb: 'Any address, your mail app',
      routes: [{ kind: 'email', field: true, per: 'all', steps: ['Your email app opens with the notes in the message.'] }, { kind: 'share', steps: ['Choose Mail in the share sheet.'] }] },
    { id: 'slack', name: 'Slack', cat: 'chat', mono: 'Sl', color: '#4A154B', blurb: 'Post to a channel',
      routes: [{ kind: 'direct', conn: 'slack' }, { kind: 'copy', flavor: 'md', steps: PASTE('the Slack message box') }] },
    { id: 'discord', name: 'Discord', cat: 'chat', mono: 'Di', color: '#5865F2', blurb: 'Post to a channel',
      routes: [{ kind: 'direct', conn: 'discord' }, { kind: 'copy', flavor: 'md', steps: PASTE('the Discord message box') }] },
    { id: 'teams', name: 'Microsoft Teams', cat: 'chat', mono: 'Te', color: '#5B5FC7', blurb: 'Post to a channel',
      routes: [{ kind: 'webhook', preset: 'teams' }, { kind: 'copy', flavor: 'html', steps: PASTE('the Teams message box') }] },
    { id: 'ntfy', name: 'Phone notification (ntfy)', cat: 'chat', mono: 'nt', color: '#317F6F', blurb: 'Push to your phone, no account',
      routes: [{ kind: 'direct', conn: 'ntfy' }] },
    { id: 'raindrop', name: 'Raindrop.io', cat: 'chat', mono: 'Rd', color: '#1988E0', blurb: 'Save link notes as bookmarks',
      routes: [{ kind: 'direct', conn: 'raindrop' }] },

    /* ---------------- Automation ---------------- */
    { id: 'zapier', name: 'Zapier', cat: 'auto', mono: 'Za', color: '#FF4F00', blurb: 'Bridge to 7,000+ apps', routes: [{ kind: 'webhook', preset: 'zapier' }] },
    { id: 'make', name: 'Make', cat: 'auto', mono: 'Mk', color: '#6D00CC', blurb: 'Visual automations', routes: [{ kind: 'webhook', preset: 'make' }] },
    { id: 'n8n', name: 'n8n', cat: 'auto', mono: 'n8', color: '#EA4B71', blurb: 'Self-hosted or cloud', routes: [{ kind: 'webhook', preset: 'n8n' }] },
    { id: 'powerautomate', name: 'Power Automate', cat: 'auto', mono: 'PA', color: '#0066FF', blurb: 'Microsoft 365 flows', routes: [{ kind: 'webhook', preset: 'powerautomate' }] },
    { id: 'ifttt', name: 'IFTTT', cat: 'auto', mono: 'If', color: '#222222', blurb: 'Applets', routes: [{ kind: 'webhook', preset: 'ifttt' }] },
    { id: 'pipedream', name: 'Pipedream', cat: 'auto', mono: 'Pd', color: '#2F2F2F', blurb: 'Workflows for developers', routes: [{ kind: 'webhook', preset: 'pipedream' }] },
    { id: 'shortcuts', name: 'Apple Shortcuts', cat: 'auto', mono: 'Sc', color: '#E1306C', blurb: 'Run a shortcut with the notes',
      routes: [{ kind: 'scheme', app: 'shortcuts', steps: ['Make a shortcut that takes text as input (for example "Add to Notes" or "Add Reminder").', 'Type its exact name below. The notes are passed to it as text.'] }] },

    /* ---------------- Files and clipboard (the generic routes every app can use) ---------------- */
    { id: 'clip', name: 'Copy or share', cat: 'files', mono: 'Cp', color: '#4A463F', blurb: 'Paste into any app',
      aka: 'any other app clipboard paste google keep logseq joplin ticktick apple reminders craft typora word',
      routes: [
        { kind: 'copy', flavor: 'html', steps: ['Open the app where the notes should go.', 'Paste with Ctrl+V (⌘V on a Mac). Most apps keep headings, checklists and links.'] },
        { kind: 'copy', flavor: 'md', steps: ['Use this when the app understands Markdown (Logseq, Joplin, Craft, Typora, many developer tools).'] },
        { kind: 'copy', flavor: 'text', steps: ['Use this for apps that only take plain text, such as Google Keep.'] },
        { kind: 'copy', flavor: 'lines', steps: ['One line per note, or per open checklist item. Task apps such as TickTick and Apple Reminders add each pasted line as a task.'] },
        { kind: 'share', steps: ['Pick the app in the share sheet (Keep, Reminders, TickTick and others appear there on phones).'] },
      ] },
    { id: 'f-md', name: 'Markdown file', cat: 'files', mono: 'MD', color: '#4A463F', blurb: 'One .md file', routes: [{ kind: 'file', format: 'md' }] },
    { id: 'f-mdzip', name: 'Markdown files', cat: 'files', mono: 'ZIP', color: '#4A463F', blurb: 'One file per note + attachments', aka: 'logseq joplin folder vault zip',
      routes: [
        { kind: 'file', format: 'mdzip', steps: ['Most apps import a folder of Markdown files. Unzip the download first if the app asks for a folder.'] },
        { kind: 'folder', steps: ['Choose the folder once (for Logseq, the pages folder of your graph).'] },
      ] },
    { id: 'f-html', name: 'Web page (.html)', cat: 'files', mono: 'HT', color: '#4A463F', blurb: 'Opens in any browser or Word', aka: 'microsoft word document docx',
      routes: [{ kind: 'file', format: 'html', steps: ['Open it in a browser, or with Word (right-click → Open with → Word) and save it as .docx.'] }] },
    { id: 'f-txt', name: 'Plain text', cat: 'files', mono: 'TXT', color: '#4A463F', blurb: 'Simple .txt', routes: [{ kind: 'file', format: 'txt' }] },
    { id: 'f-csv', name: 'CSV spreadsheet', cat: 'files', mono: 'CSV', color: '#4A463F', blurb: 'Choose the columns', routes: [{ kind: 'file', format: 'csv-custom' }] },
    { id: 'f-json', name: 'JSON (PaperDesk Send)', cat: 'files', mono: '{}', color: '#4A463F', blurb: 'For developers and custom tools', routes: [{ kind: 'file', format: 'json' }] },
    { id: 'f-enex', name: 'Evernote format (.enex)', cat: 'files', mono: 'EX', color: '#4A463F', blurb: 'Evernote, Apple Notes, Joplin…', aka: 'joplin',
      routes: [{ kind: 'file', format: 'enex', steps: ['Joplin: File → Import → ENEX - Evernote Export File (as Markdown), then pick the downloaded file.'] }] },
    { id: 'f-ics', name: 'Calendar (.ics)', cat: 'files', mono: 'ICS', color: '#4A463F', blurb: 'Dated notes', routes: [{ kind: 'file', format: 'ics' }] },
    { id: 'f-opml', name: 'Outline (.opml)', cat: 'files', mono: 'OP', color: '#4A463F', blurb: 'Outliners and mind maps', routes: [{ kind: 'file', format: 'opml' }] },
  ];

  /* Webhook presets: how to get the URL in each automation tool. */
  const HOOKS = {
    zapier: { name: 'Zapier', steps: ['In Zapier create a Zap with the trigger Webhooks by Zapier → Catch Hook, and copy the webhook URL.', 'Paste it below and press Send test, so Zapier learns the fields (title, text, tasks, due…).', 'Add the action for your app (Evernote, OneNote, Google Sheets, Monday, anything) and map the fields.'] },
    make: { name: 'Make', steps: ['In Make create a scenario that starts with Webhooks → Custom webhook, and copy its address.', 'Paste it below and press Send test, so Make learns the data structure.', 'Add modules for the apps you want and map the fields.'] },
    n8n: { name: 'n8n', steps: ['Add a Webhook node (method POST), copy its Production URL and activate the workflow.', 'Paste it below. In n8n, allow this site under the Webhook node\'s Options → Allowed Origins (CORS) if the test is blocked.'] },
    powerautomate: { name: 'Power Automate', steps: ['Create a flow with the trigger "When an HTTP request is received" and save it to get the URL.', 'Paste it below. Use "Generate from sample" with the JSON shown under Format, so the flow knows the fields.'] },
    ifttt: { name: 'IFTTT', steps: ['Create an applet with "Webhooks → Receive a web request with a JSON payload" and an event name, e.g. paperdesk.', 'Your URL is https://maker.ifttt.com/trigger/<event>/json/with/key/<your key> (key from the Webhooks service Documentation page).'] },
    pipedream: { name: 'Pipedream', steps: ['Create a workflow with an HTTP / Webhook trigger and copy the endpoint URL.', 'Paste it below and press Send test.'] },
    teams: { name: 'Microsoft Teams', steps: ['In the channel choose ⋯ → Workflows → "Post to a channel when a webhook request is received", finish the steps and copy the URL.', 'Paste it below. Each note is posted as a card.'] },
    jira: { name: 'Jira', steps: ['Create an Automation rule with the trigger "Incoming webhook" and copy its URL.', 'Add the action "Create issue" and use {{webhookData.items}} fields (title, text) in the summary and description.'] },
    custom: { name: 'Your tool', steps: [] },
  };

  /* ---------------------------------------------------------- route keys */
  /** A route's stable name inside its destination, e.g. "direct:todoist" or "file:csv:asana".
      Saved destinations store this rather than the route's position, so reordering or
      removing routes in an app update can never switch a saved destination to another route. */
  function routeKey(r) {
    if (!r || typeof r !== 'object') return '';
    const sub = { direct: r.conn, scheme: r.app, copy: r.flavor, file: r.format, webhook: r.preset || 'custom' }[r.kind];
    return sub ? `${r.kind}:${sub}` : String(r.kind || '');
  }
  const destById = (id) => D.find((d) => d.id === id) || null;
  const findRoute = (d, key) => (d && key ? d.routes.find((r) => routeKey(r) === key) || null : null);

  /* Older saved destinations remember a route by its position in the lists as they
     were before route keys. For destinations whose list has changed since, this
     gives the route key each old position means now ('' or a missing key = removed). */
  const LEGACY = {
    notion: ['direct:notion', 'file:mdzip', 'copy:md'],
    outlookcal: ['file:ics-events'],
    keep: ['share', 'copy:text'],
    logseq: ['copy:md', 'file:opml', 'folder'],
    joplin: ['file:enex', 'copy:md'],
    reminders: ['copy:lines', 'share'],
    ticktick: ['copy:lines', 'share'],
    anynotes: ['copy:html', 'copy:md', 'share', 'file:mdzip'],
    word: ['file:html', 'copy:html'],
  };
  // Removed tiles: their saved destinations move to the generic tile with the same routes.
  const MOVED = { keep: 'clip', logseq: 'f-mdzip', joplin: 'f-enex', reminders: 'clip', ticktick: 'clip', anynotes: 'clip', word: 'f-html' };

  /* The ways "Your own tool" can accept items: [method, title, explanation]. */
  const CUSTOM_METHODS = [
    ['webhook', 'Web address (webhook or API)', 'Posts JSON to your tool, an automation, or any API that accepts requests from browsers.'],
    ['urltpl', 'Link or app address', 'Opens a link with the note filled in, e.g. https://tool/new?title=… or myapp://add?…'],
    ['email', 'Email address', 'Many tools create items from emails sent to a special address.'],
    ['file:csv-custom', 'CSV file with your columns', 'For tools that import spreadsheets.'],
    ['file:json', 'JSON file (PaperDesk Send)', 'For your own scripts and importers.'],
    ['file:mdzip', 'Markdown files (.zip)', 'For tools that import a folder of Markdown files.'],
    ['folder', 'Folder on this computer', 'Writes Markdown files into a folder your tool watches (Chrome and Edge).'],
  ];
  function customRoute(method) {
    if (method === 'webhook') return { kind: 'webhook', preset: 'custom' };
    if (method === 'urltpl') return { kind: 'urltpl' };
    if (method === 'email') return { kind: 'email', field: true, per: 'item', steps: ['Enter the address your tool gives for creating items by email.'] };
    if (method === 'folder') return { kind: 'folder', steps: ['Choose the folder your tool reads from.'] };
    return { kind: 'file', format: String(method).split(':')[1] };
  }

  /* ------------------------------------------------- saved destinations */
  const UNSAFE_LINK = /^\s*(javascript|data|vbscript|blob|file):/i;
  const ONE_LINE = /token|key|secret|password|url|host|server|topic|^to$/i;
  const plainObj = (o) => (o && typeof o === 'object' && !Array.isArray(o) ? o : {});
  function cleanCfg(cfg) {
    const out = {};
    for (const [k, v] of Object.entries(plainObj(cfg))) {
      if (!/^[A-Za-z][\w-]{0,40}$/.test(k)) continue;
      if (k === 'cols') {
        const cols = Array.isArray(v) ? v.filter((c) => Array.isArray(c) && typeof c[0] === 'string' && typeof c[1] === 'string').slice(0, 40).map((c) => [c[0].slice(0, 40), c[1].slice(0, 200)]) : [];
        if (cols.length) out.cols = cols;
      } else if (typeof v === 'string') out[k] = (ONE_LINE.test(k) ? v.trim() : v).slice(0, 20000);
      else if (typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v))) out[k] = v;
    }
    return out;
  }
  /**
   * Checks and updates one saved destination, from this device or from an imported file.
   * Old records get a route key; records for removed tiles move to their generic tile;
   * a custom tool's route is rebuilt from its method, never taken from the file.
   * Returns null for records that cannot be used. routeKey may name a route that no
   * longer exists: the dialog then asks the user to choose another way.
   */
  function cleanSaved(s) {
    if (!s || typeof s !== 'object' || typeof s.destId !== 'string') return null;
    const out = {
      id: typeof s.id === 'string' && /^[\w-]{1,40}$/.test(s.id) ? s.id : '',
      destId: s.destId, routeKey: typeof s.routeKey === 'string' ? s.routeKey : '',
      name: String(s.name || '').slice(0, 200), cfg: cleanCfg(s.cfg), opts: {},
      lastUsed: Number(s.lastUsed) || 0,
    };
    for (const [k, v] of Object.entries(plainObj(s.opts))) if (/^[A-Za-z]\w{0,40}$/.test(k) && typeof v === 'string') out.opts[k] = v.slice(0, 100);
    if (out.destId === 'custom') {
      if (!CUSTOM_METHODS.some(([k]) => k === s.method)) return null;
      out.method = s.method; out.route = customRoute(s.method); out.routeKey = routeKey(out.route);
      if (!out.name.trim()) out.name = 'Your tool';
      if (out.route.kind === 'urltpl' && UNSAFE_LINK.test(out.cfg.template || '')) out.cfg.template = '';
      return out;
    }
    if (typeof s.routeKey !== 'string') {
      const keys = LEGACY[s.destId] || (destById(s.destId)?.routes || []).map(routeKey);
      out.routeKey = keys[Number.isInteger(s.routeIdx) && s.routeIdx >= 0 ? s.routeIdx : 0] || '';
    }
    if (!destById(out.destId) && MOVED[out.destId]) out.destId = MOVED[out.destId];
    return destById(out.destId) ? out : null;
  }
  /** True when two saved destinations send to the same place the same way (so one replaces the other). */
  const sameSaved = (a, b) => !!a && !!b && a.destId === b.destId && a.routeKey === b.routeKey && a.name === b.name && (a.destId !== 'custom' || a.method === b.method);

  // Webhook addresses, topics, email-in addresses and templates work like passwords
  // (anyone who has one can post), so they count as secrets too.
  const SECRET = /token|secret|key|password|headers|hook|url|topic|auth|template/i;
  const isSecretKey = (k) => k === 'to' || SECRET.test(k);
  /** A copy of a saved destination without its secrets, also scrubbed from its name. */
  function stripSecrets(s) {
    const cfg = {}, gone = [];
    for (const [k, v] of Object.entries(plainObj(s.cfg))) {
      if (!isSecretKey(k)) cfg[k] = v;
      else if (typeof v === 'string' && v.length >= 4) gone.push(v);
    }
    let name = String(s.name || '');
    for (const v of gone) name = name.split(v).join('…');
    return { ...s, name, cfg };
  }

  return { CATS, D, HOOKS, routeKey, destById, findRoute, LEGACY, MOVED, CUSTOM_METHODS, customRoute, cleanSaved, sameSaved, isSecretKey, stripSecrets, UNSAFE_LINK };
});
