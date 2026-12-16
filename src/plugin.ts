import {
  FuzzySuggestModal,
  ItemView,
  MarkdownRenderChild,
  MarkdownRenderer,
  Notice,
  Plugin,
  TFile,
  editorInfoField,
  editorLivePreviewField,
  loadPdfJs,
  type MarkdownPostProcessorContext,
} from 'obsidian';
import { isolateHistory } from '@codemirror/commands';
import { StateField, type EditorState } from '@codemirror/state';
import { Decoration, EditorView, WidgetType, type DecorationSet } from '@codemirror/view';
import { createInsert, patch, scan, type Insert, type Operation } from './document.ts';
import { Library } from './paper.ts';
import type { Writer } from './writing.ts';
import { Desk, type Context, type Tool, type Mode } from './desk.ts';
import { options, startingSplit, Settings } from './options.ts';

// Obsidian installs its global DOM helpers on every editor window.
declare global {
  interface Window {
    createDiv: typeof createDiv;
    createSpan: typeof createSpan;
    createEl: typeof createEl;
  }
}

class Choose extends FuzzySuggestModal<TFile> {
  choose?: (f: TFile) => void;
  getItems() {
    return this.app.vault.getFiles().filter((f) => /\.pdf$/i.test(f.path));
  }
  getItemText(f: TFile) {
    return f.path;
  }
  onChooseItem(f: TFile) {
    this.choose?.(f);
  }
}

const commands: Record<Tool, string> = {
  closer: 'Zoom in on selected page',
  farther: 'Zoom out of selected page',
  fit: 'Fit selected page',
  expand: 'Toggle full-window view',
  center: 'Toggle centered PDF with notes on both sides',
  detach: 'Remove PDF and keep notes',
};

function commit(view: EditorView, uid: string, action: Operation, firstEdit = false) {
  const src = view.state.doc.toString();
  const item = scan(src).find((x) => x.uid === uid);
  if (!item) {
    new Notice('No unique PDF block found. Check Source mode.');
    return false;
  }
  try {
    const change = patch(src, item, action);
    if (!change) return true;
    const detach = action.type === 'detach';
    view.dispatch({
      changes: change,
      annotations: firstEdit ? isolateHistory.of('before') : undefined,
      selection: detach ? { anchor: item.start } : undefined,
      scrollIntoView: detach,
      userEvent:
        action.type === 'edit' || action.type === 'gap' ? 'input.type' : 'margin.' + action.type,
    });
    return true;
  } catch (e) {
    new Notice(e instanceof Error ? e.message : 'Unable to edit the note.');
    return false;
  }
}

const mounted = Symbol('alongside');
type Anchor = HTMLElement & { [mounted]?: Desk };

class Inline extends WidgetType {
  constructor(
    private extension: Alongside,
    private file: string,
    private spec: Insert,
    private size: { px: number },
  ) {
    super();
  }
  get estimatedHeight() {
    return this.size.px;
  }
  eq(previous: Inline) {
    return previous.file === this.file && previous.spec.original === this.spec.original;
  }
  toDOM(view: EditorView) {
    const node: Anchor = view.dom.win.createDiv();
    node.className = 'mg-origin';
    const uid = this.spec.uid;
    const desk = (node[mounted] = this.extension.mount(
      node,
      this.file,
      this.spec,
      'edit',
      {
        view,
        commit: (op, firstEdit) => commit(view, uid, op, firstEdit),
      },
      view.scrollDOM,
    ));
    const measure = new ResizeObserver(() => {
      if (node.offsetHeight) this.size.px = node.offsetHeight;
    });
    measure.observe(node);
    desk.register(() => measure.disconnect());
    return node;
  }
  updateDOM(node: Anchor) {
    const desk = node[mounted];
    if (!desk || desk.file !== this.file || node.dataset.token !== this.spec.uid) return false;
    desk.accept(this.spec);
    return true;
  }
  destroy(node: Anchor) {
    node[mounted]?.unload();
    delete node[mounted];
  }
  ignoreEvent() {
    return true;
  }
}

function live(plugin: Alongside) {
  const heights = new WeakMap<TFile, Map<string, { px: number }>>();
  function ranges(state: EditorState) {
    const file = state.field(editorInfoField, false)?.file;
    if (!file || !state.field(editorLivePreviewField, false)) return Decoration.none;
    const records = scan(state.doc.toString());
    const memory = heights.get(file) ?? new Map<string, { px: number }>();
    heights.set(file, memory);
    const widgets = records.map((r) => {
      const size = memory.get(r.uid) ?? { px: -1 };
      memory.set(r.uid, size);
      const widget = new Inline(plugin, file.path, r, size);
      return Decoration.replace({ block: true, widget }).range(r.start, r.limit);
    });
    return Decoration.set(widgets);
  }
  const marks = StateField.define<DecorationSet>({
    create: ranges,
    update: (last, tr) => {
      const before = tr.startState,
        after = tr.state;
      return tr.docChanged ||
        before.field(editorLivePreviewField, false) !== after.field(editorLivePreviewField, false) ||
        before.field(editorInfoField, false)?.file !== after.field(editorInfoField, false)?.file
        ? ranges(after)
        : last;
    },
    provide: (field) => [
      EditorView.decorations.from(field),
      EditorView.atomicRanges.of((v) => v.state.field(field)),
    ],
  });
  return marks;
}

export default class Alongside extends Plugin {
  private env!: Context;
  private focused?: Desk;
  private open = new Set<Desk>();
  mount(
    host: HTMLElement,
    file: string,
    item: Insert,
    mode: Mode,
    writer?: Writer,
    scroller?: HTMLElement,
  ) {
    host.dataset.token = item.uid;
    const desk = new Desk(this.env, host, file, item, mode, writer, scroller);
    this.open.add(desk);
    desk.register(() => {
      this.open.delete(desk);
      if (this.focused === desk) this.focused = undefined;
    });
    return desk;
  }
  async onload() {
    const preferences = options(await this.loadData());
    this.env = {
      app: this.app,
      preferences,
      library: new Library(() => loadPdfJs()),
      select: (desk) => {
        this.focused = desk ?? undefined;
      },
    };
    this.addSettingTab(
      new Settings(this, preferences, () => {
        for (const desk of this.open) desk.appearance();
        void this.saveData(preferences);
      }),
    );
    this.addCommand({
      id: 'attach',
      name: 'Insert PDF notes',
      editorCallback: (editor, view) => {
        if (!view.file) return;
        const original = view.file;
        const dialog = new Choose(this.app);
        dialog.setPlaceholder('Search vault PDFs');
        dialog.choose = (file) => {
          if (original !== view.file) return;
          const cursor = editor.getCursor('to');
          const source = editor.getValue();
          const pos = editor.posToOffset(cursor);
          if (scan(source).some((r) => r.start < pos && pos < r.limit)) {
            new Notice('Place the cursor outside the existing PDF first.');
            return;
          }
          try {
            const block = createInsert(file.path, startingSplit(preferences));
            const prefix = source.slice(0, pos);
            const pad = !prefix || prefix.endsWith('\n\n') ? '' : prefix.endsWith('\n') ? '\n' : '\n\n';
            const addition = pad + block + '\n\n';
            editor.replaceRange(addition, cursor);
            editor.setCursor(editor.offsetToPos(pos + addition.length));
          } catch {
            new Notice('Remove brackets, # or | from the PDF path and try again.');
          }
        };
        dialog.open();
      },
    });
    for (const id of Object.keys(commands) as Tool[]) {
      this.addCommand({
        id,
        name: commands[id],
        checkCallback: (onlyCheck) => {
          const desk = this.focused;
          if (
            !desk ||
            !this.app.workspace.getActiveViewOfType(ItemView)?.containerEl.contains(desk.host)
          )
            return false;
          if ((id === 'detach' || id === 'center') && desk.panel.dataset.mode !== 'edit') return false;
          if (!onlyCheck) desk.run(id);
          return true;
        },
      });
    }
    this.registerEditorExtension(live(this));
    this.registerMarkdownPostProcessor((el, ctx) => this.preview(el, ctx));
  }
  onunload() {
    for (const desk of this.open) desk.unload();
  }
  private async preview(el: HTMLElement, ctx: MarkdownPostProcessorContext) {
    if (el.closest('.mg-desk,.mg-output')) return;
    const print = el.matches('.markdown-preview-view') && !!el.closest('.print');
    const info = print ? null : ctx.getSectionInfo(el);
    if (!info && !print) return;
    const note = this.app.vault.getAbstractFileByPath(ctx.sourcePath);
    if (!(note instanceof TFile)) return;
    const text = (info?.text ?? (await this.app.vault.cachedRead(note))).replaceAll('\r\n', '\n');
    const blocks = scan(text);
    if (!blocks.length) return;
    if (info) {
      // Section metadata uses inclusive line coordinates. Mount once at the
      // PDF wikilink and leave unrelated Markdown to the native renderer.
      const line = (offset: number) => text.substring(0, offset).split('\n').length - 1;
      const match = blocks.find(
        (b) => line(b.start) <= info.lineStart && info.lineEnd <= line(b.limit) + 1,
      );
      if (!match) return;
      const pivot = line(match.reference.start);
      if (pivot < info.lineStart || pivot > info.lineEnd) {
        el.classList.add('mg-consumed');
        return;
      }
      const outlet = el.win.createDiv();
      outlet.className = 'mg-origin';
      el.replaceChildren(outlet);
      const owner = new MarkdownRenderChild(outlet);
      ctx.addChild(owner);
      const pane = el.closest<HTMLElement>('.markdown-preview-view') ?? el;
      const view = this.mount(outlet, ctx.sourcePath, match, 'read', undefined, pane);
      owner.register(() => view.unload());
      await view.ready;
      return;
    }
    const output = el.win.createDiv();
    output.className = 'mg-output';
    const title = el.querySelector(':scope > h1');
    el.replaceChildren(...(title ? [title] : []), output);
    const owner = new MarkdownRenderChild(output);
    ctx.addChild(owner);
    let cursor = 0;
    const markdown = async (value: string) => {
      if (!value.trim()) return;
      const fragment = output.createDiv();
      await MarkdownRenderer.render(this.app, value, fragment, ctx.sourcePath, owner);
    };
    for (const item of blocks) {
      await markdown(text.slice(cursor, item.start));
      const node = output.createDiv();
      const desk = this.mount(node, ctx.sourcePath, item, 'print');
      owner.register(() => desk.unload());
      await desk.ready;
      cursor = item.limit;
    }
    await markdown(text.slice(cursor));
  }
}
