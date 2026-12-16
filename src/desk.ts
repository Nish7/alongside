import { Component, Notice, type App, type TFile } from 'obsidian';
import { type Insert, type Split } from './document.ts';
import { Column, type Writer } from './writing.ts';
import { Library, Sheet, type Magnify, type Book } from './paper.ts';
import type { Preferences } from './options.ts';

export type Tool = Magnify | 'center' | 'expand' | 'detach';
export interface Context {
  app: App;
  preferences: Preferences;
  library: Library;
  select: (desk: Desk | null) => void;
}
export type Mode = 'edit' | 'read' | 'print';
type Row = { paper: HTMLElement; column: Column; sheet?: Sheet };

function box(parent: HTMLElement, cls: string) {
  const el = parent.createDiv();
  el.className = cls;
  return el;
}
const keys: Record<string, Tool> = {
  '+': 'closer',
  '=': 'closer',
  '-': 'farther',
  '0': 'fit',
  f: 'expand',
  F: 'expand',
  c: 'center',
  C: 'center',
};
const flipped = (s: Split) => (s.side === 'left' ? 100 - s.percent : s.percent);

export class Desk extends Component {
  readonly panel: HTMLElement;
  private stack: HTMLElement;
  private grips: HTMLElement[] = [];
  private others = new Map<Column, Column>();
  private rows = new Map<number, Row>();
  private gaps = new Map<number, Column>();
  private current = 1;
  private scale: ResizeObserver;
  private near: IntersectionObserver;
  private unpin?: () => void;
  private scrollTop = 0;
  private cycle = 0;
  private path?: string;
  private moving?: Split;
  private pointer?: number;
  private readonly frame: HTMLElement;
  private dead = false;
  ready: Promise<void>;
  constructor(
    readonly ctx: Context,
    readonly host: HTMLElement,
    readonly file: string,
    private model: Insert,
    private mode: Mode,
    private writer?: Writer,
    scroller?: HTMLElement,
  ) {
    super();
    this.load();
    this.frame = scroller ?? host.parentElement ?? host;
    const root = (this.panel = box(host, 'mg-desk'));
    root.dataset.mode = mode;
    this.stack = box(root, 'mg-stack');
    this.near = new IntersectionObserver(
      (records) => {
        for (const record of records) {
          const row = this.rows.get(+(record.target as HTMLElement).dataset.leaf!);
          if (record.target === row?.paper) row.sheet?.onScreen(record.isIntersecting);
        }
      },
      { rootMargin: '600px 0px' },
    );
    this.scale = new ResizeObserver((records) => {
      for (const { target } of records) {
        if (target === this.frame || target === this.host) this.measure();
        else if (target === this.stack)
          this.grips.forEach((bar) => bar.style.setProperty('height', this.stack.offsetHeight + 'px'));
        else this.rows.get(+(target as HTMLElement).dataset.leaf!)?.sheet?.reflow();
      }
    });
    if (mode !== 'print') {
      this.scale.observe(host);
      this.scale.observe(this.frame);
      this.scale.observe(this.stack);
      this.listen();
      if (writer) {
        this.divider(false);
        this.divider(true);
      }
      const vault = ctx.app.vault;
      const relevant = (f: { path: string }) =>
        f.path === this.path || (!this.path && this.resolve()?.path === f.path);
      const refresh = (f: { path: string }) => {
        if (relevant(f)) this.ready = this.open();
      };
      this.registerEvent(vault.on('create', refresh));
      this.registerEvent(vault.on('modify', refresh));
      this.registerEvent(vault.on('delete', refresh));
      this.registerEvent(
        vault.on('rename', (f, old) => {
          if (old === this.path || relevant(f)) this.ready = this.open();
        }),
      );
    }
    this.appearance();
    this.ready = this.open();
  }
  private resolve(): TFile | null {
    const target = this.ctx.app.metadataCache.getFirstLinkpathDest(this.model.target, this.file);
    return target?.extension.toLowerCase() === 'pdf' ? target : null;
  }
  private clear() {
    this.near.disconnect();
    for (const row of this.rows.values()) {
      this.scale.unobserve(row.paper);
      row.sheet?.suspend();
      row.column.destroy();
    }
    this.rows.clear();
    for (const gap of this.gaps.values()) gap.destroy();
    this.gaps.clear();
    for (const col of this.others.values()) col.destroy();
    this.others.clear();
    this.stack.replaceChildren();
    this.unpin?.();
    this.unpin = undefined;
  }
  private async open() {
    const turn = ++this.cycle;
    this.clear();
    const file = this.resolve();
    this.path = file?.path;
    let book: Book | undefined,
      ratio = 1.5;
    if (file) {
      const token = file.path + '@' + file.stat.mtime + ':' + file.stat.size;
      const request = this.ctx.library.acquire(token, () => this.ctx.app.vault.readBinary(file));
      this.unpin = request.release;
      try {
        const loaded = await request.promise;
        if (turn !== this.cycle) return;
        const first = (await loaded.pdf.getPage(1)).getViewport({ scale: 1 });
        ratio = first.width / first.height;
        book = loaded;
      } catch {
        /* Keep editable Markdown accessible on PDF failure. */
      }
    }
    if (turn !== this.cycle) return;
    if (!book) {
      const message = box(this.stack, 'mg-problem');
      message.textContent = file
        ? 'Could not open this PDF. Check the file or its password.'
        : 'PDF unavailable. Check the link in Source mode.';
      message.tabIndex = 0;
    }
    const count = book?.pdf.numPages ?? 0;
    const pages = Array.from({ length: count }, (_, i) => i + 1);
    // Retain writing even when the linked PDF is missing or has fewer pages.
    const extra = new Set(
      [...this.model.leaves, ...this.model.gaps, ...this.model.otherLeaves, ...this.model.otherGaps]
        .filter((l) => l.number > count)
        .map((l) => l.number),
    );
    pages.push(...[...extra].sort((a, b) => a - b));
    const pending: Promise<unknown>[] = [];
    const textByPage = new Map(this.model.leaves.map((l) => [l.number, l.entries]));
    const between = new Map(this.model.gaps.map((l) => [l.number, l.entries]));
    const addGap = (n: number) => {
      const strip = box(this.stack, 'mg-between');
      strip.dataset.after = String(n);
      const area = box(strip, 'mg-flow');
      const column = new Column(this.ctx.app, this.file, n, area, strip, this.writer, true);
      this.gaps.set(n, column);
      const entries = between.get(n);
      if (entries?.length) pending.push(column.sync(entries));
      if (this.writer)
        strip.onclick = (e) => {
          if (e.target === strip) area.click();
        };
    };
    addGap(0);
    for (const n of pages) {
      if (turn !== this.cycle) return;
      const pair = box(this.stack, 'mg-pair');
      pair.dataset.number = String(n);
      const paper = box(pair, 'mg-slide');
      paper.dataset.leaf = String(n);
      const area = box(pair, 'mg-column');
      const column = new Column(this.ctx.app, this.file, n, area, paper, this.writer);
      const row: Row = { paper, column };
      this.rows.set(n, row);
      if (book && n <= count) {
        row.sheet = new Sheet(book, n, paper, ratio, this.mode === 'print');
        if (this.mode === 'print') await row.sheet.paint();
        else {
          this.near.observe(paper);
          this.scale.observe(paper);
        }
      } else {
        paper.classList.add('mg-problem');
        paper.textContent = 'Page ' + n + ' unavailable';
        paper.tabIndex = 0;
      }
      if (turn !== this.cycle) return;
      const entries = textByPage.get(n);
      if (entries?.length) pending.push(column.sync(entries));
      addGap(n);
    }
    await Promise.all([...pending, ...this.syncOther()]);
    if (turn === this.cycle) this.measure();
  }
  // Keep the original column and PDF mounted during layout changes.
  private syncOther(old?: Insert) {
    const model = this.model;
    const pending: Promise<unknown>[] = [];
    const writer = this.writer;
    const alternate: Writer | undefined = writer
      ? {
          view: writer.view,
          commit: (op, firstEdit) =>
            op.type === 'batch'
              ? writer.commit(
                  {
                    type: 'batch',
                    writes: op.writes.map((write) => ({ ...write, other: true })),
                  },
                  firstEdit,
                )
              : (op.type === 'edit' || op.type === 'gap') &&
                writer.commit({ ...op, other: true }, firstEdit),
        }
      : undefined;
    for (const flow of [true, false]) {
      const sections = flow ? model.otherGaps : model.otherLeaves;
      const prior = flow ? old?.otherGaps : old?.otherLeaves;
      if (!model.centered && !old?.centered && !sections.length && !prior?.length) continue;
      const before = new Map(prior?.map((l) => [l.number, l]));
      const after = new Map(sections.map((l) => [l.number, l]));
      const ids =
        model.centered !== old?.centered
          ? (flow ? this.gaps : this.rows).keys()
          : new Set([...before.keys(), ...after.keys()]);
      for (const n of ids) {
        const row = this.rows.get(n);
        const primary = flow ? this.gaps.get(n) : row?.column;
        if (!primary) continue;
        const strip = primary.area.parentElement!;
        const a = before.get(n),
          b = after.get(n);
        let col = this.others.get(primary);
        if (!col) {
          if (!model.centered && !b) continue;
          const area = box(strip, flow ? 'mg-flow' : 'mg-column');
          area.dataset.other = '';
          col = new Column(
            this.ctx.app,
            this.file,
            n,
            area,
            flow ? strip : row!.paper,
            alternate,
            flow,
          );
          this.others.set(primary, col);
        }
        if (!a && !b) continue;
        if (
          old &&
          a &&
          b &&
          old.original.slice(a.start - old.start, a.limit - old.start) ===
            model.original.slice(b.start - model.start, b.limit - model.start)
        )
          continue;
        pending.push(col.sync(b?.entries ?? []));
      }
    }
    return pending;
  }
  accept(model: Insert) {
    const old = this.model;
    this.model = model;
    if (old.percent !== model.percent || old.side !== model.side || old.centered !== model.centered)
      this.columns(model);
    if (
      old.target !== model.target ||
      [...model.gaps, ...model.otherGaps].some((g) => !this.gaps.has(g.number)) ||
      ([...model.leaves, ...model.otherLeaves].some((l) => !this.rows.has(l.number)) &&
        !!this.rows.size)
    ) {
      this.ready = this.open();
      return;
    }
    void Promise.all(this.syncOther(old)).catch((error: unknown) => {
      console.error('Alongside could not refresh the second margin', error);
      new Notice('Could not refresh the second margin. Reopen the note to reload it.');
    });
    const prior = new Map(old.gaps.map((g) => [g.number, g.entries[0]?.body]));
    for (const g of model.gaps) {
      if (prior.get(g.number) !== g.entries[0]?.body) void this.gaps.get(g.number)?.sync(g.entries);
      prior.delete(g.number);
    }
    for (const n of prior.keys()) void this.gaps.get(n)?.sync([]);
    const before = new Map(old.leaves.map((l) => [l.number, l]));
    const after = new Map(model.leaves.map((l) => [l.number, l]));
    const changed = new Set([...before.keys(), ...after.keys()]);
    for (const n of changed) {
      const a = before.get(n),
        b = after.get(n);
      if (
        a &&
        b &&
        old.original.slice(a.start - old.start, a.limit - old.start) ===
          model.original.slice(b.start - model.start, b.limit - model.start)
      )
        continue;
      void this.rows.get(n)?.column.sync(b?.entries ?? []);
    }
  }
  appearance() {
    const p = this.ctx.preferences,
      s = this.panel.style;
    s.setProperty('--mg-leading', String(p.lineHeight));
    s.setProperty('--mg-text', p.font + '%');
    s.setProperty('--mg-gutter', p.gap + 'px');
    s.setProperty('--mg-paragraph', p.paragraph + 'px');
    s.setProperty('--mg-space', p.spacing + 'px');
    this.columns(this.moving ?? this.model);
    this.measure();
  }
  private measure() {
    if (this.mode === 'print' || !this.host.isConnected || this.expanded) return;
    const pane = this.frame.getBoundingClientRect(),
      slot = this.host.getBoundingClientRect();
    const wide = this.ctx.preferences.wide && this.frame.clientWidth > 0;
    const x = pane.left + this.frame.clientLeft - slot.left;
    const size = this.frame.clientWidth;
    this.panel.style.marginLeft = wide ? x + 12 + 'px' : '0px';
    this.panel.style.marginRight = wide ? slot.width - x - size + 12 + 'px' : '0px';
  }
  private columns(value: Split) {
    const left = flipped(value);
    this.panel.dataset.paper = value.side;
    this.panel.style.setProperty('--mg-left', left + 'fr');
    this.panel.style.setProperty('--mg-right', 100 - left + 'fr');
    this.panel.toggleAttribute('data-centered', !!value.centered);
    this.panel.style.setProperty('--mg-wing', value.percent / 2 + 'fr');
    this.panel.style.setProperty('--mg-middle', 100 - value.percent + 'fr');
    const gap = this.ctx.preferences.gap;
    this.grips.forEach((bar, i) => {
      bar.hidden = !!i && !value.centered;
      const edge = value.centered ? value.percent / 2 : left;
      const offset = gap * (0.5 - (edge * (value.centered ? 2 : 1)) / 100);
      bar.style.left = 'calc(' + (i ? 100 - edge : edge) + '% + ' + (i ? -offset : offset) + 'px)';
      bar.setAttribute('aria-valuenow', String(value.percent));
      bar.setAttribute(
        'aria-valuetext',
        value.percent + '% notes, PDF ' + (value.centered ? 'centered' : 'on the ' + value.side),
      );
    });
  }
  private divider(mirror: boolean) {
    const bar = box(this.panel, 'mg-rule');
    this.grips.push(bar);
    bar.tabIndex = 0;
    bar.setAttribute('role', 'separator');
    bar.setAttribute(
      'aria-label',
      'Resize columns. Enter swaps sides. Shift+Enter toggles center. Home resets.',
    );
    bar.setAttribute('aria-orientation', 'vertical');
    bar.setAttribute('aria-valuemin', '20');
    bar.setAttribute('aria-valuemax', '80');
    const save = (split: Split) => {
      if (!this.writer?.commit({ type: 'resize', split })) this.columns(this.model);
    };
    const flip = () =>
      save({
        centered: this.model.centered,
        side: this.model.side === 'right' ? 'left' : 'right',
        percent: this.model.percent,
      });
    const relative = (left: number): Split => {
      const l = Math.max(20, Math.min(80, Math.round(left)));
      if (this.model.centered) return { side: this.model.side, centered: true, percent: l };
      return { side: this.model.side, percent: this.model.side === 'left' ? 100 - l : l };
    };
    bar.onpointerdown = (e) => {
      if (e.button || this.pointer !== undefined) return;
      e.preventDefault();
      this.pointer = e.pointerId;
      bar.setPointerCapture(e.pointerId);
      bar.classList.add('mg-active');
    };
    bar.onpointermove = (e) => {
      if (this.pointer !== e.pointerId) return;
      const box = this.stack.getBoundingClientRect(),
        gap = this.ctx.preferences.gap;
      this.moving = this.model.centered
        ? relative(
            (((mirror ? box.right - e.clientX : e.clientX - box.left) - gap / 2) * 200) /
              Math.max(1, box.width - 2 * gap),
          )
        : relative(((e.clientX - box.left - gap / 2) * 100) / Math.max(1, box.width - gap));
      this.columns(this.moving);
    };
    bar.onlostpointercapture = () => {
      const next = this.moving;
      this.pointer = undefined;
      this.moving = undefined;
      bar.classList.remove('mg-active');
      if (next) save(next);
    };
    bar.oncontextmenu = (e) => {
      e.preventDefault();
      e.stopPropagation();
      flip();
    };
    bar.ondblclick = () => save(relative(50));
    bar.onkeydown = (e) => {
      const step = (mirror ? -1 : 1) * (e.shiftKey ? 5 : 1);
      const position = this.model.centered ? this.model.percent : flipped(this.model);
      switch (e.key) {
        case 'Enter':
          if (e.shiftKey) this.run('center');
          else flip();
          break;
        case 'Home':
          save(relative(50));
          break;
        case 'ArrowLeft':
          save(relative(position - step));
          break;
        case 'ArrowRight':
          save(relative(position + step));
          break;
        default:
          return;
      }
      e.preventDefault();
      e.stopPropagation();
    };
  }
  private get expanded() {
    return this.panel.hasAttribute('popover');
  }
  private exit(focus = true) {
    if (!this.expanded) return;
    this.panel.hidePopover();
    this.panel.removeAttribute('popover');
    this.host.style.removeProperty('min-height');
    this.measure();
    if (focus) {
      this.frame.scrollTop = this.scrollTop;
      const page = this.rows.get(this.current)?.sheet?.viewport;
      page?.focus({ preventScroll: true });
      page?.scrollIntoView({ block: 'nearest' });
    }
  }
  run(tool: Tool) {
    if (this.dead || !this.panel.isConnected) return;
    const sheet = this.rows.get(this.current)?.sheet;
    if (tool === 'center') {
      const { side, percent, centered } = this.model;
      this.writer?.commit({ type: 'resize', split: { side, percent, centered: !centered } });
    } else if (tool === 'detach') {
      if (!this.writer) return;
      this.exit(false);
      if (this.writer.commit({ type: 'detach' })) {
        this.writer.view.focus();
        new Notice('Removed the PDF from this note. Undo to restore the layout.');
      }
    } else if (tool === 'expand') {
      if (this.expanded) {
        this.exit();
        return;
      }
      this.scrollTop = this.frame.scrollTop;
      this.host.style.minHeight = this.host.offsetHeight + 'px';
      this.panel.setAttribute('popover', 'manual');
      this.panel.showPopover();
      const paper = sheet?.viewport;
      if (paper) {
        paper.focus({ preventScroll: true });
        this.panel.scrollTop +=
          paper.getBoundingClientRect().top - this.panel.getBoundingClientRect().top - 20;
      }
    } else sheet?.zoom(tool);
  }
  private listen() {
    const select = (e: Event) => {
      const pair = (e.target as HTMLElement).closest<HTMLElement>('.mg-pair');
      if (pair) this.current = Number(pair.dataset.number);
      this.ctx.select(this);
    };
    this.panel.addEventListener('pointerdown', select, true);
    this.panel.addEventListener('focusin', select);
    this.panel.addEventListener(
      'keydown',
      (e) => {
        if (e.ctrlKey || e.altKey || e.metaKey || e.isComposing) return;
        const target = e.target as HTMLElement;
        if (!target.matches('.mg-paper,.mg-rule,.mg-problem')) return;
        const remove = e.shiftKey && ['Delete', 'Backspace'].includes(e.key);
        const action = remove && this.writer ? 'detach' : keys[e.key];
        if (!action) return;
        e.preventDefault();
        e.stopPropagation();
        if (!e.repeat || !['detach', 'expand', 'center'].includes(action)) this.run(action);
      },
      true,
    );
    this.registerDomEvent(
      this.panel.ownerDocument,
      'keydown',
      (e) => {
        if (
          this.expanded &&
          e.key === 'Escape' &&
          !(e.target as HTMLElement)?.closest?.('.mg-compose')
        ) {
          e.preventDefault();
          e.stopPropagation();
          this.exit();
        }
      },
      true,
    );
  }
  onunload() {
    this.dead = true;
    this.cycle++;
    this.exit(false);
    this.scale.disconnect();
    this.clear();
    this.panel.remove();
  }
}
