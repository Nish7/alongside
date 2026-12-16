import { BlockType, Decoration, EditorView, WidgetType, type DecorationSet } from '@codemirror/view';
import { RangeSet, StateField, StateEffect, type Range } from '@codemirror/state';
import { getCM, Vim } from '@replit/codemirror-vim';
import { placement, segments, type Place } from './lane.ts';

class Space extends WidgetType {
  constructor(readonly size: number) {
    super();
  }
  get estimatedHeight() {
    return this.size;
  }
  eq(b: Space) {
    return b.size === this.size;
  }
  toDOM(view: EditorView) {
    const node = view.dom.win.createDiv();
    node.className = 'mg-space';
    node.style.height = this.size + 'px';
    return node;
  }
}
const position = StateEffect.define<DecorationSet>();
export const alignment = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update: (set, tr) => tr.effects.find((e) => e.is(position))?.value ?? set.map(tr.changes),
  provide: (field) => EditorView.decorations.from(field),
});

export interface Region {
  area: HTMLElement;
  slide: HTMLElement;
  flow: boolean;
}

// Keep the PDF grid in charge of physical geometry. Blank vertical space
// is a block widget, never a run of newlines in a yank or a deletion.
export function align(
  cm: EditorView,
  stack: HTMLElement,
  regions: Region[],
  resolve: (place: Place) => Region,
) {
  const { state } = cm;
  const rows = segments(state.doc, state.field(placement));
  // CodeMirror starts with an estimated line height before measuring the
  // mounted editor. Use the column's actual leading as the minimum on frame one.
  const area = regions[0].area;
  const leading = parseFloat(area.win.getComputedStyle(area).lineHeight) || cm.defaultLineHeight;
  const boxes = rows.map((row) => {
    let height = 0;
    for (let i = row.first; i <= row.last; i++) {
      const block = cm.lineBlockAt(state.doc.line(i).from);
      const parts = block.type;
      const measured =
        typeof parts !== 'number'
          ? parts.reduce((sum, p) => sum + (p.type === BlockType.Text ? p.height : 0), 0)
          : block.height;
      // Keep the browser's subpixel rounding once a line has been measured.
      height += measured + 0.5 < leading ? leading : measured;
    }
    return { ...row, height: height || cm.defaultLineHeight, region: resolve(row.place), start: 0 };
  });
  let index = 0;
  const sizes = regions.map((region) => {
    const { area, slide, flow } = region;
    const css = area.ownerDocument.defaultView!.getComputedStyle(area);
    const inset = flow ? parseFloat(css.paddingTop) || 0 : 0;
    let occupied = inset;
    const pageHeight = slide.clientHeight;
    while (boxes[index]?.region === region) {
      const box = boxes[index++];
      box.start = Math.max(occupied, flow ? 0 : (pageHeight * box.place.pin.down) / 10000);
      occupied = box.start + box.height;
    }
    // Keep fractional line heights. Rounding every gap up moves all later slides on blur.
    return occupied + inset;
  });
  regions.forEach(({ area }, i) => {
    const h = sizes[i] + 'px';
    if (area.style.getPropertyValue('--mg-occupied') !== h) area.style.setProperty('--mg-occupied', h);
  });
  const base = stack.getBoundingClientRect();
  const bounds = regions[0].area.getBoundingClientRect();
  cm.dom.style.setProperty('--mg-x', bounds.left - base.left + 'px');
  cm.dom.style.setProperty('--mg-width', bounds.width + 'px');
  let bottom = 0;
  const marks: Range<Decoration>[] = [];
  for (const row of boxes) {
    const target = row.region.area.getBoundingClientRect().top - base.top + row.start;
    const gap = Math.max(0, target - bottom);
    if (gap > 0)
      marks.push(Decoration.widget({ widget: new Space(gap), block: true, side: -1 }).range(row.from));
    if (row.place.pin.across) {
      const indent = Math.max(
        0,
        Math.min(
          bounds.width - 2 * cm.defaultLineHeight,
          (bounds.width * row.place.pin.across) / 10000,
        ),
      );
      for (let i = row.first; i <= row.last; i++) {
        marks.push(
          Decoration.line({ attributes: { style: '--mg-indent:' + indent + 'px' } }).range(
            state.doc.line(i).from,
          ),
        );
      }
    }
    bottom += gap + row.height;
  }
  const next = Decoration.set(marks, true);
  if (!RangeSet.eq([state.field(alignment)], [next])) cm.dispatch({ effects: position.of(next) });
  return boxes;
}

// Alongside bundles its own Vim instance. Register a motion on that
// instance so operators, counts and Visual mode use the same endpoint.
const buffers = new WeakMap<object, EditorView>();
for (const full of [true, false]) {
  const motion = full ? 'alongsidePage' : 'alongsideScroll';
  Vim.defineMotion(motion, (adapter, head, args) => {
    const cm = buffers.get(adapter);
    if (!cm) return head;
    const start = adapter.indexFromPos(head);
    const info = adapter.getScrollInfo();
    const step = full
      ? Math.max(cm.defaultLineHeight, info.clientHeight - 2 * cm.defaultLineHeight) *
        (args.repeat || 1)
      : args.repeat
        ? args.repeat * cm.defaultLineHeight
        : info.clientHeight / 2;
    const distance = (args.forward ? 1 : -1) * step;
    const end = screenPosition(cm, start, distance);
    const landed = cm.coordsAtPos(end);
    const origin = cm.contentDOM.getBoundingClientRect().top;
    const desired = info.top + distance;
    const y = landed
      ? Math.max(landed.bottom - origin - info.clientHeight, Math.min(desired, landed.top - origin))
      : desired;
    adapter.scrollTo(null, y);
    return adapter.posFromIndex(end);
  });
  for (const forward of [true, false]) {
    const key = full ? (forward ? '<C-f>' : '<C-b>') : forward ? '<C-d>' : '<C-u>';
    Vim.mapCommand(key, 'motion', motion, { forward, explicitRepeat: true }, {});
  }
}

// Vim normally scrolls the inner CodeMirror node. Its viewport here is the
// enclosing Obsidian pane (or the expanded desk), shared with the PDF.
export function connectScrolling(cm: EditorView, frame: Element) {
  const adapter = getCM(cm);
  if (!adapter) return;
  buffers.set(adapter, cm);
  const top = () =>
    frame === frame.ownerDocument.scrollingElement ? 0 : frame.getBoundingClientRect().top;
  const info = adapter.getScrollInfo.bind(adapter);
  adapter.getScrollInfo = () => ({
    ...info(),
    top: top() - cm.contentDOM.getBoundingClientRect().top,
    clientHeight: frame.clientHeight,
  });
  adapter.scrollTo = (_, y) => {
    if (y != null) frame.scrollTop += y - adapter.getScrollInfo().top;
  };
  const vertical = adapter.findPosV.bind(adapter);
  adapter.findPosV = (start, amount, unit, goal) => {
    if (unit !== 'page') return vertical(start, amount, unit, goal);
    return adapter.posFromIndex(
      screenPosition(
        cm,
        adapter.indexFromPos(start),
        amount * (frame.clientHeight - 2 * cm.defaultLineHeight),
      ),
    );
  };
}
export function screenPosition(cm: EditorView, from: number, distance: number) {
  const start = cm.coordsAtPos(from);
  const y = (start ? (start.top + start.bottom) / 2 : cm.documentTop) + distance;
  const pos = cm.posAtCoords(
    { x: start?.left ?? cm.contentDOM.getBoundingClientRect().left, y },
    false,
  );
  const doc = cm.state.doc;
  const origin = doc.lineAt(from),
    next = doc.lineAt(pos);
  if (distance > 0 && next.number <= origin.number && origin.number < doc.lines && pos <= from)
    return doc.line(origin.number + 1).from;
  if (distance < 0 && next.number >= origin.number && origin.number > 1 && pos >= from)
    return doc.line(origin.number - 1).from;
  return pos;
}
