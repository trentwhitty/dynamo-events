// Pulls the public events feed (Apps Script web app) and writes
// events.json (read by index.html) and events.ics (calendar subscription).
// Usage: EVENTS_FEED_URL=https://script.google.com/macros/s/.../exec node scripts/build.mjs
import { writeFileSync, readFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';

const FEED = process.env.EVENTS_FEED_URL;
const SRC = process.env.EVENTS_SOURCE_FILE; // optional local JSON for testing
const TZ = 'America/New_York';
const SITE = 'Dynamo Collectibles';
const LOCATION = 'Dynamo Collectibles, 4150 Cleveland Ave, Fort Myers, FL 33901';

let data;
if (SRC) data = JSON.parse(readFileSync(SRC, 'utf8'));
else {
  if (!FEED) throw new Error('EVENTS_FEED_URL is not set');
  const res = await fetch(FEED, { redirect: 'follow' });
  if (!res.ok) throw new Error(`Feed returned ${res.status}`);
  data = await res.json();
}
if (!data || !Array.isArray(data.events)) throw new Error('Feed has no events array');

const norm = (e) => ({
  game: String(e.game || 'Other'),
  title: String(e.title || '').trim(),
  date: e.date || null,
  dateText: e.dateText || '',
  fee: normFee(e.fee),
  registration: normTime(e.registration),
  start: normTime(e.start),
});

// Manually-added events (events-manual.json) are merged in and survive every
// daily rebuild. A manual event with the same game+title+date as a sheet event
// wins, so you can also override a sheet row here.
let manual = [];
if (existsSync('events-manual.json')) {
  try {
    const m = JSON.parse(readFileSync('events-manual.json', 'utf8'));
    manual = (Array.isArray(m) ? m : m.events || []).map(norm).filter((e) => e.title);
  } catch (err) { console.warn('events-manual.json skipped:', err.message); }
}
const key = (e) => `${e.game}|${e.title}|${e.date || e.dateText}`.toLowerCase();
const manualKeys = new Set(manual.map(key));

// Events to drop from the public page (events-hidden.json): a list of title
// strings, or {title, date?} objects. Matched case-insensitively on the title.
// Lets us hide a sheet row without editing Dynamo's doc; survives daily syncs.
let hidden = [];
if (existsSync('events-hidden.json')) {
  try {
    const h = JSON.parse(readFileSync('events-hidden.json', 'utf8'));
    hidden = (Array.isArray(h) ? h : []).map((x) => (typeof x === 'string' ? { title: x } : x))
      .filter((x) => x && x.title);
  } catch (err) { console.warn('events-hidden.json skipped:', err.message); }
}
const isHidden = (e) => hidden.some((h) =>
  e.title.toLowerCase() === String(h.title).toLowerCase() && (!h.date || h.date === e.date));

const feed = data.events.map(norm).filter((e) => e.title && !manualKeys.has(key(e)) && !isHidden(e));
const events = [...feed, ...manual];

const out = { updated: data.updated || new Date().toISOString(), events };
const json = JSON.stringify(out, null, 2) + '\n';

// Only rewrite when the events changed, so the daily job doesn't commit noise.
const prev = existsSync('events.json') ? JSON.parse(readFileSync('events.json', 'utf8')) : null;
if (prev && JSON.stringify(prev.events) === JSON.stringify(events)) {
  console.log(`No changes (${events.length} events).`);
  process.exit(0);
}
writeFileSync('events.json', json);
writeFileSync('events.ics', toICS(events));
console.log(`Wrote ${events.length} events.`);

function normFee(f) {
  const s = String(f || '').trim();
  if (!s) return '';
  if (/^\$?0(\.0+)?$/.test(s)) return 'Free';
  // A bare number (some tabs store the fee unformatted, e.g. "5") -> "$5.00"
  if (/^\d+(\.\d+)?$/.test(s)) return Number(s) === 0 ? 'Free' : '$' + Number(s).toFixed(2);
  return s;
}

// Some tabs store times as a spreadsheet serial fraction (0.7916667 = 7:00 PM)
// instead of "7:00 PM". Convert any bare 0-1 decimal to a clock time; leave
// real strings ("5:45PM-6:45PM", "10:30 AM - 11:30 AM") untouched.
function normTime(v) {
  const s = String(v == null ? '' : v).trim();
  if (!s) return '';
  if (/^\d*\.\d+$/.test(s)) {
    const frac = Number(s);
    if (frac >= 0 && frac < 1) {
      let mins = Math.round(frac * 24 * 60);
      let h = Math.floor(mins / 60), m = mins % 60;
      const ap = h >= 12 ? 'PM' : 'AM';
      let h12 = h % 12; if (h12 === 0) h12 = 12;
      return `${h12}:${String(m).padStart(2, '0')} ${ap}`;
    }
  }
  return s;
}

export function parseTime(s) {
  const m = String(s || '').match(/(\d{1,2})(?::(\d{2}))?\s*([ap])\.?m?/i) || String(s || '').match(/(\d{1,2}):(\d{2})/);
  if (!m) return null;
  let h = +m[1];
  const min = +(m[2] || 0);
  const ap = m[3] ? m[3].toLowerCase() : null;
  if (ap === 'p' && h < 12) h += 12;
  if (ap === 'a' && h === 12) h = 0;
  if (!ap && h >= 1 && h <= 8) h += 12; // "7:00" at a card shop means evening
  if (h > 23 || min > 59) return null;
  return { h, min };
}

function toICS(list) {
  const pad = (n) => String(n).padStart(2, '0');
  const esc = (s) => String(s).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n');
  const fold = (line) => {
    const parts = [];
    while (line.length > 74) { parts.push(line.slice(0, 74)); line = ' ' + line.slice(74); }
    parts.push(line);
    return parts.join('\r\n');
  };
  const now = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
  const lines = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Dynamo Collectibles//Events//EN',
    'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    `X-WR-CALNAME:${SITE} Events`, `X-WR-TIMEZONE:${TZ}`,
    'REFRESH-INTERVAL;VALUE=DURATION:PT12H', 'X-PUBLISHED-TTL:PT12H',
    'BEGIN:VTIMEZONE', `TZID:${TZ}`,
    'BEGIN:DAYLIGHT', 'TZOFFSETFROM:-0500', 'TZOFFSETTO:-0400', 'TZNAME:EDT',
    'DTSTART:19700308T020000', 'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU', 'END:DAYLIGHT',
    'BEGIN:STANDARD', 'TZOFFSETFROM:-0400', 'TZOFFSETTO:-0500', 'TZNAME:EST',
    'DTSTART:19701101T020000', 'RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU', 'END:STANDARD',
    'END:VTIMEZONE',
  ];
  for (const e of list) {
    if (!e.date) continue;
    const ymd = e.date.replace(/-/g, '');
    const uid = createHash('sha1').update(`${e.game}|${e.title}|${e.date}`).digest('hex').slice(0, 16);
    const t = parseTime(e.start) || parseTime(e.registration);
    const desc = [
      `Game: ${e.game}`,
      e.start && `Starts: ${e.start}`,
      e.registration && `Registration: ${e.registration}`,
      e.fee && `Entry: ${e.fee}`,
    ].filter(Boolean).join('\n');
    lines.push('BEGIN:VEVENT', `UID:${uid}@dynamo-events`, `DTSTAMP:${now}`);
    if (t) {
      const endH = Math.min(t.h + 4, 23);
      lines.push(`DTSTART;TZID=${TZ}:${ymd}T${pad(t.h)}${pad(t.min)}00`);
      lines.push(`DTEND;TZID=${TZ}:${ymd}T${pad(endH)}${pad(endH === 23 ? 59 : t.min)}00`);
    } else {
      const d = new Date(e.date + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + 1);
      lines.push(`DTSTART;VALUE=DATE:${ymd}`, `DTEND;VALUE=DATE:${d.toISOString().slice(0, 10).replace(/-/g, '')}`);
    }
    lines.push(`SUMMARY:${esc(e.title)}`, `DESCRIPTION:${esc(desc)}`, `LOCATION:${esc(LOCATION)}`, `CATEGORIES:${esc(e.game)}`, 'END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.map(fold).join('\r\n') + '\r\n';
}
