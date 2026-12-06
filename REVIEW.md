# PaperDesk review: what is still open (6 December 2026)

Source: the full review of commit `bc14228`, after the fix pass on all 258 items and the hosting move. Fixed items are removed. Each item keeps its original review number and ID. Checks: 240 automated tests pass, every `web/*.js` file parses, and browser smoke tests passed locally and on https://paperdesk-app.vercel.app (views, theme, AI dialog, PDF text, OCR, 3D, fonts, offline cache, no console errors under the security policy).

Done in this pass: the app moved to Vercel (`paperdesk-app.vercel.app`, its own origin; the old GitHub Pages address shows a move banner and hands the desks over); every library and the Geist fonts are served from `web/vendor` and `web/fonts` with SHA-256 checks; README screenshots added. Found and fixed on the way: duplicate entries in the offline file list stopped the service worker from installing; on phones the top bar pushed the More menu off-screen; the first letters of on-canvas note text were cut off.

## Needs you

1. Google sign-in at the new address: in the Google client add the JavaScript origin `https://paperdesk-app.vercel.app` and the redirect URI `https://paperdesk-app.vercel.app/`, change the privacy link on the Branding page to `https://paperdesk-app.vercel.app/privacy.html` and add the authorised domain `paperdesk-app.vercel.app`. (Microsoft is done: the SPA redirect URI is registered.) Keep the old entries until people have moved.

## Partly done

2. [T6, item 188] `app.js` now runs inside its own function (nothing leaks into the page's global scope, checked by a lint of every file), and the file and backup code and the install assistant moved out of `freeboard_features.js` (`workspace-file.js`, `pwa-install.js`). Still open: real ES modules, and splitting the rest of `freeboard_features.js` (about 2,000 lines, one shared closure) by note type and `ai-render.js` by part.
3. [D10, item 147] Note types are still drawn in three places (canvas, freeboard, Kanban preview). Markdown now shows on Kanban cards and in Send's HTML export.
4. [P9.2, item 136] The picture model is no longer offered on phones or below 8 GB, but it is still one 1.73 GB file; re-export it with external data (needs the model tooling).
5. [P9.3, item 137] Long voice memos are still decoded in one go (stereo is now mixed in place; about 230 MB per hour, down from about 1 GB).
6. [D17.1, item 156] Claude and OpenAI-compatible calls share stop, truncation and errors, but keep separate streaming code (Claude must use the official SDK).
7. [P7, item 133] Kanban's non-passive touch listener sits on `#structured` only; the browser decides at touch start whether a touch can be cancelled, so it cannot be added later.
8. [Y10 / U4.2, items 6, 211] Google sign-in renewal still reloads the page (the browser sign-in flow allows nothing else), but it waits until the app is in the background or idle.

## Done in code, needs a check on real devices or accounts

9. Sync between two devices with real Google and Microsoft accounts: recovering an overwritten write (Y4), resumable uploads over 4 MB (Y7), the one-window lock (item 232), renewal timing, and devices settling (Y19).
10. [S8.2, item 120] Trello's `Authorization: OAuth` header with a real key and token.
11. Touch on Android and iOS: Kanban card drag, long press during a drag (B5), the 12 px drag threshold, and phone sheets.
12. Screen readers: the unified menu, Kanban cards and columns, the agenda, the reminder alert and Focus mode.
13. AI with real model downloads, now that the libraries come from `web/vendor`: WebLLM, the speech worker (its ONNX Runtime 1.31.0 dev build; old Safari without WebGPU now gets the asyncify build too) and the picture worker. PDF text and OCR were checked.
14. Permission flows: screen snipper (screen sharing), reminder notifications (including clicking one to bring the app forward), and microphone recording.
15. The move from the old address in real browsers: **Move my desks** with a pop-up window (desktop), and the file fallback from an installed phone app, which may open the new address in another browser.
