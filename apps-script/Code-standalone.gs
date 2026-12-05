/**
 * Dynamo Collectibles: public events feed (standalone).
 * Reads the Events and Marketing sheet by ID and returns ONLY
 * customer-facing fields for approved, non-hidden, upcoming events.
 */
var SHEET_ID = '1TpfOQk1QpG4B0uZR9ngqRYGZ0keQle-CrnBFhZpdU34';

function doGet() {
  return ContentService
    .createTextOutput(JSON.stringify(buildPublicEvents()))
    .setMimeType(ContentService.MimeType.JSON);
}

function buildPublicEvents() {
  var ss = SpreadsheetApp.openById(SHEET_ID);
  var tz = ss.getSpreadsheetTimeZone();
  var today = Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd');
  var events = [];

  ss.getSheets().forEach(function (sh) {
    var vals, disp;
    try {
      var rng = sh.getDataRange();
      vals = rng.getValues();
      disp = rng.getDisplayValues();
    } catch (err) { return; }
    if (!vals || vals.length < 2) return;

    var head = disp[0].map(function (s) { return String(s).trim().toLowerCase(); });
    var col = function (prefix) {
      return head.findIndex(function (h) { return h.indexOf(prefix) === 0; });
    };
    var c = {
      event: col('event'), date: col('date'), fee: col('entry fee'),
      reg: col('registration'), start: col('event start'),
      approval: col('gm approval'), notes: col('graphic')
    };
    if (c.event < 0 || c.date < 0 || c.approval < 0) return;

    var game = sh.getName().replace(/\s*events?\s*$/i, '').trim() || 'Other';
    var cell = function (r, i) { return i < 0 ? '' : clean(disp[r][i]); };

    for (var r = 1; r < vals.length; r++) {
      var title = cell(r, c.event);
      if (!title) continue;
      if (cell(r, c.approval).toLowerCase() !== 'approved') continue;
      if (/\[hidden\]|do not copy|not ready|do not post|not for public|coming soon/i.test(cell(r, c.notes))) continue;

      var date = '';
      var raw = vals[r][c.date];
      if (raw instanceof Date) {
        date = Utilities.formatDate(raw, tz, 'yyyy-MM-dd');
      } else {
        var m = String(disp[r][c.date]).match(/\d{4}-\d{2}-\d{2}/);
        if (m) date = m[0];
      }

      // The date cell may be a single date, a recurring rule
      // ("Starts 2026-11-18 • Every Wednesday") or a dated range
      // ("Starts 2026-11-14 to 2026-12-19 (Every Saturday)"). Pass the raw
      // text through so the site can expand recurring events into every date;
      // only drop events that are definitely over.
      var rawDate = cell(r, c.date);
      var recurring = /every\s+(sun|mon|tue|wed|thu|fri|sat)/i.test(rawDate);
      var allDates = rawDate.match(/\d{4}-\d{2}-\d{2}/g) || [];
      var endDate = allDates.length >= 2 ? allDates[allDates.length - 1] : '';
      if (recurring || allDates.length >= 2) {
        if (endDate && endDate < today) continue;
      } else if (date && date < today) {
        continue;
      }

      events.push({
        game: game, title: title,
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
  var s = String(v == null ? '' : v).replace(/\s+/g, ' ').trim();
  return /^(na|n\/a|tbd|-)$/i.test(s) ? '' : s;
}
