/* PaperDesk Kanban on a phone.
 * - Every pop-up menu (card actions, "Move to column", column options) becomes a bottom sheet with large tap rows
 *   and a dimmed backdrop (kanban-phone.css does the layout; this file adds the backdrop).
 * - The Kanban board gets a strip of column chips under the header: tap one to jump to that column.
 * Nothing changes on wider screens.
 */
(function () {
  const A = window.PaperDeskApp;
  if (!A) return;
  const { $, $$, esc, isPhone } = A;

  /* ---- backdrop behind the menu sheet ---- */
  const menu = $('#menu');
  const scrim = document.createElement('div');
  scrim.className = 'menu-scrim'; scrim.hidden = true;
  menu.parentNode.insertBefore(scrim, menu);
  new MutationObserver(() => { scrim.hidden = !(isPhone() && menu.classList.contains('show')); })
    .observe(menu, { attributes: true, attributeFilter: ['class'] });

  /* ---- column chips ---- */
  function addStrip() {
    if (!isPhone()) return;
    const kb = $('#structured .kb'); if (!kb || $('.kb-jump', kb)) return;
    const cols = $$('.kb-col', kb); if (cols.length < 2) return;
    const strip = document.createElement('div');
    strip.className = 'kb-jump'; strip.setAttribute('role', 'tablist'); strip.setAttribute('aria-label', 'Jump to column');
    strip.innerHTML = cols.map((c, i) => `<button type="button" role="tab" data-jump="${i}" style="--kc:${esc(c.style.getPropertyValue('--kc'))}"><i></i>${esc($('.kb-col-title', c)?.textContent || '')}<small>${esc($('.kb-count', c)?.textContent || '')}</small></button>`).join('');
    const scroller = $('.kb-cols', kb);
    kb.insertBefore(strip, scroller);
    const mark = () => {
      const at = Math.round(scroller.scrollLeft / Math.max(1, cols[0].offsetWidth + 10));
      strip.querySelectorAll('button').forEach((b, i) => b.setAttribute('aria-selected', String(i === Math.min(at, cols.length - 1))));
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

  window.PaperDeskKanbanPhone = { addStrip };
})();
