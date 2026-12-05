/**
 * Dynamo Collectibles: public events feed.
 *
 * Paste into the "Events and Marketing" sheet (Extensions > Apps Script) and
 * deploy as a Web app (Execute as: Me, Who has access: Anyone).
 *
 * It returns ONLY customer-facing fields (event, game, date, entry fee,
 * registration time, start time) for rows that are GM-approved, not marked
 * [HIDDEN] and not in the past. Channels, approvals and Graphic & Copy Notes
 * are never sent.
 */

function doGet() {
  return ContentService
    .createTextOutput(JSON.stringify(buildPublicEvents()))
    .setMimeType(ContentService.MimeType.JSON);
}

function buildPublicEvents() {
  const ss = SpreadsheetApp.getActive();
  const tz = ss.getSpreadsheetTimeZone();
  const today = Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd');
  const events = [];

  ss.getSheets().forEach(function (sh) {
    let vals, disp;
    try {
      const rng = sh.getDataRange();
      vals = rng.getValues();
      disp = rng.getDisplayValues();
    } catch (err) {
      return; // canvas / non-grid tabs
    }
    if (!vals || vals.length < 2) return;

    const head = disp[0].map(function (s) { return String(s).trim().toLowerCase(); });
    const col = function (prefix) {
      return head.findIndex(function (h) { return h.indexOf(prefix) === 0; });
    };
    const c = {
      event: col('event'), date: col('date'), fee: col('entry fee'),
      reg: col('registration'), start: col('event start'),
      approval: col('gm approval'), notes: col('graphic')
    };
    if (c.event < 0 || c.date < 0 || c.approval < 0) return;

    const game = sh.getName().replace(/\s*events?\s*$/i, '').trim() || 'Other';
    const cell = function (r, i) { return i < 0 ? '' : clean(disp[r][i]); };

    for (let r = 1; r < vals.length; r++) {
      const title = cell(r, c.event);
      if (!title) continue;
      if (cell(r, c.approval).toLowerCase() !== 'approved') continue;
      if (/\[hidden\]|do not copy|not ready|do not post|not for public|coming soon/i.test(cell(r, c.notes))) continue;

      let date = '';
      const raw = vals[r][c.date];
      if (raw instanceof Date) {
        date = Utilities.formatDate(raw, tz, 'yyyy-MM-dd');
      } else {
        const m = String(disp[r][c.date]).match(/\d{4}-\d{2}-\d{2}/);
        if (m) date = m[0];
      }

      // The date cell may be a single date ("2026-12-06"), a recurring rule
      // ("Starts 2026-11-18 • Every Wednesday") or a dated range
      // ("Starts 2026-11-14 to 2026-12-19 (Every Saturday)"). Pass the raw
      // text through so the site can expand recurring events into every date;
      // only drop events that are definitely over.
      const rawDate = cell(r, c.date);
      const recurring = /every\s+(sun|mon|tue|wed|thu|fri|sat)/i.test(rawDate);
      const allDates = rawDate.match(/\d{4}-\d{2}-\d{2}/g) || [];
      const endDate = allDates.length >= 2 ? allDates[allDates.length - 1] : '';
      if (recurring || allDates.length >= 2) {
        if (endDate && endDate < today) continue;   // the series has ended
      } else if (date && date < today) {
        continue;                                    // a one-off that has passed
      }

      events.push({
        game: game,
        title: title,
        date: date || null,
        dateText: date ? '' : rawDate,
        dateRaw: rawDate,
        fee: cell(r, c.fee),
        registration: cell(r, c.reg),
        start: cell(r, c.start)
      });
    }
  });

  events.sort(function (a, b) {
    return (a.date || '9999').localeCompare(b.date || '9999');
  });
  return { updated: new Date().toISOString(), timezone: tz, events: events };
}

function clean(v) {
  const s = String(v == null ? '' : v).replace(/\s+/g, ' ').trim();
  return /^(na|n\/a|tbd|-)$/i.test(s) ? '' : s;
}
