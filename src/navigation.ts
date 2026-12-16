import { EditorSelection, Transaction } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import { getCM } from '@replit/codemirror-vim';
import { placement, restore } from './lane.ts';
import type { align } from './geometry.ts';

type Rows = ReturnType<typeof align>;

// Leave counts, operators, Visual selections and literal insert-mode j/k to Vim.
export function direction(event: KeyboardEvent, cm: EditorView) {
  if (event.isComposing || event.altKey || event.metaKey || event.shiftKey) return 0;
  const key = event.key;
  const down = event.ctrlKey ? key === 'd' : key === 'ArrowDown' || key === 'j';
  const up = event.ctrlKey ? key === 'u' : key === 'ArrowUp' || key === 'k';
  if (!down && !up) return 0;
  const vim = getCM(cm)?.state.vim;
  if (key.length === 1 && (!vim || vim.insertMode)) return 0;
  if (vim && !vim.insertMode) {
    const input = vim.inputState;
    if (
      vim.visualMode ||
      vim.expectLiteralNext ||
      vim.exMode ||
      input.operator ||
      input.keyBuffer.length ||
      input.prefixRepeat.length ||
      input.motionRepeat.length
    )
      return 0;
  }
  if (!cm.state.selection.main.empty || cm.state.selection.ranges.length !== 1) return 0;
  return down ? 1 : -1;
}

// In a blank margin CodeMirror sees a single spacer, so posAtCoords can
// only return one end of it. Give the half-screen destination a real cursor
// line. Text, inter-page gaps and compound Vim motions keep Vim's own target.
export function halfPage(cm: EditorView, rows: Rows, distance: number) {
  const cursor = cm.state.selection.main;
  const coords = cm.coordsAtPos(cursor.head, cursor.assoc || 1);
  const leading = cm.defaultLineHeight;
  if (!coords || !distance || !leading) return false;
  // A caret's ink rectangle is shorter than a line. Start from the actual
  // placement on blank lines so round trips do not accumulate font offsets.
  const current = rows.find((row) => row.from === cursor.head && row.to === cursor.head);
  const center = current
    ? current.region.area.getBoundingClientRect().top + current.start + leading / 2
    : (coords.top + coords.bottom) / 2;
  const y = center + distance;
  const first = rows.find((row) => {
    if (row.region.flow) return false;
    const rect = row.region.area.getBoundingClientRect();
    return y >= rect.top && y < rect.bottom;
  });
  if (!first) return false;
  const page = first.region;
  const height = page.slide.clientHeight;
  const local = y - page.area.getBoundingClientRect().top;
  if (local >= height) return false;
  const onPage = rows.filter((r) => r.region === page);
  const slot = onPage.find((r) => r.from === r.to);
  let start = 0,
    end = height;
  let boundary = rows.indexOf(first);
  for (const row of onPage) {
    if (row !== slot) {
      if (row.start > local) {
        end = row.start;
        break;
      }
      start = row.start + row.height;
    }
    boundary++;
  }
  if (local < start || end - start < leading) return false;
  const top = Math.max(start, Math.min(end - leading, local - leading / 2));
  const insert = rows[boundary];
  if (!insert) return false;
  const places = cm.state.field(placement).slice();
  const place = {
    n: first.place.n,
    flow: false,
    pin: { across: 0, down: Math.round((top * 10000) / height) },
  };
  // Reuse the empty page's line. On an annotated page, move the temporary
  // line past intervening notes without ever rewriting their source.
  const changes = [];
  let anchor = insert.from;
  let line = insert.first - 1;
  if (slot) {
    places.splice(slot.first - 1, 1);
    if (slot.from < insert.from) {
      anchor--;
      line--;
    }
    if (anchor !== slot.from) changes.push({ from: slot.from, to: slot.from + 1 });
  }
  if (anchor !== slot?.from) changes.push({ from: insert.from, insert: '\n' });
  places.splice(line, 0, place);
  cm.dispatch({
    changes,
    effects: restore.of(places),
    selection: EditorSelection.create([EditorSelection.cursor(anchor, 1)]),
    annotations: Transaction.addToHistory.of(false),
  });
  return true;
}

// A page has at most one temporary typing line while traversing a blank stretch.
// Relocate it instead of filling the buffer with newlines. Only typing makes a note.
export function step(cm: EditorView, rows: Rows, delta: number) {
  const { state } = cm;
  const { doc } = state;
  const cursor = state.selection.main;
  const line = doc.lineAt(cursor.head);
  const index = rows.findIndex((r) => line.number >= r.first && line.number <= r.last);
  const current = rows[index],
    next = rows[index + delta];
  const down = delta > 0;
  if (!current || !next) return false;
  const page = current.region.flow ? next.region : current.region;
  if (page.flow || !page.area.getBoundingClientRect().height) return false;
  // Inside text, also walk soft wraps one visual line at a time in Normal mode.
  const vertical = cm.moveVertically(cursor, down);
  const target = doc.lineAt(vertical.head);
  const moveInText = () => {
    if (vertical.head === cursor.head) return false;
    cm.dispatch({ selection: EditorSelection.create([vertical]) });
    return true;
  };
  if (target.number >= current.first && target.number <= current.last) return moveInText();
  if (line.number !== (down ? current.last : current.first)) return false;

  const empty = (row: Rows[number]) => row.region === page && row.from === row.to;
  const slot = empty(current) ? current : empty(next) ? next : undefined;
  const boundary = down ? index + 1 : index;
  const before = rows[slot ? rows.indexOf(slot) - 1 : boundary - 1];
  const after = rows[slot ? rows.indexOf(slot) + 1 : boundary];
  const start = before?.region === page ? before.start + before.height : 0;
  const height = page.slide.clientHeight;
  const end = after?.region === page ? after.start : height;
  const leading = cm.defaultLineHeight;
  if (!height || !leading) return false;
  // Pins use ten-thousandths of a page. Allow for rounding at a row boundary.
  const tolerance = height / 10000 + 0.05;
  const count = Math.floor((end - start + tolerance) / leading);
  const top =
    slot === current ? current.start + delta * leading : down ? start : start + (count - 1) * leading;
  const places = state.field(placement).slice();
  let anchor: number;
  let changes;
  if (top >= start - tolerance && top + leading <= end + tolerance) {
    const pos = slot ?? rows[boundary];
    const pinDown = Math.max(0, Math.round((top * 10000) / height));
    const place = {
      n: (current.region === page ? current : next).place.n,
      flow: false,
      pin: { across: 0, down: pinDown },
    };
    anchor = pos.from;
    places.splice(pos.first - 1, slot ? 1 : 0, place);
    if (!slot) changes = { from: anchor, insert: '\n' };
  } else if (slot === current) {
    anchor =
      target.number >= next.first && target.number <= next.last
        ? vertical.head
        : down
          ? next.from
          : cm.moveToLineBoundary(EditorSelection.cursor(next.to), false, true).head;
    if (before?.region === page || after?.region === page) {
      changes = { from: current.from, to: current.from + 1 };
      places.splice(current.first - 1, 1);
      if (down) anchor--;
    } else {
      // Keep a single insertion point on a completely empty page.
      places[current.first - 1] = { ...current.place, pin: { across: 0, down: 0 } };
    }
  } else return moveInText();
  cm.dispatch({
    changes,
    effects: restore.of(places),
    selection: EditorSelection.create([EditorSelection.cursor(anchor, 1)]),
    annotations: Transaction.addToHistory.of(false),
  });
  return true;
}
