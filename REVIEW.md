# PaperDesk review: what is still open (7 December 2026)

Source: the full review of commit `bc14228`, after the fix pass on all 258 items and the hosting move. Fixed items are removed; each remaining item keeps its original review number or ID. Checks: 262 automated tests pass, every `web/*.js` file parses and lints clean (apart from the module workers and browser globals the lint setup does not know), and the 78 device checks in `tools/device-checks.mjs` pass in headless Edge and Chrome.

## Closed in this pass

All the partly done items (old 2 to 8) are finished or closed by decision:

- **[T6, item 188] Code structure.** `app.js` runs in its own scope. `freeboard_features.js` is split into feature parts (`freeboard-audio`, `-reminders`, `-snipper`, `-create`, `-render`, `-events`, `-menus`; 42 lines remain), and `ai-render.js` into topic parts (text, chart, ink, scene, audio, cloud). Real ES modules are not used, by decision: each file is a classic script in its own scope, loaded in order by `boot.js`, and the same files load in Node for the tests with no build step. Switching to `import` would need a build step or separate copies for the tests, with nothing gained for people using the app.
- **[D10, item 147] Note types drawn in three places.** One source of note facts (`note-facts.js`) now feeds the canvas, Quick Look and Kanban.
- **[P9.2, item 136] The 1.73 GB picture model.** Closed by decision. ONNX Runtime Web reads a model into memory whole, so external-data files would not lower peak memory. The model stays off phones and devices under 8 GB.
- **[P9.3, item 137] Long voice memos decoded in one go.** They are now decoded as they stream (WebCodecs, with WebM, Ogg, MP4 and WAV read by `audio-stream.js`) and transcribed part by part. At most about 4 s of decoded audio is held; a 10-minute file decodes in about 4.5 s. Formats the browser cannot stream (MP3) fall back to decoding the whole file.
- **[D17.1, item 156] Two streaming paths for cloud AI.** Claude (official SDK stream) and OpenAI-compatible services (server-sent events) now share one loop for streaming, stop, refusals, cut-off answers and errors.
- **[P7, item 133] Kanban's touch listener.** The blocking `touchmove` listener sits on cards and column grips only; the views area has none, so swipes there never wait for the page. A drag starts after a 300 ms hold with less than 8 px of movement (the review said 12 px). Fixed on the way: the phone Inbox column was wider than the screen, and scroll snapping stopped the board scrolling at the edge during a drag.
- **[Y10 / U4.2, items 6, 211] Google sign-in renewal reloaded the page.** It no longer does. A few minutes before the hour is up, the sync button reads **Renew sign-in**; one click renews in a small window that closes by itself. If no window opens, the Sync dialog offers **Sign in on this page**. Only an already expired sign-in at startup, with nothing open yet, still goes to Google in the page.

New: `tools/device-checks.mjs` (see the README) drives a real browser engine for what unit tests cannot reach. It covers touch on Kanban, the sign-in window, the accessibility tree, permissions, the move between addresses, and Trello. Each check runs in a browser of its own. Bugs it found, all fixed:

- Checklist, subtask and Markdown tick boxes had no name; screen readers said only "checkbox".
- App dialogs had no name; they were announced only as "dialog".
- Saving to the device could report "done" while an earlier write was still running. Sync's base and its Reload button now wait for the data to be stored.
- The move's confirmation said "with this file" when no file was involved.

## Needs you

1. **Google sign-in at the new address.** In the Google client:
   - Add the JavaScript origin `https://paperdesk-app.vercel.app` and the redirect URI `https://paperdesk-app.vercel.app/`.
   - On the Branding page, change the privacy link to `https://paperdesk-app.vercel.app/privacy.html` and add the authorised domain `paperdesk-app.vercel.app`.

   Microsoft is done: its SPA redirect URI is registered. Keep the old Google entries until people have moved.

## Done in code, needs a check on real devices or accounts

The device checks cover what a headless browser can do. These need a person, a real account or a real device:

2. **Sync with real accounts.** Use real Google and Microsoft accounts on two devices to check:
   - recovering an overwritten write (Y4)
   - resumable uploads over 4 MB (Y7)
   - the one-window lock (item 232)
   - devices settling (Y19)
   - the new renewal window with a real Google account (the account chooser, pop-up blockers, and the installed iPhone app, where the window cannot hand back and the Sync dialog takes over)
3. **[S8.2, item 120] Trello with a real key and token.** Send a card. With a made-up key, Trello already accepts the `Authorization: OAuth` header from a web page and answers "invalid key", which the app reports as a sign-in problem.
4. **Touch on real Android and iOS phones.** Check Kanban card drag, the long press during a drag (B5), edge scrolling and the phone sheets. All of these pass with the browser's touch emulation.
5. **Real screen readers.** The roles, names and focus order of the menus, Kanban cards and columns, the agenda, dialogs, the reminder alert and Focus mode are checked automatically. How NVDA, VoiceOver or TalkBack read them aloud still needs a person.
6. **AI with real model downloads.** WebLLM, the speech worker (Whisper, 250 MB or more from Hugging Face; its ONNX Runtime 1.31.0 dev build) and the picture worker were not run: the automated checks make no large downloads, and a headless browser has no WebGPU. Streamed decoding and cutting of long memos are tested; PDF text and OCR were checked earlier.
7. **Permission prompts.** The checks use the browser's fake microphone and screen and pre-granted permissions. They confirm that a reminder notification is shown through the service worker, that a voice memo records and releases the microphone, and that the snipper captures, keeps and cancels. Still to check on real browsers:
   - the prompts themselves
   - clicking a system notification to bring the app forward (the handler was checked by reading it)
   - screen sharing on macOS, which needs the Screen Recording permission
8. **The move in real browsers.** On the real sites, check **Move my desks** with each browser's pop-up blocker, and the file fallback from an installed phone app, which may open the new address in another browser. The hand-over between two windows passes locally.
