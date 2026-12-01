// Pure business rules: no I/O. Everything here is unit-tested.

export type Intent = 'attending' | 'declined' | 'unclear' | 'opt_out';
export type DietaryItem = { who: 'guest' | 'plus_one' | 'all_party'; requirement: string };
export type Extraction = { intent: Intent; plus_ones: number | null; dietary: DietaryItem[]; reason: string };

export type FinalStatus = 'ATTENDING' | 'DECLINED' | 'WAITLISTED' | 'NO_REPLY';
export const MAX_PLUS_ONES = 10;

// ---------- Subjects (every email starts with [EVENT_ID]) ----------
export const subject = (eventId: string, rest: string) => `[${eventId}] ${rest}`;

// ---------- Opt-out detection (deterministic, runs before AI) ----------
const OPT_OUT_RE = new RegExp(
  [
    'unsubscribe', 'stop (e-?mailing|emailing|sending|contacting|messaging|writing)', 'remove me',
    'take me off', 'leave me alone', "don'?t (e-?mail|contact|message|write to) me", 'do not (e-?mail|contact|message|write to) me',
    'no more (e-?mails|emails|messages|reminders)', 'stop (the )?(e-?mails|emails|reminders|messages)', 'opt[ -]?out',
    'mujhe (mat|na) (bhejo|bhejna)', 'email mat (bhejo|karo)', 'band karo',
  ].join('|'),
  'i',
);
export const isOptOut = (text: string) => OPT_OUT_RE.test(text);

// ---------- Reply cleaning ----------
export function cleanReply(raw: string): string {
  const lines = (raw || '').replace(/\r/g, '').split('\n');
  const out: string[] = [];
  for (const line of lines) {
    const l = line.trim();
    if (/^On .{3,200} wrote:?$/i.test(l) || /^On .*(\d{4}|AM|PM).*$/i.test(l) && /wrote/i.test(l)) break;
    if (/^-{2,}\s*Original Message\s*-{2,}/i.test(l) || /^_{5,}$/.test(l) || /^From:\s.+/i.test(l) && out.length > 0) break;
    if (l === '--' || l === '-- ') break;
    if (/^Sent from my /i.test(l)) break;
    if (l.startsWith('>')) continue;
    out.push(line);
  }
  return out.join('\n').trim().slice(0, 2000);
}

// ---------- Rule-based fallback interpreter ----------
const WORD_NUM: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, a: 1, an: 1, ek: 1, do: 2, teen: 3 };
const COMPANION = /\b(wife|husband|spouse|partner|fianc[eé]e?|girlfriend|boyfriend|plus[ -]?one|\+\s*\d|friend|colleague|son|daughter|kids?|children|child|mother|father|mom|dad|family|guest|brother|sister|bhi aayeg[ai]|biwi|pati)\b/i;

export function rulesInterpret(text: string): Extraction {
  const t = text.toLowerCase();
  if (isOptOut(t)) return { intent: 'opt_out', plus_ones: 0, dietary: [], reason: 'opt-out phrase' };
  const dietary = rulesDietary(t);
  const neg = /\b(can'?t|cannot|can not|won'?t|will not|unable|not (be )?(able|coming|attending|join)|decline|regret|sorry,? (i|we) (can|won)|no,? (thanks|thank you)|nahi|nahin|not make it|skip)\b/.test(t) || /^\s*no\b/.test(t);
  const unsure = /\b(maybe|might|not sure|unsure|let me check|will confirm|tentative|perhaps|possibly|probably|depends|tbc|tbd|shayad|dekhta|dekhti|will let you know)\b/.test(t);
  const pos = /\b(yes|yeah|yep|yup|sure|absolutely|definitely|count me in|i'?ll (be there|come|attend|join)|will (be there|come|attend|join)|attending|coming|see you|accept|happy to (come|join|attend)|haan|haa|aaunga|aaungi|aayenge|confirm(ed)?)\b/.test(t);
  if (unsure || (pos && neg) || (!pos && !neg)) return { intent: 'unclear', plus_ones: null, dietary, reason: 'rules: unclear' };
  if (neg) return { intent: 'declined', plus_ones: 0, dietary: [], reason: 'rules: declined' };
  let plus: number | null = 0;
  const m = t.match(/\+\s*(\d+)/) || t.match(/\b(\d+|one|two|three|four|five|six|seven|eight|nine|ten|a|an)\s+(guests?|people|persons|others|friends|kids|children|colleagues|plus[ -]?ones?)\b/);
  if (m) plus = /^\d+$/.test(m[1]) ? parseInt(m[1], 10) : WORD_NUM[m[1]] ?? null;
  else if (/\b(family|kids|children|friends|colleagues|team|few people)\b/.test(t)) plus = null; // vague group
  else if (COMPANION.test(t)) plus = 1;
  if (plus === null) return { intent: 'unclear', plus_ones: null, dietary, reason: 'rules: party size unclear' };
  return { intent: 'attending', plus_ones: plus, dietary, reason: 'rules: attending' };
}

function rulesDietary(t: string): DietaryItem[] {
  const out: DietaryItem[] = [];
  const both = /\b(both|we are|we're|all of us|everyone)\b/.test(t);
  for (const [canon, re] of DIET_PATTERNS) {
    if (re.test(t)) out.push({ who: both ? 'all_party' : 'guest', requirement: canon });
  }
  return dedupeDiet(out);
}

// ---------- Dietary canonicalisation ----------
const DIET_PATTERNS: [string, RegExp][] = [
  ['vegan', /\bvegan\b/],
  ['jain', /\bjain\b/],
  ['eggetarian', /\beggetarian\b/],
  ['vegetarian', /\b(vegetarian|veggie|pure veg|veg only|only veg|\bveg\b(?!an)|shakahari)/],
  ['gluten-free', /\b(gluten|celiac|coeliac)\b/],
  ['dairy-free', /\b(dairy|lactose)\b/],
  ['nut allergy', /\b(nut|nuts|peanut|peanuts|tree nut)\b/],
  ['shellfish allergy', /\b(shellfish|prawn|shrimp|crab|lobster)\b/],
  ['halal', /\bhalal\b/],
  ['kosher', /\bkosher\b/],
  ['diabetic', /\b(diabetic|sugar[- ]free|no sugar)\b/],
  ['non-vegetarian', /\b(non[- ]?veg(etarian)?)\b/],
];

export function canonicalDiet(req: string): string | null {
  const r = req.toLowerCase().trim();
  if (!r || /^(none|no|nil|n\/a|na|nothing|no restrictions?|anything|no preference)$/.test(r)) return null;
  if (/non[- ]?veg/.test(r)) return 'non-vegetarian';
  for (const [canon, re] of DIET_PATTERNS) if (re.test(r)) return canon;
  return r.replace(/[^a-z0-9 \-]/g, '').slice(0, 40) || null;
}

export function dedupeDiet(items: DietaryItem[]): DietaryItem[] {
  const seen = new Set<string>();
  const out: DietaryItem[] = [];
  for (const i of items) {
    const c = canonicalDiet(i.requirement);
    if (!c) continue;
    const k = `${i.who}:${c}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push({ who: i.who, requirement: c });
  }
  return out;
}

/** Deterministic checks on top of whatever the AI said. */
export function finaliseExtraction(e: Extraction, text: string): Extraction {
  if (isOptOut(text)) return { intent: 'opt_out', plus_ones: 0, dietary: [], reason: 'opt-out phrase (rule)' };
  const dietary = dedupeDiet(e.dietary || []);
  if (e.intent === 'attending') {
    let p = e.plus_ones;
    if (p === null || p === undefined) p = COMPANION.test(text) ? null : 0;
    if (p === null || !Number.isInteger(p) || p < 0) return { ...e, intent: 'unclear', plus_ones: null, dietary, reason: e.reason + ' | party size unclear' };
    if (p > MAX_PLUS_ONES) return { ...e, intent: 'unclear', plus_ones: null, dietary, reason: e.reason + ` | ${p} plus-ones exceeds limit` };
    return { ...e, plus_ones: p, dietary };
  }
  if (e.intent === 'declined') return { ...e, plus_ones: 0, dietary: [] };
  return { ...e, dietary };
}

// ---------- Seat allocation ----------
export type Candidate = { key: string; vip: boolean; party: number; since: number; row: number };

/** VIPs first, then by the time they first said yes, then sheet order. First-fit; parties are never split. */
export function allocate(cands: Candidate[], capacity: number) {
  const order = [...cands].sort((a, b) => (a.vip === b.vip ? 0 : a.vip ? -1 : 1) || a.since - b.since || a.row - b.row);
  let used = 0;
  const seated = new Set<string>();
  const waitlisted = new Set<string>();
  for (const c of order) {
    if (used + c.party <= capacity) { used += c.party; seated.add(c.key); }
    else waitlisted.add(c.key);
  }
  return { seated, waitlisted, used };
}

// ---------- Dietary counts for seated people ----------
export function dietaryCounts(seated: { party: number; dietary: DietaryItem[] }[]) {
  const counts: Record<string, number> = {};
  for (const g of seated) {
    const per: Record<string, number> = {};
    for (const d of g.dietary) {
      const c = canonicalDiet(d.requirement);
      if (!c) continue;
      const n = d.who === 'all_party' ? g.party : 1;
      per[c] = Math.min(g.party, (per[c] || 0) + n);
    }
    for (const [k, v] of Object.entries(per)) counts[k] = (counts[k] || 0) + v;
  }
  return counts;
}

// ---------- Final report ----------
export type ReportLine = { guest_id: string; status: FinalStatus; party: number };

export function buildReport(lines: ReportLine[], diet: Record<string, number>, extra: string[] = []) {
  const total = lines.reduce((s, l) => s + (l.status === 'ATTENDING' ? l.party : 0), 0);
  const body: string[] = lines.map((l) => `${l.guest_id} | ${l.status} | ${l.status === 'ATTENDING' ? l.party : 0}`);
  body.push('');
  body.push(`Total headcount: ${total}`);
  const keys = Object.keys(diet).sort((a, b) => diet[b] - diet[a] || a.localeCompare(b));
  if (keys.length === 0) body.push('Dietary requirements: none');
  else {
    body.push('Dietary requirements:');
    for (const k of keys) body.push(`${k}: ${diet[k]}`);
  }
  if (extra.length) { body.push(''); body.push('---'); body.push(...extra); }
  return { text: body.join('\n'), total };
}

// ---------- Email templates ----------
const sign = '\n\nWarm regards,\nBasil & Brass Events, Pune';
const ask = 'Just reply to this email in your own words and tell us:\n1. Will you be attending?\n2. Are you bringing anyone? If so, how many?\n3. Any dietary requirements (for you or your guests)?';

export const T = {
  invite: (ev: string, evName: string, name: string, closeAt: string) => ({
    subject: subject(ev, `You're invited: ${evName}. Will you join us?`),
    body: `Dear ${name},\n\nYou're invited to ${evName}.\n\n${ask}\n\nPlease reply by ${closeAt}.${sign}`,
  }),
  reminder: (ev: string, evName: string, name: string, n: number, closeAt: string) => ({
    subject: subject(ev, `Reminder${n === 2 ? ' (final)' : ''}: please RSVP for ${evName}`),
    body: `Dear ${name},\n\nWe haven't heard from you yet about ${evName}.\n\n${ask}\n\nRSVPs close at ${closeAt}.${sign}`,
  }),
  clarification: (ev: string, evName: string, name: string) => ({
    subject: subject(ev, `Quick question about your RSVP for ${evName}`),
    body: `Dear ${name},\n\nThank you for your reply. We weren't completely sure of your answer, so could you please confirm in one line:\n- Yes or No, will you attend?\n- How many people are you bringing besides yourself (0 if none)?\n- Any dietary requirements?\n\nFor example: "Yes, coming with 1 guest, both vegetarian."\nIf we still can't tell, we'll have to count you as not attending.${sign}`,
  }),
  ack: (ev: string, evName: string, name: string, party: number, diet: string) => ({
    subject: subject(ev, `Thanks, we've noted your RSVP for ${evName}`),
    body: `Dear ${name},\n\nThank you! We've noted ${party} seat${party === 1 ? '' : 's'} for you${party > 1 ? ' and your guests' : ''}${diet ? ` (dietary: ${diet})` : ''}.\nWe'll confirm your seat when RSVPs close. If anything changes, just reply to this email.${sign}`,
  }),
  confirmation: (ev: string, evName: string, name: string, party: number) => ({
    subject: subject(ev, `Your seat is confirmed for ${evName}`),
    body: `Dear ${name},\n\nGood news: your place at ${evName} is confirmed for ${party} ${party === 1 ? 'person' : 'people'}. We look forward to seeing you.${sign}`,
  }),
  waitlist: (ev: string, evName: string, name: string) => ({
    subject: subject(ev, `You're on the waitlist for ${evName}`),
    body: `Dear ${name},\n\nThank you for your RSVP. Unfortunately ${evName} is fully booked, so you are on the WAITLIST and do not have a confirmed seat at this time. We will contact you if a seat becomes available.${sign}`,
  }),
  escalation: (ev: string, evName: string, g: { guest_id: string; name: string; email: string }) => ({
    subject: subject(ev, `ESCALATION [${g.guest_id}]`),
    body: `VIP guest ${g.guest_id} (${g.name}, ${g.email}) has not replied and the RSVP window for ${evName} has closed.\n\nThey have NOT been counted in the headcount. This is your call: please contact them directly if you want to hold a seat.\n\n- Basil & Brass RSVP system`,
  }),
  finalReport: (ev: string, text: string) => ({ subject: subject(ev, 'Final headcount'), body: text }),
  rejected: (ev: string | undefined, errors: { message: string }[]) => ({
    subject: subject(ev || 'NO-EVENT-ID', 'RSVP upload rejected'),
    body: `Your guest list upload was rejected and NO emails have been sent to any guest.\n\nProblems found:\n${errors.map((e, i) => `${i + 1}. ${e.message}`).join('\n')}\n\nPlease fix the file and upload it again.\n\n- Basil & Brass RSVP system`,
  }),
};

export const RESERVED_DOMAIN_RE = /@([a-z0-9-]+\.)*(example\.(com|org|net)|[a-z0-9-]+\.(test|example|invalid|localhost))$/i;
export const isReservedEmail = (e: string) => RESERVED_DOMAIN_RE.test(e.trim()) || /@(example|test|invalid|localhost)$/i.test(e.trim());
