// PDF.js is provided by Obsidian at runtime. npm's types are development-only.
import type { PDFDocumentProxy, PDFPageProxy, RenderTask } from 'pdfjs-dist';
type API = typeof import('pdfjs-dist');
export type Book = { api: API; pdf: PDFDocumentProxy };
export type Magnify = 'closer' | 'farther' | 'fit';

export function magnification(current: number, operation: Magnify) {
  if (operation === 'fit') return 1;
  const steps = [100, 125, 150, 175, 200, 250, 300];
  const p = Math.round(current * 100);
  const target =
    operation === 'closer'
      ? (steps.find((v) => v > p) ?? 300)
      : (steps.filter((v) => v < p).pop() ?? 100);
  return target / 100;
}

export function transformZoom(before: number, after: number, scroll: number, offset: number) {
  return ((offset + scroll) * after) / before - offset;
}

interface Request {
  promise: Promise<Book>;
  release: () => void;
}
type Slot = { read: Promise<Book>; readers: number; dispose: () => void };
export class Library {
  private books = new Map<string, Slot>();
  private readonly load: () => Promise<API>;
  constructor(load: () => Promise<API>) {
    this.load = load;
  }
  acquire(id: string, read: () => Promise<ArrayBuffer>): Request {
    let slot = this.books.get(id);
    if (!slot) {
      let job: ReturnType<API['getDocument']> | undefined;
      let closed = false;
      const opening = Promise.all([this.load(), read()]).then(async ([api, data]) => {
        if (closed) throw Error('Closed before load');
        const config = { data: new Uint8Array(data), isEvalSupported: false };
        job = api.getDocument(config);
        return { api, pdf: await job.promise };
      });
      slot = {
        read: opening,
        readers: 0,
        dispose: () => {
          closed = true;
          void job?.destroy().catch(() => {});
        },
      };
      this.books.set(id, slot);
    }
    slot.readers++;
    let returned = false;
    return {
      promise: slot.read,
      release: () => {
        if (returned) return;
        returned = true;
        if (--slot.readers === 0) {
          this.books.delete(id);
          slot.dispose();
        }
      },
    };
  }
}

function cssSize(el: HTMLElement, w: number, h: number) {
  el.style.width = w + 'px';
  el.style.height = h + 'px';
}

// The outer rectangle always occupies exactly one page at fit width. Zoom
// moves the inner plane only. All PDF coordinates remain local to the slide.
export class Sheet {
  readonly viewport: HTMLDivElement;
  private readonly plane: HTMLDivElement;
  private task?: RenderTask;
  private selection?: { cancel(): void };
  private epoch = 0;
  private pending?: number;
  private ratio: number;
  private resolution = 1;
  private visible = false;
  private lastWidth = -1;
  private window: Window;
  private page?: PDFPageProxy;
  readonly book: Book;
  readonly number: number;
  private printing: boolean;
  constructor(book: Book, number: number, slot: HTMLElement, ratio: number, printing = false) {
    this.book = book;
    this.number = number;
    this.printing = printing;
    this.window = slot.ownerDocument.defaultView!;
    const box = (this.viewport = slot.ownerDocument.createDocumentFragment().createDiv());
    box.className = 'mg-paper';
    this.plane = slot.ownerDocument.createDocumentFragment().createDiv();
    // PDF Toggle Dark Mode observes PDF.js viewers and styles their painted layer.
    this.plane.className = printing ? 'mg-plane' : 'mg-plane pdfViewer';
    box.append(this.plane);
    slot.append(box);
    this.ratio = ratio;
    box.style.aspectRatio = String(ratio);
    if (printing) return;
    box.tabIndex = 0;
    this.label();
    box.addEventListener(
      'wheel',
      (event) => {
        if (event.ctrlKey) {
          event.preventDefault();
          event.stopPropagation();
          const bounds = box.getBoundingClientRect();
          this.zoomTo(
            this.resolution * Math.pow(2, -event.deltaY / 72),
            event.clientX - bounds.x,
            event.clientY - bounds.y,
          );
        }
      },
      { passive: false },
    );
    box.addEventListener('dblclick', () => this.zoom('fit'));
    let armed = false,
      drag: { x: number; y: number; pointer: number } | null = null;
    box.onkeydown = (e) => {
      if (e.code === 'Space' && this.resolution > 1) {
        e.preventDefault();
        armed = true;
        box.classList.add('mg-pan');
      }
    };
    const reset = () => {
      armed = false;
      drag = null;
      box.classList.remove('mg-pan');
    };
    box.onkeyup = (e) => {
      if (e.code === 'Space') reset();
    };
    box.onblur = reset;
    box.onpointerdown = (e) => {
      box.focus({ preventScroll: true });
      if (this.resolution === 1 || !(e.button === 1 || (e.button === 0 && armed))) return;
      e.preventDefault();
      drag = { x: box.scrollLeft + e.clientX, y: box.scrollTop + e.clientY, pointer: e.pointerId };
      box.setPointerCapture(e.pointerId);
      box.classList.add('mg-pan');
    };
    box.onpointermove = (e) => {
      if (drag?.pointer === e.pointerId) box.scrollTo(drag.x - e.clientX, drag.y - e.clientY);
    };
    box.onlostpointercapture = reset;
  }
  private label() {
    this.viewport.setAttribute(
      'aria-label',
      'Page ' + this.number + ' at ' + Math.round(this.resolution * 100) + ' percent',
    );
  }
  zoom(op: Magnify) {
    this.zoomTo(
      magnification(this.resolution, op),
      this.viewport.clientWidth / 2,
      this.viewport.clientHeight / 2,
    );
  }
  private zoomTo(value: number, x: number, y: number) {
    const before = this.resolution,
      after = Math.min(3, Math.max(1, value));
    if (after === before) return;
    const box = this.viewport;
    const left = transformZoom(before, after, box.scrollLeft, x);
    const top = transformZoom(before, after, box.scrollTop, y);
    this.resolution = after;
    this.label();
    this.size();
    box.scrollTo(left, top);
    this.queue();
  }
  private size() {
    const w = this.viewport.clientWidth * this.resolution;
    cssSize(this.plane, w, w / this.ratio);
    const layer = this.plane.firstElementChild as HTMLElement | null;
    if (layer && layer.offsetWidth) layer.style.transform = 'scale(' + w / layer.offsetWidth + ')';
  }
  onScreen(show: boolean) {
    if (this.visible === show) return;
    this.visible = show;
    if (show) void this.paint();
    else this.suspend();
  }
  reflow() {
    if (!this.visible || this.lastWidth === this.viewport.clientWidth) return;
    this.size();
    this.queue();
  }
  private stop() {
    this.epoch++;
    this.window.clearTimeout(this.pending);
    this.task?.cancel();
    this.selection?.cancel();
    this.task = undefined;
    this.selection = undefined;
  }
  suspend() {
    this.visible = false;
    this.stop();
    this.plane.replaceChildren();
    this.page = undefined;
  }
  private queue() {
    if (!this.visible) return;
    this.stop();
    this.pending = this.window.setTimeout(() => void this.paint(), 110);
  }
  async paint() {
    this.stop();
    const ticket = this.epoch;
    const valid = () => ticket === this.epoch;
    const { api, pdf } = this.book;
    const doc = this.viewport.ownerDocument;
    try {
      const page = this.page ?? (await pdf.getPage(this.number));
      if (!valid()) return;
      this.page = page;
      const bounds = page.getViewport({ scale: 1 });
      this.ratio = bounds.width / bounds.height;
      this.viewport.style.aspectRatio = String(this.ratio);
      this.lastWidth = this.viewport.clientWidth;
      if (!this.lastWidth && !this.printing) return;
      const width = this.printing ? 1500 : this.lastWidth * this.resolution;
      const viewport = page.getViewport({ scale: width / bounds.width });
      const target = doc.createDocumentFragment().createDiv();
      target.className = 'mg-bitmap';
      cssSize(target, viewport.width, viewport.height);
      const quality = Math.min(
        this.printing ? 1 : this.window.devicePixelRatio || 1,
        4608 / Math.max(viewport.width, viewport.height),
        Math.sqrt(9000000 / viewport.width / viewport.height),
      );
      const canvas = doc.createDocumentFragment().createEl('canvas');
      canvas.width = Math.max(1, Math.round(viewport.width * quality));
      canvas.height = Math.max(1, Math.round(viewport.height * quality));
      const ctx = canvas.getContext('2d')!;
      const painting = (this.task = page.render({
        canvas,
        canvasContext: ctx,
        viewport,
        transform: [quality, 0, 0, quality, 0, 0],
        annotationMode: 0,
      }));
      await painting.promise;
      if (!valid()) return;
      this.task = undefined;
      if (this.printing) {
        const image = doc.createDocumentFragment().createEl('img');
        image.alt = 'PDF page ' + this.number;
        image.src = canvas.toDataURL('image/png');
        await image.decode();
        if (valid()) this.viewport.replaceChildren(image);
        return;
      }
      canvas.classList.add('canvasWrapper');
      target.append(canvas);
      this.plane.replaceChildren(target);
      this.size();
      const text = doc.createDocumentFragment().createDiv();
      text.className = 'textLayer mg-ink';
      text.style.setProperty('--scale-factor', String(viewport.scale));
      text.style.setProperty('--user-unit', String(page.userUnit || 1));
      text.style.setProperty('--total-scale-factor', String(viewport.scale * (page.userUnit || 1)));
      target.append(text);
      // Text selection is independent of painting. A scanned page still works.
      try {
        const config = { container: text, viewport, textContentSource: page.streamTextContent() };
        if (api.TextLayer) {
          const selection = new api.TextLayer(config);
          this.selection = selection;
          await selection.render();
        } else {
          type Legacy = {
            renderTextLayer(params: unknown): { cancel(): void; promise: Promise<void> };
          };
          const selection = (api as unknown as Legacy).renderTextLayer(config);
          this.selection = selection;
          await selection.promise;
        }
      } catch {
        text.remove();
      }
    } catch {
      if (valid()) this.plane.textContent = 'Unable to display this page.';
    }
  }
}
