// Lossless reader for the Alongside v1 on-disk grammar. Offsets are JS UTF-16.
// The caller applies one range edit. There is no document serializer or migration.
export interface Split {
  side: 'left' | 'right';
  percent: number;
  centered?: boolean;
}
export interface Pin {
  across: number;
  down: number;
}
export interface Entry extends Pin {
  body: string;
}
interface Region {
  start: number;
  limit: number;
}
interface Leaf extends Region {
  number: number;
  content: Region;
  entries: Entry[];
}
export interface Insert extends Region, Split {
  uid: string;
  target: string;
  title: Region;
  reference: Region;
  footer: number;
  leaves: Leaf[];
  gaps: Leaf[];
  otherLeaves: Leaf[];
  otherGaps: Leaf[];
  original: string;
  nl: string;
}
export type Edit = { from: number; to: number; insert: string };
export const origin: Pin = { across: 0, down: 0 };
export const address = (p: Pin) => p.down * 10001 + p.across;
export const sorted = (a: Pin, b: Pin) => address(a) - address(b);
export const leaf = (item: Insert, n: number) => item.leaves.find((l) => l.number === n);
export const forbidden = (s: string) => /^<!-- (?:margin|mp-at):/m.test(s);
const last = '<!-- margin:end -->',
  finish = '<!-- margin:/note -->';
const opening = /^<!-- margin:v1 ([a-z0-9-]+) (left|right) (\d\d)( center)? -->$/;
const reference = /^\[\[([^|#\]\r\n]+)(?:\|[^\]\r\n]+)?\]\]$/;
const page = /^<!-- margin:(?:other-)?note ([1-9]\d*) -->$/;
// Gap zero precedes the first page. Gap N follows page N.
const gap = /^<!-- margin:(?:other-)?gap (0|[1-9]\d*) -->$/;
const placement = /^<!-- mp-at:(\d{1,5}),(\d{1,5}) -->$/;
const excerpt = (s: string, r: Region) => s.slice(r.start, r.limit);
function parseEntries(raw: string, nl: string): Entry[] | null {
  if (!raw) return [];
  const segments = raw.split(nl + nl + '<!-- mp-at:');
  const results: Entry[] = [];
  const used = new Set<number>();
  for (let i = 0; i < segments.length; i++) {
    let body = (i ? '<!-- mp-at:' : '') + segments[i];
    let pin = origin;
    if (body.startsWith('<!-- mp-at:')) {
      const index = body.indexOf(nl);
      const mark = placement.exec(body.slice(0, index));
      if (index < 0 || !mark) return null;
      pin = { across: Number(mark[1]), down: Number(mark[2]) };
      body = body.slice(index + nl.length);
    }
    if (used.has(address(pin)) || Math.max(pin.across, pin.down) > 10000 || forbidden(body))
      return null;
    used.add(address(pin));
    results.push({ ...pin, body });
  }
  return results;
}

interface Line extends Region {
  value: string;
  after: number;
}
function lines(s: string) {
  const rows: Line[] = [];
  const regex = /([^\n]*?)(\r?\n|$)/g;
  for (const match of s.matchAll(regex)) {
    if (!match[0]) break;
    const start = match.index!;
    rows.push({
      start,
      limit: start + match[1].length,
      after: start + match[0].length,
      value: match[1],
    });
  }
  return rows;
}

function readOne(source: string, rows: Line[], i: number, h: RegExpExecArray): Insert | null {
  const title = rows[i++];
  const nl = source.slice(title.limit, title.after);
  if (!nl || +h[3] < 20 || +h[3] > 80) return null;
  function next() {
    while (i < rows.length && !rows[i].value.trim()) i++;
    return rows[i++];
  }
  const link = next();
  const target = link && reference.exec(link.value)?.[1];
  if (!target) return null;
  const leaves: Leaf[] = [];
  const gaps: Leaf[] = [];
  const otherLeaves: Leaf[] = [];
  const otherGaps: Leaf[] = [];
  const numbers = new Set<string>();
  while (i < rows.length) {
    const row = next();
    if (!row) break;
    if (row.value === last) {
      return {
        uid: h[1],
        side: h[2] as Split['side'],
        percent: +h[3],
        centered: !!h[4],
        otherLeaves,
        otherGaps,
        target,
        nl,
        title,
        reference: link,
        start: title.start,
        limit: row.limit,
        footer: row.start,
        original: source.substring(title.start, row.limit),
        leaves,
        gaps,
      };
    }
    const after = gap.exec(row.value);
    const num = Number((after ?? page.exec(row.value))?.[1]);
    if (!Number.isSafeInteger(num) || numbers.has(row.value)) return null;
    numbers.add(row.value);
    const start = row.after;
    while (i < rows.length && rows[i].value !== finish) {
      if (rows[i].value.startsWith('<!-- margin:')) return null;
      i++;
    }
    const closing = rows[i++];
    if (!closing || closing.start <= start) return null;
    const content = { start, limit: rows[i - 2].limit };
    const body = excerpt(source, content);
    if (after && forbidden(body)) return null;
    const entries = after ? [{ ...origin, body }] : parseEntries(body, nl);
    if (!entries) return null;
    const other = row.value.startsWith('<!-- margin:other-');
    const collection = after ? (other ? otherGaps : gaps) : other ? otherLeaves : leaves;
    collection.push({
      number: num,
      start: row.start,
      limit: closing.limit,
      entries,
      content,
    });
  }
  return null;
}

export function scan(source: string) {
  if (!source.includes('<!-- margin:v1 ')) return [];
  const rows = lines(source);
  const all: Insert[] = [],
    counts = new Map<string, number>();
  let fence = '';
  for (let i = 0; i < rows.length; i++) {
    const line = rows[i].value;
    if (!i && line === '---') {
      const end = rows.findIndex((r, j) => j > 0 && /^(---|\.\.\.)$/.test(r.value));
      if (end !== -1) {
        i = end;
        continue;
      }
    }
    const mark = /^ {0,3}([~]{3,}|[\x60]{3,})(.*)/.exec(line);
    if (mark) {
      if (!fence) fence = mark[1];
      else if (mark[1].startsWith(fence) && !mark[2].trim()) fence = '';
      continue;
    }
    if (fence) continue;
    const header = opening.exec(line);
    if (!header) continue;
    counts.set(header[1], (counts.get(header[1]) ?? 0) + 1);
    const parsed = readOne(source, rows, i, header);
    if (parsed) {
      all.push(parsed);
      while (rows[i].limit < parsed.limit) i++;
    }
  }
  return all.filter((item) => counts.get(item.uid) === 1);
}

function heading(uid: string, split: Split) {
  const percent = Math.round(split.percent);
  if (!(percent >= 20 && percent <= 80)) throw Error('Invalid width');
  return (
    '<!-- margin:v1 ' +
    uid +
    ' ' +
    split.side +
    ' ' +
    percent +
    (split.centered ? ' center' : '') +
    ' -->'
  );
}
export function createInsert(path: string, split: Split, id: string = crypto.randomUUID()) {
  if (/[\r\n\[\]|#]/.test(path)) throw Error('The path cannot be represented by a PDF wikilink.');
  return [heading(id, split), '[[' + path + ']]', last].join('\n\n');
}
export type Operation =
  { type: 'resize'; split: Split } | { type: 'detach' } | { type: 'batch'; writes: Write[] } | Write;
export type Write =
  | { type: 'gap'; other?: boolean; n: number; value: string; expected: string }
  | { type: 'edit'; other?: boolean; n: number; pin: Pin; value: string; expected: string };
export function at(item: Insert, n: number, pin: Pin) {
  return leaf(item, n)?.entries.find((p) => address(p) === address(pin))?.body ?? '';
}
export function patch(s: string, item: Insert, op: Operation): Edit | null {
  if (excerpt(s, item) !== item.original)
    throw Error('The PDF block changed. Reopen the note before editing.');
  const { nl } = item;
  function replace(r: Region, insert: string): Edit | null {
    const before = excerpt(s, r);
    if (before === insert) return null;
    let left = 0,
      right = 0;
    const common = Math.min(before.length, insert.length);
    for (; left < common && before[left] === insert[left]; left++) {}
    for (; left + right < common && before.at(-1 - right) === insert.at(-1 - right); right++) {}
    return {
      from: r.start + left,
      to: r.limit - right,
      insert: insert.substring(left, insert.length - right),
    };
  }
  if (op.type === 'batch') {
    // Validate every expected value against a private working copy.
    // A stale placement cancels the entire edit before dispatch.
    let block = item.original;
    for (const write of op.writes) {
      const current = scan(block)[0];
      if (!current) throw Error('Cannot edit this PDF block.');
      const change = patch(block, current, write);
      if (change) block = block.slice(0, change.from) + change.insert + block.slice(change.to);
    }
    if (!scan(block)[0]) throw Error('Invalid PDF block after edit.');
    return replace(item, block);
  }
  if (op.type === 'resize') return replace(item.title, heading(item.uid, op.split));
  // Stable sorting places a page's annotations before the gap that follows it.
  const sections = () =>
    [...item.leaves, ...item.otherLeaves, ...item.gaps, ...item.otherGaps].sort(
      (a, b) => a.number - b.number,
    );
  if (op.type === 'detach') {
    const entries = sections().flatMap((l) => [...l.entries].sort(sorted).map((e) => e.body));
    return { from: item.start, to: item.limit, insert: entries.join(nl + nl) };
  }
  const { n, value, expected } = op;
  const isGap = op.type === 'gap';
  const pin = isGap ? origin : op.pin;
  const collection = isGap
    ? op.other
      ? item.otherGaps
      : item.gaps
    : op.other
      ? item.otherLeaves
      : item.leaves;
  const current = collection.find((l) => l.number === n);
  const previous = current?.entries.find((e) => address(e) === address(pin))?.body ?? '';
  if (expected !== previous) throw Error('This annotation was changed in another editor.');
  if (value === expected) return null;
  if (
    forbidden(value) ||
    !Number.isSafeInteger(n) ||
    n < (isGap ? 0 : 1) ||
    [pin.across, pin.down].some((v) => !Number.isInteger(v) || v < 0 || v > 10000)
  )
    throw Error('Invalid location or reserved Alongside comment');
  const list = (current?.entries ?? []).filter((p) => address(p) !== address(pin));
  if (value) list.push({ ...pin, body: value.replace(/\r?\n/g, nl) });
  if (current && !list.length) {
    let to = current.limit;
    if (s.startsWith(nl + nl, to)) to += 2 * nl.length;
    return { from: current.start, to, insert: '' };
  }
  const payload = list
    .sort(sorted)
    .map((e) => {
      const prefix = address(e) === 0 ? '' : '<!-- mp-at:' + e.across + ',' + e.down + ' -->' + nl;
      return prefix + e.body;
    })
    .join(nl + nl);
  if (current) return replace(current.content, payload);
  const pos =
    sections().find(
      (l) =>
        l.number > n ||
        (l.number === n &&
          ((!isGap && (item.gaps.includes(l) || item.otherGaps.includes(l))) ||
            (!op.other && (isGap ? item.otherGaps : item.otherLeaves).includes(l)))),
    )?.start ?? item.footer;
  const marker = '<!-- margin:' + (op.other ? 'other-' : '') + (isGap ? 'gap ' : 'note ');
  return {
    from: pos,
    to: pos,
    insert: [marker + n + ' -->', payload, finish, '', ''].join(nl),
  };
}

export function pinForClick(offset: number, height: number, leading: number): Pin {
  const top = offset < leading ? 0 : Math.max(0, offset - leading / 2);
  return { across: 0, down: Math.min(10000, Math.round((top * 10000) / Math.max(1, height))) };
}
