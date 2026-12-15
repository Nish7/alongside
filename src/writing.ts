import { EditorView, keymap, drawSelection } from '@codemirror/view';
import { EditorState, EditorSelection, Transaction } from '@codemirror/state';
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
  commit: (action: Operation) => boolean;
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
  if (!cursor.empty || cursor.head !== row.to) return false;
  const parts = /^(\s*)(\d+[.)]|[*+-])\s+(?:\[[ xX]\]\s+)?/.exec(row.text);
  if (!parts) return false;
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
interface Session {
  item: Annotation;
  cm: EditorView;
  importing: boolean;
}

// A writing column owns one temporary CM editor. The surrounding Markdown
// document is authoritative, including when the user invokes history commands.
export class Column {
  private cards = new Map<number, Annotation>();
  private editing?: Session;
  private watcher: ResizeObserver;
  private stopped = false;
  constructor(
    private app: App,
    private file: string,
    private page: number,
    readonly area: HTMLElement,
    private slide: HTMLElement,
    private writer?: Writer,
    private flow = false,
  ) {
    const layout = () => {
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
    area.tabIndex = 0;
    area.setAttribute('role', 'group');
    area.setAttribute('aria-label', this.label());
    area.onclick = (e) => {
      if (area.ownerDocument.getSelection()?.toString() || !writer) return;
      const target = e.target as HTMLElement;
      if (target.closest('a,button,input,details,textarea,video,.mg-compose')) return;
      const found = Array.from(this.cards.values()).find((item) => item.element.contains(target));
      if (found) this.start(found, e);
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
    if (!this.flow) return 'Write beside page ' + this.page;
    return this.page ? 'Write after page ' + this.page : 'Write before the first page';
  }
  readonly arrange: () => void;
  private locate(pin: Pin) {
    const key = address(pin);
    const existing = this.cards.get(key);
    if (existing) return existing;
    const element = this.area.ownerDocument.createElement('div');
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
    const fragment = this.area.ownerDocument.createElement('div');
    fragment.className = 'mg-rich';
    if (this.flow) {
      // Markdown collapses empty lines. Reserve their height even after blur.
      const lines = item.value.split('\n');
      fragment.style.minHeight = lines.length + 'lh';
      const leading = lines.findIndex((line) => line.trim());
      if (leading > 0) fragment.style.paddingBlockStart = leading + 'lh';
    }
    item.element.replaceChildren(fragment);
    try {
      await MarkdownRenderer.render(this.app, item.value, fragment, this.file, scope);
    } catch {
      fragment.textContent = item.value;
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
      if (item !== this.editing?.item) renders.push(this.show(item));
    }
    for (const [id, item] of this.cards) {
      if (needed.has(id)) continue;
      if (this.editing?.item === item) item.value = '';
      else this.discard(item);
    }
    const session = this.editing;
    if (session && session.cm.state.doc.toString() !== session.item.value) {
      session.importing = true;
      try {
        const cm = session.cm;
        const next = session.item.value;
        const cursor = Math.min(cm.state.selection.main.head, next.length);
        cm.dispatch({
          changes: { from: 0, to: cm.state.doc.length, insert: next },
          annotations: Transaction.addToHistory.of(false),
          selection: { anchor: cursor },
        });
      } finally {
        session.importing = false;
      }
    }
    this.arrange();
    return Promise.all(renders);
  }
  private finish() {
    const old = this.editing;
    if (!old) return;
    this.editing = undefined;
    old.cm.destroy();
    if (old.item.value) void this.show(old.item);
    else this.discard(old.item);
    this.arrange();
  }
  private start(item: Annotation, pointer?: MouseEvent) {
    const writer = this.writer;
    if (!writer || this.stopped || this.editing?.item === item) return;
    this.finish();
    item.render?.unload();
    item.render = undefined;
    item.element.replaceChildren();
    // Read the preference when opening a card so changes apply without a reload.
    const vault = this.app.vault as { getConfig?: (key: string) => unknown };
    const useVim =
      vault.getConfig?.('vimMode') === true || writer.view?.scrollDOM.classList.contains('cm-vimMode');
    const cm = new EditorView({
      parent: item.element,
      doc: item.value,
      extensions: [
        EditorView.editorAttributes.of({ class: 'mg-compose' }),
        EditorView.contentAttributes.of({
          'aria-label': this.label(),
          spellcheck: 'true',
        }),
        EditorView.lineWrapping,
        useVim ? [vim(), history(), drawSelection()] : [],
        EditorState.transactionFilter.of((tr) => {
          if (!tr.docChanged || !forbidden(tr.newDoc.toString())) return tr;
          new Notice('That line is reserved for Alongside. Indent it to use it as an example.');
          return [];
        }),
        keymap.of([
          {
            key: 'Escape',
            run: () => {
              this.area.focus({ preventScroll: true });
              return true;
            },
          },
          { key: 'Enter', run: nextItem },
          { key: 'Mod-b', run: delimit('**') },
          { key: 'Mod-i', run: delimit('*') },
          { key: 'Mod-z', run: () => undo(writer.view), shift: () => redo(writer.view) },
          { key: 'Mod-y', run: () => redo(writer.view) },
          ...defaultKeymap,
        ]),
        EditorView.updateListener.of((update) => {
          const session = this.editing;
          if (!update.docChanged || !session || session.importing || session.item !== item) return;
          const value = update.state.doc.toString();
          const change = { n: this.page, value, expected: item.value };
          if (
            writer.commit(
              this.flow ? { type: 'gap', ...change } : { type: 'edit', pin: item.pin, ...change },
            )
          )
            item.value = value;
          else
            new Notice(
              'Alongside could not save this change. Copy your text before leaving the editor.',
              8000,
            );
        }),
        EditorView.domEventHandlers({
          blur: (_, view) => {
            queueMicrotask(() => {
              if (!this.stopped && this.editing?.cm === view && !view.hasFocus) this.finish();
            });
          },
        }),
      ],
    });
    this.editing = { item, cm, importing: false };
    this.arrange();
    cm.focus();
    const pos = pointer ? cm.posAtCoords({ x: pointer.clientX, y: pointer.clientY }, false) : null;
    cm.dispatch({ selection: { anchor: pos ?? cm.state.doc.length } });
  }
  destroy() {
    this.stopped = true;
    this.watcher.disconnect();
    this.editing?.cm.destroy();
    for (const a of this.cards.values()) a.render?.unload();
    this.cards.clear();
    this.area.onclick = null;
    this.area.onkeydown = null;
  }
}
