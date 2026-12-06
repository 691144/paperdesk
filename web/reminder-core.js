/* PaperDesk reminder rules — when a reminder note rings. No DOM code, so the same rules run
 * in the browser and in Node tests.
 *
 * A reminder note's meta may carry:
 *   time24:  'HH:MM'          the time it rings
 *   dateIso: 'YYYY-MM-DD'     the day (absent = every day it is armed)
 *   repeat:  'once' | 'daily'
 *   armed:   false            muted
 *   lastFiredKey: 'YYYY-MM-DD HH:MM'   the last time it rang, so it rings once per due time
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PDReminderCore = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const pad2 = (v) => String(v).padStart(2, '0');
  const isoOf = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  const hhmmOf = (d) => `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  /** 'YYYY-MM-DD HH:MM' on this device's calendar and clock. */
  const minuteKey = (d = new Date()) => `${isoOf(d)} ${hhmmOf(d)}`;
  const minutes = (t) => +t.slice(0, 2) * 60 + +t.slice(3, 5);

  /** The reminder's time as 'HH:MM': meta.time24, else a time written in alarmTime or the title, else ''. */
  function timeOf(meta = {}, title = '') {
    if (/^\d{1,2}:\d{2}$/.test(meta.time24 || '')) return meta.time24.padStart(5, '0');
    const m = String(meta.alarmTime || title || '').match(/(\d{1,2}):(\d{2})/);
    return m ? `${pad2(m[1])}:${m[2]}` : '';
  }

  /**
   * The key of the due time that should ring now, or null.
   * A reminder rings when its time has come today (or on its date) and it has not rung for that time yet.
   * One that was missed (a sleeping laptop, a background tab) still rings, late, up to `lateMin` minutes after.
   */
  function dueKey(meta = {}, title = '', now = new Date(), lateMin = 120) {
    if (meta.armed === false) return null;
    const tm = timeOf(meta, title);
    if (!tm) return null;
    // Check today and, for a time just before midnight, yesterday too (late ringing crosses midnight).
    for (const back of [0, 1]) {
      const day = new Date(now); day.setDate(day.getDate() - back);
      const dIso = isoOf(day);
      const onDay = !meta.dateIso || meta.dateIso === dIso || meta.repeat === 'daily';
      if (!onDay) continue;
      const late = (back ? 1440 : 0) + minutes(hhmmOf(now)) - minutes(tm);
      if (late < 0 || late > lateMin) continue;
      const key = `${dIso} ${tm}`;
      if (meta.lastFiredKey === key) return null;
      // A daily reminder set up today for an earlier time does not ring for that earlier time.
      if (meta.repeat === 'daily' && meta.dateIso && dIso < meta.dateIso) continue;
      return key;
    }
    return null;
  }

  /** Whether a reminder set to `tm` on `dateIso` is already in the past (so setting it should not ring at once). */
  function isPast(dateIso, tm, now = new Date()) {
    if (!/^\d{2}:\d{2}$/.test(tm || '')) return false;
    const day = dateIso || isoOf(now);
    return `${day} ${tm}` <= minuteKey(now);
  }

  return { timeOf, dueKey, isPast, minuteKey, isoOf };
});
