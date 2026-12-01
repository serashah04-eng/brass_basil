import ExcelJS from 'exceljs';

export type Issue = { code: string; message: string; sheet?: string; row?: number; column?: string };

export type ParsedEvent = {
  event_id: string;
  event_name: string;
  venue_capacity: number;
  host_email: string;
  reminder_gap_minutes: number;
  rsvp_window_minutes: number;
};
export type ParsedGuest = { guest_id: string; name: string; email: string; vip: boolean; row: number };

export type ParseResult = {
  ok: boolean;
  event: Partial<ParsedEvent>;
  guests: ParsedGuest[];
  errors: Issue[];
  warnings: Issue[];
};

export const MAX_GUESTS = 300;
export const MAX_FILE_BYTES = 2 * 1024 * 1024;

const EMAIL_RE = /^[^\s@<>(),;:"\[\]]+@[^\s@<>(),;:"\[\]]+\.[A-Za-z]{2,}$/;
export const isEmail = (s: string) => EMAIL_RE.test(s);

const norm = (s: unknown) => String(s ?? '').trim().toLowerCase().replace(/[\s\-]+/g, '_');

const GUEST_COLS: Record<string, string[]> = {
  guest_id: ['guest_id', 'id', 'guestid', 'guest'],
  name: ['name', 'guest_name', 'full_name'],
  email: ['email', 'email_address', 'guest_email', 'e_mail'],
  vip: ['vip', 'is_vip'],
};
const EVENT_COLS: Record<string, string[]> = {
  event_id: ['event_id', 'eventid', 'id'],
  event_name: ['event_name', 'name', 'event'],
  venue_capacity: ['venue_capacity', 'capacity'],
  host_email: ['host_email', 'host', 'host_email_address'],
  reminder_gap_minutes: ['reminder_gap_minutes', 'reminder_gap', 'reminder_minutes', 'reminder_gap_mins'],
  rsvp_window_minutes: ['rsvp_window_minutes', 'rsvp_window', 'window_minutes', 'rsvp_window_mins'],
};

function cellText(v: ExcelJS.CellValue): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'string') return v.trim();
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  if (v instanceof Date) return v.toISOString();
  if (typeof v === 'object') {
    const o = v as unknown as Record<string, unknown>;
    if ('text' in o && typeof o.text === 'string') return o.text.trim(); // hyperlink
    if ('richText' in o && Array.isArray(o.richText)) return (o.richText as { text: string }[]).map((r) => r.text).join('').trim();
    if ('result' in o) return cellText(o.result as ExcelJS.CellValue); // formula
    if ('hyperlink' in o && typeof o.hyperlink === 'string') return o.hyperlink.replace(/^mailto:/i, '').trim();
  }
  return String(v).trim();
}

function findSheet(wb: ExcelJS.Workbook, names: string[]) {
  return wb.worksheets.find((ws) => names.includes(norm(ws.name)));
}

/** Reads a sheet as header-keyed rows. Returns column map + data rows (blank rows dropped). */
function readTable(ws: ExcelJS.Worksheet, spec: Record<string, string[]>) {
  // header = first non-empty row
  let headerRow = 0;
  const maxRow = ws.actualRowCount ? ws.rowCount : 0;
  for (let r = 1; r <= Math.min(maxRow, 10); r++) {
    const vals = (ws.getRow(r).values as ExcelJS.CellValue[]).slice(1).map(cellText);
    if (vals.some((x) => x)) { headerRow = r; break; }
  }
  const colIndex: Record<string, number> = {};
  const extras: string[] = [];
  if (headerRow) {
    const hv = ws.getRow(headerRow).values as ExcelJS.CellValue[];
    for (let c = 1; c < hv.length; c++) {
      const h = norm(cellText(hv[c]));
      if (!h) continue;
      const key = Object.keys(spec).find((k) => spec[k].includes(h) && colIndex[k] === undefined);
      if (key) colIndex[key] = c;
      else extras.push(cellText(hv[c]));
    }
  }
  const rows: { row: number; values: Record<string, string> }[] = [];
  if (headerRow) {
    for (let r = headerRow + 1; r <= ws.rowCount; r++) {
      const row = ws.getRow(r);
      const values: Record<string, string> = {};
      let any = false;
      for (const k of Object.keys(colIndex)) {
        values[k] = cellText(row.getCell(colIndex[k]).value);
        if (values[k]) any = true;
      }
      if (any) rows.push({ row: r, values });
    }
  }
  return { headerRow, colIndex, extras, rows };
}

function parseIntStrict(s: string): number | null {
  if (!/^\s*\d+(\.0+)?\s*$/.test(s)) return null;
  return parseInt(s, 10);
}

function parseVip(s: string): boolean | null {
  const v = s.trim().toLowerCase();
  if (['yes', 'y', 'true', '1', 'vip'].includes(v)) return true;
  if (['no', 'n', 'false', '0', ''].includes(v)) return false;
  return null;
}

export async function parseWorkbook(buf: ArrayBuffer | Buffer): Promise<ParseResult> {
  const errors: Issue[] = [];
  const warnings: Issue[] = [];
  const event: Partial<ParsedEvent> = {};
  const guests: ParsedGuest[] = [];
  const fail = () => ({ ok: false, event, guests, errors, warnings });

  const bytes = Buffer.from(buf as ArrayBuffer);
  if (bytes.length === 0) { errors.push({ code: 'FILE_EMPTY', message: 'The uploaded file is empty.' }); return fail(); }
  if (bytes.length > MAX_FILE_BYTES) { errors.push({ code: 'FILE_TOO_LARGE', message: 'The file is larger than 2 MB.' }); return fail(); }
  if (!(bytes[0] === 0x50 && bytes[1] === 0x4b)) {
    errors.push({ code: 'NOT_XLSX', message: 'The file is not an Excel .xlsx workbook. Please upload the Basil & Brass template saved as .xlsx.' });
    return fail();
  }
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(bytes as unknown as ArrayBuffer);
  } catch {
    errors.push({ code: 'FILE_UNREADABLE', message: 'The Excel file could not be opened. It may be damaged.' });
    return fail();
  }

  const gs = findSheet(wb, ['guests', 'guest', 'guest_list', 'guestlist']);
  const es = findSheet(wb, ['event', 'events', 'event_details']);
  if (!gs) errors.push({ code: 'SHEET_MISSING', sheet: 'Guests', message: 'The "Guests" sheet is missing.' });
  if (!es) errors.push({ code: 'SHEET_MISSING', sheet: 'Event', message: 'The "Event" sheet is missing.' });

  // ---- Event sheet
  if (es) {
    const t = readTable(es, EVENT_COLS);
    for (const k of Object.keys(EVENT_COLS)) {
      if (t.colIndex[k] === undefined) errors.push({ code: 'COLUMN_MISSING', sheet: 'Event', column: k, message: `The Event sheet has no "${k}" column.` });
    }
    if (t.rows.length === 0) {
      errors.push({ code: 'EVENT_ROW_MISSING', sheet: 'Event', message: 'The Event sheet has no event details row.' });
    } else {
      if (t.rows.length > 1) errors.push({ code: 'EVENT_ROW_MULTIPLE', sheet: 'Event', message: `The Event sheet must have exactly one event row; found ${t.rows.length}.` });
      const { row, values: v } = t.rows[0];
      const at = (column: string) => ({ sheet: 'Event', row, column });
      if (t.colIndex.event_id !== undefined) {
        if (!v.event_id) errors.push({ code: 'EVENT_ID_MISSING', ...at('event_id'), message: 'The event has no event_id.' });
        else if (!/^[A-Za-z0-9][A-Za-z0-9_\-.]{0,39}$/.test(v.event_id)) errors.push({ code: 'EVENT_ID_INVALID', ...at('event_id'), message: `event_id "${v.event_id}" must be letters, numbers, - or _ (max 40).` });
        else event.event_id = v.event_id;
      }
      if (t.colIndex.event_name !== undefined) {
        if (!v.event_name) errors.push({ code: 'EVENT_NAME_MISSING', ...at('event_name'), message: 'The event has no event_name.' });
        else event.event_name = v.event_name.slice(0, 120);
      }
      if (t.colIndex.venue_capacity !== undefined) {
        const n = parseIntStrict(v.venue_capacity);
        if (n === null || n < 1) errors.push({ code: 'CAPACITY_INVALID', ...at('venue_capacity'), message: `venue_capacity must be a whole number of at least 1 (got "${v.venue_capacity}").` });
        else event.venue_capacity = n;
      }
      if (t.colIndex.host_email !== undefined) {
        if (!v.host_email) errors.push({ code: 'HOST_EMAIL_MISSING', ...at('host_email'), message: 'The event has no host_email, so there is nobody to report to.' });
        else if (!isEmail(v.host_email)) errors.push({ code: 'HOST_EMAIL_INVALID', ...at('host_email'), message: `host_email "${v.host_email}" is not a valid email address.` });
        else event.host_email = v.host_email.trim();
      }
      if (t.colIndex.reminder_gap_minutes !== undefined) {
        const n = parseIntStrict(v.reminder_gap_minutes);
        if (n === null || n < 1) errors.push({ code: 'REMINDER_GAP_INVALID', ...at('reminder_gap_minutes'), message: `reminder_gap_minutes must be a whole number of at least 1 (got "${v.reminder_gap_minutes}").` });
        else event.reminder_gap_minutes = n;
      }
      if (t.colIndex.rsvp_window_minutes !== undefined) {
        const n = parseIntStrict(v.rsvp_window_minutes);
        if (n === null || n < 1) errors.push({ code: 'RSVP_WINDOW_INVALID', ...at('rsvp_window_minutes'), message: `rsvp_window_minutes must be a whole number of at least 1 (got "${v.rsvp_window_minutes}").` });
        else event.rsvp_window_minutes = n;
      }
    }
  }

  // ---- Guests sheet
  if (gs) {
    const t = readTable(gs, GUEST_COLS);
    for (const k of ['guest_id', 'name', 'email']) {
      if (t.colIndex[k] === undefined) errors.push({ code: 'COLUMN_MISSING', sheet: 'Guests', column: k, message: `The Guests sheet has no "${k}" column.` });
    }
    if (t.colIndex.vip === undefined) warnings.push({ code: 'VIP_COLUMN_MISSING', sheet: 'Guests', message: 'No "vip" column; every guest is treated as non-VIP.' });
    if (t.extras.length) warnings.push({ code: 'EXTRA_COLUMNS_IGNORED', sheet: 'Guests', message: `Ignored columns: ${t.extras.join(', ')}` });
    if (t.rows.length === 0) {
      errors.push({ code: 'GUEST_LIST_EMPTY', sheet: 'Guests', message: 'The guest list is empty.' });
    } else if (t.rows.length > MAX_GUESTS) {
      errors.push({ code: 'TOO_MANY_GUESTS', sheet: 'Guests', message: `At most ${MAX_GUESTS} guests per event (found ${t.rows.length}).` });
    } else {
      const ids = new Set<string>();
      const emails = new Set<string>();
      for (const { row, values: v } of t.rows) {
        const at = (column: string) => ({ sheet: 'Guests', row, column });
        let good = true;
        if (!v.guest_id) { errors.push({ code: 'GUEST_ID_MISSING', ...at('guest_id'), message: `Row ${row}: guest has no guest_id.` }); good = false; }
        else if (ids.has(v.guest_id.toLowerCase())) { errors.push({ code: 'GUEST_ID_DUPLICATE', ...at('guest_id'), message: `Row ${row}: guest_id ${v.guest_id} appears more than once.` }); good = false; }
        if (t.colIndex.name !== undefined && !v.name) { errors.push({ code: 'GUEST_NAME_MISSING', ...at('name'), message: `Row ${row}: guest ${v.guest_id || ''} has no name.` }); good = false; }
        if (t.colIndex.email !== undefined) {
          if (!v.email) { errors.push({ code: 'GUEST_EMAIL_MISSING', ...at('email'), message: `Row ${row}: guest ${v.guest_id || ''} has no email.` }); good = false; }
          else if (!isEmail(v.email)) { errors.push({ code: 'GUEST_EMAIL_INVALID', ...at('email'), message: `Row ${row}: "${v.email}" is not a valid email address.` }); good = false; }
          else if (emails.has(v.email.toLowerCase())) { errors.push({ code: 'GUEST_EMAIL_DUPLICATE', ...at('email'), message: `Row ${row}: email ${v.email} is used by more than one guest.` }); good = false; }
        }
        let vip = false;
        if (t.colIndex.vip !== undefined) {
          const p = parseVip(v.vip ?? '');
          if (p === null) { errors.push({ code: 'VIP_INVALID', ...at('vip'), message: `Row ${row}: vip must be Yes or No (got "${v.vip}").` }); good = false; }
          else vip = p;
        }
        if (v.guest_id) ids.add(v.guest_id.toLowerCase());
        if (v.email) emails.add(v.email.toLowerCase());
        if (good) guests.push({ guest_id: v.guest_id, name: v.name.slice(0, 120), email: v.email.trim(), vip, row });
      }
    }
  }

  if (errors.length === 0 && event.venue_capacity && guests.length > event.venue_capacity) {
    warnings.push({ code: 'CAPACITY_BELOW_GUEST_COUNT', message: `${guests.length} guests invited for ${event.venue_capacity} seats; some may be waitlisted.` });
  }
  if (event.rsvp_window_minutes && event.rsvp_window_minutes > 120) {
    warnings.push({ code: 'WINDOW_OVER_2H', message: 'The RSVP window is longer than 2 hours.' });
  }
  if (event.rsvp_window_minutes && event.reminder_gap_minutes && event.reminder_gap_minutes >= event.rsvp_window_minutes) {
    warnings.push({ code: 'NO_REMINDER_FITS', message: 'The reminder gap is not shorter than the RSVP window, so no reminder will be sent.' });
  }
  return { ok: errors.length === 0, event, guests, errors, warnings };
}
