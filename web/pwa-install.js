/* PaperDesk: the install-as-an-app assistant and the install button in the top bar.
   Split out of freeboard_features.js: it needs only the app's own functions (window.PaperDeskApp) and hands what the
   rest needs to window.PaperDeskParts. Loaded before freeboard_features.js. */
(function () {
  'use strict';

  const App = window.PaperDeskApp;
  if (!App) return;

  const {
    $, $$, esc, icon, MOD, uid, clamp, isPhone,
    TYPES, BADGES, B, INKS,
    S, PAL, vpEl,
    save, pushUndo, undo, redo,
    groupNames, gColor, groupTabs,
    activeBoard, viewOf, homeBoard, findNote, ownerBoard, linksFor, visibleNotes,
    addNote, deleteNote, toggleBadge, createLink, viewCenter,
    shortAgo, timeAgo, host, emailOf, nameFromEmail, initials, fileName, pathOf,
    renderAll, renderTopbar, renderGroupBar, renderMain, renderCanvas, renderLinks, renderInk,
    applyTransform, positionNoteBar, drawOverview, renderRail, renderViewers,
    toWorld, zoomStep, resetZoom, fitTo, reveal,
    select, startEdit, commitEdit, switchTo, setTool, setViewGroup,
    openPreview, maximize, toggleTidy,
    toast, openDialog, promptText, confirmDialog,
    linkDialog, editLinkDialog, newDesk, orig
  } = App;

  /* ------------------------------------------------------------------
     14. Desktop & Mobile PWA Installation Assistant + Topbar Button
     ------------------------------------------------------------------ */
  function isStandalonePwa() {
    return window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
  }

  function ensureTopbarInstallBtn() {
    const syncBtn = $('#sync-btn');
    if (!syncBtn || $('#pd-install-btn')) return;
    const btn = document.createElement('button');
    btn.id = 'pd-install-btn';
    btn.className = 'btn ghost';
    btn.style.cssText = 'height:32px;padding:0 10px;font-size:12.5px;gap:6px';
    btn.title = 'Install PaperDesk as a Desktop or Mobile App (PWA)';
    btn.innerHTML = `${icon('download', 's16')}<span class="tidy-label">Install App</span>`;
    btn.addEventListener('click', triggerOrShowPwaInstall);
    syncBtn.parentNode.insertBefore(btn, syncBtn);
    updateInstallBtnState();
  }

  function updateInstallBtnState() {
    const btn = $('#pd-install-btn');
    if (!btn) return;
    if (isStandalonePwa()) {
      btn.style.display = 'none';
      return;
    }
    btn.style.display = '';
    const hasPrompt = !!App.getInstallPrompt?.();
    if (hasPrompt) {
      btn.className = 'btn primary';
      btn.style.height = '32px';
    } else {
      btn.className = 'btn ghost';
    }
  }

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    App.setInstallPrompt?.(e);
    updateInstallBtnState();
  });

  window.addEventListener('appinstalled', () => {
    App.setInstallPrompt?.(null);
    updateInstallBtnState();
    toast('PaperDesk installed as an app!');
  });

  async function triggerOrShowPwaInstall() {
    const promptEv = App.getInstallPrompt?.();
    if (promptEv) {
      try {
        promptEv.prompt();
        const choice = await promptEv.userChoice;
        if (choice?.outcome === 'accepted') {
          App.setInstallPrompt?.(null);
          updateInstallBtnState();
        }
        return;
      } catch {}
    }

    const isFile = location.protocol === 'file:';
    const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    const isAndroid = /Android/i.test(navigator.userAgent);
    const shareUrl = !isFile ? location.href.split('?')[0] : 'http://localhost:8080';

    openDialog(`
      <h2>${icon('download', 's18')} Install PaperDesk (Desktop & Mobile PWA)</h2>
      ${isStandalonePwa()
        ? `<div style="padding:10px 12px;border-radius:10px;background:var(--green-bg);color:var(--green);font-weight:600;font-size:13px">✓ PaperDesk is currently running as an installed standalone app!</div>`
        : isFile
        ? `<div style="padding:10px 12px;border-radius:10px;background:var(--amber-bg);color:var(--amber);font-size:12.5px;line-height:1.45">
             <b>Opened via <code>file:///</code>:</b> Browsers require <code>http://localhost</code> or <code>https://</code> to enable 1-click PWA installation and offline Service Workers.<br/>
             Double-click <b><code>Start_PaperDesk_PWA.bat</code></b> in your project folder to launch PaperDesk on <code>http://localhost:8080</code> (and on your Wi-Fi LAN for mobile phones).
           </div>`
        : `<p>Install PaperDesk so it launches in its own standalone window with offline support and taskbar / home-screen shortcuts.</p>`
      }
      <div style="display:flex;flex-direction:column;gap:10px;font-size:12.5px;color:var(--ink-2)">
        <div style="padding:10px 12px;border-radius:10px;background:var(--surface-2);border:1px solid var(--line)">
          <b style="color:var(--ink);display:block;margin-bottom:3px">💻 Desktop (Chrome / Edge on Windows, macOS, Linux)</b>
          Click the <b>Install PaperDesk</b> icon (${icon('download', 's12')}) on the right side of the browser address bar, or open the browser menu <b>⋮ → Save and share → Install PaperDesk…</b>
        </div>
        <div style="padding:10px 12px;border-radius:10px;background:var(--surface-2);border:1px solid var(--line);display:flex;gap:12px;align-items:center">
          <div style="flex:1">
            <b style="color:var(--ink);display:block;margin-bottom:3px">📱 Mobile (${isIOS ? 'iPhone / iPad Safari' : isAndroid ? 'Android Chrome' : 'iOS & Android'})</b>
            <div><b>Android (Chrome / Edge):</b> Tap <b>⋮ → Add to Home screen / Install app</b>.</div>
            <div style="margin-top:3px"><b>iPhone / iPad (Safari):</b> Tap the <b>Share</b> button (⬆️) at the bottom/top of Safari, then tap <b>Add to Home Screen</b>.</div>
          </div>
          ${!isFile ? `<button type="button" class="btn" data-copy-url="${esc(shareUrl)}" style="flex:none">${icon('copy', 's14')}Copy link</button>` : ''}
        </div>
      </div>
      <div class="actions">
        <button class="btn primary" value="ok">Done</button>
      </div>
    `, (dl) => {
      dl.querySelector('[data-copy-url]')?.addEventListener('click', (e) => {
        const url = e.currentTarget.dataset.copyUrl;
        navigator.clipboard?.writeText(url).then(() => toast('Link copied: open it on your phone'), () => toast(url));
      });
    });
  }

  ensureTopbarInstallBtn();

  (window.PaperDeskParts = window.PaperDeskParts || {}).pwa = { install: triggerOrShowPwaInstall };
})();
