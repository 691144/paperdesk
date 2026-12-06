/* PaperDesk has moved to its own address (PAPERDESK_CONFIG.appUrl). Browsers keep each site's data apart, so desks
 * saved at the old address do not appear at the new one by themselves. This module:
 *
 * - at an old address: shows a banner with "Move my desks", which opens the new address and hands it the desks;
 * - at the new address, opened that way: receives them and asks before replacing what is there.
 *
 * The hand-over is a postMessage exchange between the two windows. Each side accepts a message only from the
 * exact origin it expects, from the exact window it opened (or was opened by), carrying the one-time code from
 * the link. Nothing passes through a server. Sign-ins, API keys and AI models stay behind (they are kept per
 * device and per site, never copied); the new address asks for them again.
 *
 * Where the new address opens without a link back (an installed app on a phone often opens links in another
 * browser), the banner offers a file instead: save the desks to a file here, open it there.
 */
(function (root) {
  'use strict';
  const MSG = { ready: 'paperdesk-move-ready', data: 'paperdesk-move-data', done: 'paperdesk-move-done' };

  /** The move request in the new address's URL, if it comes from an allowed old address. */
  function moveRequest(search, oldOrigins) {
    const q = new URLSearchParams(search || '');
    const from = q.get('move-from') || '', code = q.get('move') || '';
    if (!from || !/^[A-Za-z0-9_-]{16,64}$/.test(code)) return null;
    return (oldOrigins || []).includes(from) ? { from, code } : null;
  }
  /** Where the new address is, as an origin; '' when it is not set or not https (or localhost). */
  function appOrigin(appUrl) {
    try { const u = new URL(appUrl); return u.protocol === 'https:' || u.hostname === 'localhost' ? u.origin : ''; } catch { return ''; }
  }
  const core = { MSG, moveRequest, appOrigin };
  if (typeof module === 'object' && module.exports) { module.exports = core; return; }
  root.PDMove = core;

  const A = root.PaperDeskApp, F = root.PaperDeskFeatures, cfg = root.PAPERDESK_CONFIG || {};
  if (!A || !F) return;
  const APP = appOrigin(cfg.appUrl), OLD = cfg.oldOrigins || [];
  if (!APP) return;
  const here = location.origin;

  if (OLD.includes(here) && here !== APP) oldSide();
  else if (here === APP) newSide();

  /* ---------------------------------------------------------------- the old address */
  function oldSide() {
    const DISMISS = 'pd.move.later';
    let win = null, code = '', timer = 0;
    const el = document.createElement('div');
    el.id = 'move-banner'; el.setAttribute('role', 'region'); el.setAttribute('aria-label', 'PaperDesk has moved');
    el.innerHTML = `<span><b>PaperDesk has moved</b> to <a href="${A.esc(cfg.appUrl)}" target="_blank" rel="noopener">${A.esc(new URL(cfg.appUrl).host)}</a>. Your desks here stay on this device until you move them.</span>
      <button type="button" class="btn" data-move>Move my desks</button>
      <button type="button" class="btn ghost" data-file hidden>Save desks to a file</button>
      <button type="button" class="btn ghost" data-later aria-label="Remind me next time">Later</button>`;
    const say = (html) => { el.querySelector('span').innerHTML = html; };
    const offerFile = () => { el.querySelector('[data-file]').hidden = false; };
    el.querySelector('[data-file]').addEventListener('click', () => F.saveWorkspaceToFile());
    el.querySelector('[data-later]').addEventListener('click', () => { el.hidden = true; try { sessionStorage.setItem(DISMISS, '1'); } catch { /* private mode */ } });
    el.querySelector('[data-move]').addEventListener('click', start);
    try { if (sessionStorage.getItem(DISMISS)) el.hidden = true; } catch { /* private mode */ }
    document.body.appendChild(el);

    function start() {
      const bytes = crypto.getRandomValues(new Uint8Array(18));
      code = btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
      const url = new URL(cfg.appUrl);
      url.searchParams.set('move-from', here); url.searchParams.set('move', code);
      // Not noopener: the new window must be able to answer this one. It is our own app, at an exact origin.
      answered = false;
      win = window.open(url.href, '_blank');
      if (!win) { A.toast('The browser blocked the new window. Allow pop-ups for this site, then try again.'); return; }
      say('Waiting for the new address to open… Keep this window open until it says the desks have arrived.');
      clearTimeout(timer);
      // No answer yet: it may have opened in another browser, with no way back to this window.
      timer = setTimeout(() => {
        if (!code || answered) return;
        offerFile();
        say(`No answer from the new window. If it opened in another browser or app, save your desks to a file here, then open <b>${A.esc(new URL(cfg.appUrl).host)}</b> there and choose <b>Open a file</b>.`);
      }, 15000);
    }
    let answered = false;
    addEventListener('message', (e) => {
      if (!code || e.origin !== APP || e.source !== win || !e.data || e.data.code !== code) return;
      if (e.data.type === MSG.ready) {
        answered = true;
        A.save?.();
        const target = win, sent = code;
        say('Packing your desks…');
        Promise.resolve(F.workspacePayload()).then((payload) => {
          if (code !== sent || win !== target) return;
          target.postMessage({ type: MSG.data, code: sent, payload }, APP);
          say('Sent. Confirm in the new window to finish.');
        });
      } else if (e.data.type === MSG.done) {
        clearTimeout(timer); code = '';
        say(e.data.ok
          ? `Your desks are now at <a href="${A.esc(cfg.appUrl)}" target="_blank" rel="noopener">${A.esc(new URL(cfg.appUrl).host)}</a>. Use that address from now on (install it again if you had installed the app). Sign in to sync and add AI keys there again; nothing here was deleted.`
          : 'The move was cancelled in the new window. Your desks are still here.');
      }
    });
  }

  /* ---------------------------------------------------------------- the new address */
  function newSide() {
    const req = moveRequest(location.search, OLD);
    if (!req) return;
    // The address bar should not keep the one-time code (or re-run the move on reload).
    const clean = new URL(location.href); clean.searchParams.delete('move-from'); clean.searchParams.delete('move');
    history.replaceState(history.state, '', clean.pathname + clean.search + clean.hash);
    const opener = window.opener;
    if (!opener) { askForFile(); return; }
    let handled = false;
    addEventListener('message', async (e) => {
      if (handled || e.origin !== req.from || e.source !== opener || !e.data || e.data.code !== req.code || e.data.type !== MSG.data) return;
      handled = true;
      let ok = false;
      try { ok = !!(await F.restoreWorkspaceJson(String(e.data.payload || ''), 'Your desks from the old address', 'Bring your desks from the old address?')); } catch { ok = false; }
      try { opener.postMessage({ type: MSG.done, code: req.code, ok }, req.from); } catch { /* the old window was closed */ }
      if (ok) A.toast('Your desks are here. Sign in to sync and add any AI keys again on this address.');
    });
    opener.postMessage({ type: MSG.ready, code: req.code }, req.from);
    // The old window may have been closed or navigated meanwhile: then nothing arrives, and a file is the way.
    setTimeout(() => { if (!handled) askForFile(); }, 20000);
  }
  async function askForFile() {
    if (await A.confirmDialog('Bring your desks here', 'This window has no link back to the old address. In the old address, choose “Save desks to a file” in the banner at the top, then open that file here.', 'Open a file…')) F.openWorkspaceFromFile();
  }
})(typeof window !== 'undefined' ? window : globalThis);
