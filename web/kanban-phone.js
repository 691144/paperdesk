/* PaperDesk Kanban on a phone.
 * - Kanban's own pop-up menus (column options, "Add to this column", the canvas column chip's "Move to column")
 *   become bottom sheets with large tap rows and a dimmed backdrop. kanban-phone.css does the layout; this file
 *   marks the menu (class kb-sheet) when it was opened from the board, a frame or a column chip, and adds the
 *   backdrop. Menus opened anywhere else in the app keep their normal look.
 * - The Kanban board gets a strip of column chips under the header: tap one to jump to that column. It is a
 *   group of buttons (the current column is marked aria-current), not tabs: the columns stay side by side.
 * Nothing changes on wider screens.
 */
(function () {
  const A = window.PaperDeskApp;
  if (!A) return;
  const { $, $$, esc, isPhone } = A;

  /* ---- Kanban menus as a sheet, with a backdrop ---- */
  const menu = $('#menu');
  const scrim = document.createElement('div');
  scrim.className = 'menu-scrim'; scrim.hidden = true;
  menu.parentNode.insertBefore(scrim, menu);
  // Where the last press, key or right-click happened: a menu that opens right after belongs to it.
  let fromKanban = false;
  const note = (e) => { fromKanban = !!e.target.closest?.('#structured .kb, .col-chip, .fence'); };
  for (const type of ['pointerdown', 'keydown', 'contextmenu']) document.addEventListener(type, note, true);
  new MutationObserver(() => {
    const open = menu.classList.contains('show');
    const sheet = open && isPhone() && fromKanban;
    menu.classList.toggle('kb-sheet', sheet);   // no change, no new mutation: this cannot loop
    scrim.hidden = !sheet;
  }).observe(menu, { attributes: true, attributeFilter: ['class'] });

  /* ---- column chips ---- */
  function addStrip() {
    if (!isPhone()) return;
    const kb = $('#structured .kb'); if (!kb || $('.kb-jump', kb)) return;
    const cols = $$('.kb-col', kb); if (cols.length < 2) return;
    const strip = document.createElement('div');
    strip.className = 'kb-jump'; strip.setAttribute('role', 'group'); strip.setAttribute('aria-label', 'Jump to column');
    strip.innerHTML = cols.map((c, i) => `<button type="button" data-jump="${i}" style="--kc:${esc(c.style.getPropertyValue('--kc'))}"><i></i>${esc($('.kb-col-title', c)?.textContent || '')}<small>${esc($('.kb-count', c)?.textContent || '')}</small></button>`).join('');
    const scroller = $('.kb-cols', kb);
    kb.insertBefore(strip, scroller);
    // The current column is the first one whose right edge is past the scroller's left edge. Measured, not
    // worked out from one column's width, because collapsed columns are much narrower than open ones.
    const mark = () => {
      const left = scroller.getBoundingClientRect().left + 12;
      let at = cols.findIndex((c) => c.getBoundingClientRect().right > left + 1);
      if (at < 0) at = cols.length - 1;
      strip.querySelectorAll('button').forEach((b, i) => { if (i === at) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current'); });
    };
    strip.addEventListener('click', (e) => {
      const b = e.target.closest('[data-jump]'); if (!b) return;
      const col = cols[+b.dataset.jump];
      scroller.scrollTo({ left: col.offsetLeft - scroller.offsetLeft - 12, behavior: 'smooth' });
    });
    scroller.addEventListener('scroll', mark, { passive: true });
    mark();
  }
  new MutationObserver(() => requestAnimationFrame(addStrip)).observe($('#structured'), { childList: true });
  addStrip();
})();
