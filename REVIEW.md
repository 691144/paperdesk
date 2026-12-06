# PaperDesk review: what is still open (6 December 2026)

Source: the full review of commit `bc14228`, after the fix pass on all 258 items and the hosting move. Fixed items are removed. Each item keeps its original review number and ID. Checks: 229 automated tests pass, every `web/*.js` file parses, and browser smoke tests passed locally and on https://paperdesk-app.vercel.app (views, theme, AI dialog, PDF text, OCR, 3D, fonts, offline cache, no console errors under the security policy).

Done in this pass: the app moved to Vercel (`paperdesk-app.vercel.app`, its own origin; the old GitHub Pages address shows a move banner and hands the desks over); every library and the Geist fonts are served from `web/vendor` and `web/fonts` with SHA-256 checks; README screenshots added. Found and fixed on the way: duplicate entries in the offline file list stopped the service worker from installing; on phones the top bar pushed the More menu off-screen; the first letters of on-canvas note text were cut off.

## Needs you

1. Register the new address for sign-in: in the Google client add the JavaScript origin `https://paperdesk-app.vercel.app` and the redirect URI `https://paperdesk-app.vercel.app/`, and update the home page and privacy links on the Branding page; in the Microsoft app add the SPA redirect URI `https://paperdesk-app.vercel.app/`. Until then sync sign-in fails at the new address. Keep the old entries until people have moved.
2. Push to `main` so the old GitHub Pages address gets the move banner (the Vercel project is connected to the repository, so the same push redeploys Vercel).

## Partly done

3. [P1 / N2.1, items 125, 230] Files are stored as their own IndexedDB records, but still as base64 text and still held in memory as data URLs; move them to Blobs.
4. [T6, item 188] Wrap `app.js` in a module and split `freeboard_features.js` by note type and `ai-render.js` by part.
5. [D10, item 147] Note types are still drawn in three places (canvas, freeboard, Kanban preview), and Markdown is not rendered on Kanban cards or in Send's HTML export.
6. [P9.2, item 136] The picture model is no longer offered on phones or below 8 GB, but it is still one 1.73 GB file; re-export it with external data.
7. [P9.3, item 137] Long voice memos are still decoded in one go (about 230 MB per hour, down from about 1 GB).
8. [D17.1, item 156] Claude and OpenAI-compatible calls share stop, truncation and errors, but keep separate streaming code (Claude must use the official SDK).
9. [P7, item 133] Kanban's non-passive touch listener now sits on `#structured` only; it cannot be added later because the browser decides at touch start whether a touch can be cancelled.
10. [T5.2, item 186] `planning.css` and `ai.css` still have hard-coded colours and sizes.
11. [A7, item 200] Check the contrast of the Glass and Linen desks in dark theme (about 2.7:1 in the review); the other contrast problems are fixed.
12. [N1.9, item 229] Add tests for charts with huge, NaN or Greek-formatted numbers; the Markdown edge cases are covered.
13. [Y10 / U4.2, items 6, 211] Google sign-in renewal still reloads the page (the browser sign-in flow allows nothing else), but it now waits until the app is in the background or idle.
14. [R3, item 179] ClickUp and monday.com are kept as Beta until their browser access (CORS) is confirmed; Bear, Drafts, Apple Notes and the calendars stay because they have their own steps.
15. [new] `launch.js` waits for shared files by polling (up to 15 s); `addFilesNow` could return a promise instead.

## Done in code, needs a check on real devices or accounts

16. Sync between two devices with real Google and Microsoft accounts: recovering an overwritten write (Y4), resumable uploads over 4 MB (Y7), the one-window lock (item 232), renewal timing, and devices settling (Y19).
17. [S8.2, item 120] Trello's `Authorization: OAuth` header with a real key and token.
18. Touch on Android and iOS: Kanban card drag, long press during a drag (B5), the 12 px drag threshold, and phone sheets.
19. Screen readers: the unified menu, Kanban cards and columns, the agenda, the reminder alert and Focus mode.
20. AI with real model downloads, now that the libraries come from `web/vendor`: WebLLM, the speech worker (its ONNX Runtime 1.31.0 dev build; old Safari without WebGPU now gets the asyncify build too) and the picture worker. PDF text and OCR were checked.
21. Permission flows: screen snipper (screen sharing), reminder notifications (including clicking one to bring the app forward), and microphone recording.
22. The move from the old address in real browsers: **Move my desks** with a pop-up window (desktop), and the file fallback from an installed phone app, which may open the new address in another browser.
