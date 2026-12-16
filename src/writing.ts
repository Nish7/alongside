import {
  placement,
  placementHistory,
  project,
  segments,
  writes,
  type Place,
  type Piece,
} from './lane.ts';
import { direction, halfPage, step } from './navigation.ts';
import { align, alignment, connectScrolling } from './geometry.ts';
import {
  liveMarkdown,
  listIndent,
  listPrefix,
  matchEditorLines,
  preserveWritingLayout,
} from './markdown.ts';
import { EditorView, keymap, drawSelection } from '@codemirror/view';
import { EditorState, EditorSelection } from '@codemirror/state';
import { defaultKeymap, history, redo, undo } from '@codemirror/commands';
import { vim } from '@replit/codemirror-vim';
import { Component, MarkdownRenderer, Notice, type App } from 'obsidian';
import {
  address,
  forbidden,
  origin,
  pinForClick,
  sorted,
  type Entry,
  type Pin,
  type Operation,
} from './document.ts';

export interface Writer {
  view: EditorView;
  commit: (action: Operation, firstEdit?: boolean) => boolean;
}
function delimit(mark: string) {
  return (v: EditorView) => {
    const range = v.state.selection.main;
    const value = v.state.sliceDoc(range.from, range.to);
    const inset = range.from + mark.length;
    v.dispatch({
      changes: v.state.replaceSelection(mark + value + mark).changes,
      selection: EditorSelection.single(inset, inset + value.length),
    });
    return true;
  };
}
function nextItem(editor: EditorView) {
  const cursor = editor.state.selection.main;
  const row = editor.state.doc.lineAt(cursor.head);
  if (!cursor.empty || editor.state.selection.ranges.length !== 1) return false;
  const parts = listPrefix(editor);
  if (!parts || cursor.head < row.from + parts[0].length) return false;
  if (parts[0].length === row.length) editor.dispatch({ changes: { from: row.from, to: row.to } });
  else {
    const bullet = parts[2].replace(/^\d+/, (n) => String(Number(n) + 1));
    const task = parts[0].includes('[') ? '[ ] ' : '';
    editor.dispatch(editor.state.replaceSelection('\n' + parts[1] + bullet + ' ' + task));
  }
  return true;
}

interface Annotation {
  pin: Pin;
  element: HTMLElement;
  value: string;
  render?: Component;
}
// Preview and source can wrap differently, and fences are invisible in preview.
// Resolve the clicked text before replacing the preview with CodeMirror. Fall
// back to coordinates for ambiguous matches and content supplied by plugins.
function previewOffset(item: Annotation, pointer: MouseEvent) {
  const doc = item.element.ownerDocument;
  const hit = doc.caretPositionFromPoint?.(pointer.clientX, pointer.clientY);
  if (!hit || hit.offsetNode.nodeType !== 3 || !item.element.contains(hit.offsetNode)) return;
  const startAt = hit.offsetNode.parentElement?.dataset.from;
  if (startAt !== undefined && hit.offsetNode.parentElement?.closest('.mg-source-line'))
    return Number(startAt) + hit.offset;
  const text = hit.offsetNode.nodeValue;
  if (!text || !text.trim()) return;
  const match = (part: string, offset: number) => {
    const index = item.value.indexOf(part);
    if (index >= 0 && index === item.value.lastIndexOf(part)) return index + offset;
  };
  const exact = match(text, hit.offset);
  if (exact !== undefined) return exact;
  // A single DOM text node may span several source lines with separate prefixes.
  const start = text.lastIndexOf('\n', hit.offset - 1) + 1;
  const end = text.indexOf('\n', hit.offset);
  const line = text.slice(start, end < 0 ? text.length : end);
  if (line.trim() && hit.offset >= start) return match(line, hit.offset - start);
}

interface Session {
  cm: EditorView;
  lane: Column[];
  stack: HTMLElement;
  saving: boolean;
  failed: boolean;
  frame?: number;
  owner: Column;
}

const columns = new WeakMap<Element, Column>();
export class Column {
  private cards = new Map<number, Annotation>();
  private editing?: Session;
  private watcher: ResizeObserver;
  private readonly accessibleName?: HTMLElement;
  private stopped = false;
  constructor(
    private app: App,
    private file: string,
    private page: number,
    readonly area: HTMLElement,
    readonly slide: HTMLElement,
    private writer?: Writer,
    readonly flow = false,
  ) {
    const layout = () => {
      if (this.editing) {
        this.schedule(this.editing);
        return;
      }
      if (this.flow) return;
      const lineHeight =
        parseFloat(area.ownerDocument.defaultView!.getComputedStyle(area).lineHeight) || 20;
      const width = area.clientWidth;
      const height = slide.clientHeight;
      const ordered = Array.from(this.cards.values()).sort((a, b) => sorted(a.pin, b.pin));
      const sizes = ordered.map((a) => a.element.getBoundingClientRect().height);
      let bottom = 0;
      ordered.forEach(({ element, pin }, i) => {
        const desired = (height * pin.down) / 10000;
        const indent = Math.min(Math.max(width - lineHeight * 2, 0), (width * pin.across) / 10000);
        element.style.marginInlineStart = indent + 'px';
        element.style.marginBlockStart = Math.max(desired - bottom, 0) + 'px';
        bottom = Math.max(desired, bottom) + sizes[i];
      });
    };
    this.watcher = new ResizeObserver(layout);
    this.watcher.observe(slide);
    this.watcher.observe(area);
    this.arrange = layout;
    if (!writer) return;
    columns.set(area, this);

    area.tabIndex = 0;
    area.setAttribute('role', 'group');
    // Obsidian displays aria-label as a tooltip. Reference a hidden name
    // instead, outside the column so empty writing areas stay empty.
    const name = (this.accessibleName = area.win.createSpan());
    name.hidden = true;
    name.id = 'mg-writing-' + crypto.randomUUID();
    name.textContent = this.label();
    (area.closest('.mg-desk') ?? area.parentElement)?.append(name);
    area.setAttribute('aria-labelledby', name.id);
    area.onclick = (e) => {
      if (area.ownerDocument.getSelection()?.toString() || !writer) return;
      const target = e.target as HTMLElement;
      if (target.closest('a,button,input,details,textarea,video,.mg-compose')) return;
      const found = Array.from(this.cards.values()).find((item) => item.element.contains(target));
      if (found) this.start(found, e, previewOffset(found, e));
      else if (this.flow) this.start(this.locate(origin), e);
      else if (target === area) {
        const y = e.clientY - area.getBoundingClientRect().top;
        const leading =
          parseFloat(area.ownerDocument.defaultView!.getComputedStyle(area).lineHeight) || 20;
        const point = pinForClick(y, slide.clientHeight || area.clientHeight, leading);
        this.start(this.locate(point));
      }
    };
    area.onkeydown = (e) => {
      if (e.target !== area) {
        e.stopPropagation();
        return;
      }
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        e.stopPropagation();
        this.start(this.locate(origin));
      }
    };
  }
  private label() {
    const label = this.flow
      ? this.page
        ? 'Write after page ' + this.page
        : 'Write before the first page'
      : 'Write beside page ' + this.page;
    return this.area.hasAttribute('data-other') ? label + ' (second margin)' : label;
  }
  readonly arrange: () => void;
  private locate(pin: Pin) {
    const key = address(pin);
    const existing = this.cards.get(key);
    if (existing) return existing;
    const element = this.area.win.createDiv();
    element.className = 'mg-writing';
    const next = [...this.cards.values()]
      .sort((a, b) => sorted(a.pin, b.pin))
      .find((a) => address(a.pin) > key);
    this.area.insertBefore(element, next?.element ?? null);
    const item: Annotation = { pin: { across: pin.across, down: pin.down }, value: '', element };
    this.cards.set(key, item);
    this.watcher.observe(element);
    return item;
  }
  private discard(item: Annotation) {
    item.render?.unload();
    this.watcher.unobserve(item.element);
    item.element.remove();
    this.cards.delete(address(item.pin));
  }
  private async show(item: Annotation) {
    item.render?.unload();
    const scope = (item.render = new Component());
    scope.load();
    const fragment = this.area.win.createDiv();
    fragment.className = 'mg-rich';
    // Markdown discards empty lines at both ends of a note. Reserve them in
    // the preview too, including notes pinned beside a slide.
    const value = item.value;
    if (this.flow || this.writer) {
      const lines = value.split('\n');
      const leading = lines.findIndex((line) => line.trim());
      if (this.flow || leading < 0) fragment.style.minHeight = lines.length + 'lh';
      if (leading >= 0) {
        if (leading) fragment.style.paddingBlockStart = leading + 'lh';
        let trailing = 0;
        while (!lines[lines.length - 1 - trailing].trim()) trailing++;
        if (trailing) fragment.style.paddingBlockEnd = trailing + 'lh';
      }
    }
    item.element.replaceChildren(fragment);
    try {
      await MarkdownRenderer.render(this.app, value, fragment, this.file, scope);
      if (this.writer && item.render === scope && !matchEditorLines(value, fragment))
        preserveWritingLayout(value, fragment);
    } catch {
      fragment.textContent = value;
    }
    if (!this.stopped && item.render === scope) this.arrange();
  }
  sync(data: Entry[]) {
    const needed = new Set<number>();
    const renders: Promise<void>[] = [];
    for (const entry of data) {
      needed.add(address(entry));
      const item = this.locate(entry);
      if (item.value === entry.body) continue;
      item.value = entry.body;
      if (!this.editing) renders.push(this.show(item));
    }
    for (const [id, item] of this.cards) {
      if (needed.has(id)) continue;
      this.discard(item);
    }
    const session = this.editing;
    if (session && !session.saving && !session.failed) session.owner.rebase(session);
    this.arrange();
    return Promise.all(renders);
  }
  private pieces(lane: Column[]): Piece[] {
    return lane.flatMap((col) => {
      const { page: n, flow } = col;
      const list = [...col.cards.values()].sort((a, b) => sorted(a.pin, b.pin));
      if (!list.length) return [{ place: { n, flow, pin: origin }, value: '' }];
      return list.map(({ pin, value }) => ({ place: { n, flow, pin }, value }));
    });
  }

  private resolve(lane: Column[], place: Place) {
    return lane.find((col) => col.page === place.n && col.flow === place.flow)!;
  }
  private current(session: Session) {
    const { state } = session.cm;
    const line = state.doc.lineAt(state.selection.main.head);
    return this.resolve(session.lane, state.field(placement)[line.number - 1]);
  }
  private schedule(session: Session) {
    if (session.frame !== undefined || this.editing !== session) return;
    session.frame = this.area.ownerDocument.defaultView!.requestAnimationFrame(() => {
      session.frame = undefined;
      if (this.editing === session) this.layout(session);
    });
  }
  private layout(session: Session) {
    const columnsByPlace = new Map(session.lane.map((col) => [col.page * 2 + Number(col.flow), col]));
    return align(session.cm, session.stack, session.lane, (place) =>
      columnsByPlace.get(place.n * 2 + Number(place.flow))!,
    );
  }

  private frame() {
    return (
      this.area.closest('.mg-desk[popover]') ??
      this.writer?.view?.scrollDOM ??
      this.area.ownerDocument.scrollingElement!
    );
  }

  private start(item: Annotation, pointer?: MouseEvent, offset?: number) {
    const writer = this.writer;
    const stack = this.area.closest<HTMLElement>('.mg-stack');
    if (!writer || !stack || this.stopped) return;
    if (this.editing) {
      if (this.editing.failed) return;
      this.editing.owner.finish();
      item = this.locate(item.pin);
    }
    const other = this.area.hasAttribute('data-other');
    const lane = [...stack.querySelectorAll<HTMLElement>('.mg-column,.mg-flow')]
      .filter(
        (el) =>
          el.hasAttribute('data-other') === other &&
          (!other || stack.closest('[data-centered]') || el.hasChildNodes()),
      )
      .map((el) => columns.get(el)!)
      .filter(Boolean);
    for (const col of lane) {
      col.area.classList.add('mg-editing');
      for (const card of col.cards.values()) {
        card.render?.unload();
        card.render = undefined;
        card.element.replaceChildren();
      }
    }
    const parts = this.pieces(lane);
    const index = parts.findIndex(
      (p) =>
        p.place.n === this.page &&
        p.place.flow === this.flow &&
        address(p.place.pin) === address(item.pin),
    );
    const from = parts.slice(0, index).reduce((n, p) => n + p.value.length + 1, 0);
    const state = this.createState(lane, parts, from + (offset ?? item.value.length));
    const cm = new EditorView({ parent: this.area, state });
    const session: Session = { lane, owner: this, cm, stack, saving: false, failed: false };
    for (const col of lane) col.editing = session;
    connectScrolling(cm, this.frame());
    cm.dom.addEventListener('mousedown', this.spaceClick, true);
    this.layout(session);
    cm.focus();
    if (pointer && item.value && offset === undefined) {
      const pos = cm.posAtCoords({ x: pointer.clientX, y: pointer.clientY }, false);
      cm.dispatch({ selection: { anchor: Math.max(from, Math.min(from + item.value.length, pos)) } });
    }
    this.schedule(session);
  }
  private spaceClick = (event: MouseEvent) => {
    const session = this.editing;
    if (
      !session ||
      session.failed ||
      event.button ||
      event.shiftKey ||
      !(event.target as HTMLElement).closest('.mg-space')
    )
      return;
    const target = session.lane.find((col) => {
      const box = col.area.getBoundingClientRect();
      return event.clientY >= box.top && event.clientY < box.bottom;
    });
    if (!target) return;
    event.preventDefault();
    event.stopPropagation();
    const box = target.area.getBoundingClientRect();
    const pin = target.flow
      ? origin
      : pinForClick(event.clientY - box.top, target.slide.clientHeight, session.cm.defaultLineHeight);
    this.finish();
    target.start(target.locate(pin));
  };

  private createState(lane: Column[], parts: Piece[], cursor: number) {
    const writer = this.writer!;
    const vault = this.app.vault as { getConfig?: (key: string) => unknown };
    const useVim =
      vault.getConfig?.('vimMode') === true || writer.view?.scrollDOM.classList.contains('cm-vimMode');
    // Keep typing grouped within a session, but never undo through a PDF click.
    let firstEdit = true;
    const { doc, places } = project(parts);
    return EditorState.create({
      doc,
      selection: { anchor: Math.min(cursor, doc.length) },
      extensions: [
        placement.init(() => places),
        alignment,
        EditorView.editorAttributes.of({ class: 'mg-compose' }),
        EditorView.contentAttributes.compute([placement, 'selection'], (state) => {
          const place = state.field(placement)[state.doc.lineAt(state.selection.main.head).number - 1];
          return {
            'aria-labelledby': this.resolve(lane, place).accessibleName!.id,
            spellcheck: 'true',
          };
        }),
        EditorView.lineWrapping,
        liveMarkdown,
        EditorView.domEventHandlers({
          keydown: (event, cm) => {
            const session = this.editing;
            if (!session || session.failed) return false;
            const delta = direction(event, cm);
            if (!delta) return false;
            const rows = this.layout(session);
            if (event.ctrlKey) {
              const frame = this.frame();
              const distance = (delta * frame.clientHeight) / 2;
              const top = frame.scrollTop;
              if (!halfPage(cm, rows, distance)) return false;
              this.layout(session);
              frame.scrollTop = top + distance;
              return true;
            }
            if (!step(cm, rows, delta)) return false;
            this.layout(session);
            cm.dispatch({ effects: EditorView.scrollIntoView(cm.state.selection.main.head) });
            return true;
          },
        }),
        useVim ? [vim(), history(), placementHistory, drawSelection()] : [],
        EditorState.transactionFilter.of((tr) => {
          if (!tr.docChanged || !forbidden(tr.newDoc.toString())) return tr;
          new Notice('That line is reserved for Alongside. Indent it to use it as an example.');
          return [];
        }),
        keymap.of([
          {
            key: 'Escape',
            run: () => {
              if (this.editing) this.current(this.editing).area.focus({ preventScroll: true });
              return true;
            },
          },
          { key: 'Enter', run: nextItem },
          listIndent,
          { key: 'Mod-b', run: delimit('**') },
          { key: 'Mod-i', run: delimit('*') },
          { key: 'Mod-z', run: () => undo(writer.view), shift: () => redo(writer.view) },
          { key: 'Mod-y', run: () => redo(writer.view) },
          ...defaultKeymap,
        ]),
        EditorView.updateListener.of((update) => {
          const session = this.editing;
          if (!session || session.cm !== update.view) return;
          if (update.docChanged || update.geometryChanged || update.viewportChanged)
            this.schedule(session);
          if (!update.docChanged || session.failed) return;
          const changes = writes(update.startState, update.state);
          if (!changes.length) return;
          session.saving = true;
          try {
            const action: Operation =
              changes.length === 1 ? changes[0] : { type: 'batch', writes: changes };
            if (!writer.commit(action, firstEdit)) {
              session.failed = true;
              new Notice(
                'Alongside could not save this change. Copy your text before leaving the editor.',
                8000,
              );
            }
          } finally {
            firstEdit = false;
            session.saving = false;
          }
        }),
        EditorView.domEventHandlers({
          blur: (_, view) => {
            queueMicrotask(() => {
              if (this.editing?.cm === view && !view.hasFocus) this.finish();
            });
          },
        }),
      ],
    });
  }

  // Parent undo, redo and edits from another pane may add/remove placements.
  // Re-read their identities as well as their text so stale pins cannot win.
  private rebase(session: Session) {
    const { cm, lane } = session;
    const cursor = cm.state.selection.main.head;
    const active = cm.state.doc.lineAt(cursor);
    const old = cm.state.field(placement)[active.number - 1];
    const pieces = this.pieces(lane);
    const index = pieces.findIndex(
      (p) =>
        p.place.n === old.n && p.place.flow === old.flow && address(p.place.pin) === address(old.pin),
    );
    const segment = segments(cm.state.doc, cm.state.field(placement)).find((p) => p.place === old)!;
    const pos =
      index < 0
        ? cursor
        : pieces.slice(0, index).reduce((sum, p) => sum + p.value.length + 1, 0) +
          Math.min(cursor - segment.from, pieces[index].value.length);
    cm.setState(this.createState(lane, pieces, pos));
    connectScrolling(cm, this.frame());
    this.schedule(session);
  }

  private finish(render = true) {
    const session = this.editing;
    if (!session) return;
    if (session.frame !== undefined)
      this.area.ownerDocument.defaultView!.cancelAnimationFrame(session.frame);
    session.cm.destroy();
    for (const col of session.lane) {
      col.editing = undefined;
      col.area.classList.remove('mg-editing');
      col.area.style.removeProperty('--mg-occupied');
      for (const item of col.cards.values()) {
        if (!item.value) col.discard(item);
        else if (render && !col.stopped) void col.show(item);
      }
      col.arrange();
    }
  }
  destroy() {
    this.stopped = true;
    this.watcher.disconnect();
    this.accessibleName?.remove();
    if (this.editing) this.editing.owner.finish(false);
    for (const a of this.cards.values()) a.render?.unload();
    this.cards.clear();
    columns.delete(this.area);
    this.area.onclick = null;
    this.area.onkeydown = null;
  }
}
