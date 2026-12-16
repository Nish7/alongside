import {
  StateField,
  StateEffect,
  type Text,
  type Transaction,
  type EditorState,
} from '@codemirror/state';
import { invertedEffects } from '@codemirror/commands';
import { type Pin, type Write } from './document.ts';

// Every logical line points to a page placement. Consecutive lines with
// the same identity form a single Markdown annotation. No hidden comments,
// PDF links or position markers ever enter Vim's buffer or registers.
export interface Place {
  n: number;
  flow: boolean;
  pin: Pin;
}
export interface Piece {
  place: Place;
  value: string;
}
export function project(pieces: Piece[]) {
  return {
    doc: pieces.map((p) => p.value).join('\n'),
    places: pieces.flatMap((p) => p.value.split('\n').map(() => p.place)),
  };
}

export const restore = StateEffect.define<Place[]>();
function mapLines(old: Place[], tr: Transaction) {
  const restored = tr.effects.find((effect) => effect.is(restore));
  if (restored && restored.value.length === tr.newDoc.lines) return restored.value;
  if (!tr.docChanged) return old;
  const doc = tr.startState.doc;
  const edits: { at: number; end: number; lines: Place[] }[] = [];
  tr.changes.iterChanges((from, to, _a, _b, insert) => {
    const first = doc.lineAt(from),
      last = doc.lineAt(to);
    const at = first.number - 1,
      end = last.number - 1;
    if (at === end && insert.lines === 1) return;
    // A linewise delete consumes the newline *before* the next
    // surviving line. That line must keep its own page and pin.
    const lines: Place[] = new Array<Place>(insert.lines).fill(old[at]);
    if (end - at === insert.lines - 1) {
      for (let i = 0; i < insert.lines; i++) lines[i] = old[at + i];
    } else if (
      first.from === from &&
      to === last.from &&
      (insert.length === 0 || insert.line(insert.lines).length === 0)
    ) {
      lines[lines.length - 1] = old[end];
    }
    edits.push({ at, end, lines });
  }, true);
  if (!edits.length) return old;
  const result = old.slice();
  for (const { at, end, lines } of edits.reverse()) {
    result.splice(at, end - at + 1, ...lines);
  }
  return result;
}
export const placement = StateField.define<Place[]>({
  create: () => [],
  update: mapLines,
});
export const placementHistory = invertedEffects.of((tr) => {
  if (!tr.docChanged) return [];
  const before = tr.startState.field(placement);
  return before === tr.state.field(placement) ? [] : [restore.of(before)];
});
export function segments(doc: Text, places: Place[]) {
  const result: { place: Place; from: number; to: number; first: number; last: number }[] = [];
  for (let i = 0; i < places.length;) {
    const first = i + 1,
      place = places[i++];
    while (i < places.length && places[i] === place) i++;
    result.push({ place, first, last: i, from: doc.line(first).from, to: doc.line(i).to });
  }
  return result;
}
export function values(state: EditorState) {
  const result = new Map<Place, string>();
  for (const { place, from, to } of segments(state.doc, state.field(placement))) {
    if (to > from) result.set(place, state.sliceDoc(from, to));
  }
  return result;
}
export function writes(start: EditorState, end: EditorState): Write[] {
  const before = values(start),
    after = values(end);
  const changes: Write[] = [];
  for (const place of new Set([...before.keys(), ...after.keys()])) {
    const expected = before.get(place) ?? '',
      value = after.get(place) ?? '';
    if (expected === value) continue;
    const data = { n: place.n, expected, value };
    changes.push(place.flow ? { type: 'gap', ...data } : { type: 'edit', pin: place.pin, ...data });
  }
  return changes;
}
