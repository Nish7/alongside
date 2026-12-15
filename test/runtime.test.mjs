// Run the distributable in an in-memory host. Only Obsidian's UI and layout
// measurements are stubbed: CodeMirror, history and PDF.js are real libraries.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { scan, at, origin, createInsert } from '../src/document.ts';
const require = createRequire(import.meta.url);
const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
const { createCanvas } = require('@napi-rs/canvas');
const { window: w } = new JSDOM('<!doctype html><body></body>', { pretendToBeVisual: true });
const canvasMap = new WeakMap();
w.HTMLCanvasElement.prototype.getContext = function () {
  const backing = createCanvas(this.width, this.height);
  canvasMap.set(this, backing);
  return backing.getContext('2d');
};
w.HTMLCanvasElement.prototype.toDataURL = function () {
  return canvasMap.get(this).toDataURL();
};
w.HTMLImageElement.prototype.decode = () => Promise.resolve();
Object.assign(globalThis, {
  window: w,
  document: w.document,
  MutationObserver: w.MutationObserver,
  HTMLElement: w.HTMLElement,
  Node: w.Node,
  Window: w.Window,
  Element: w.Element,
  getComputedStyle: w.getComputedStyle.bind(w),
});
class Observer {
  constructor(fn) {
    this.fn = fn;
    this.nodes = new Set();
  }
  observe(node) {
    this.nodes.add(node);
  }
  unobserve(node) {
    this.nodes.delete(node);
  }
  disconnect() {
    this.nodes.clear();
  }
}
class Visible extends Observer {
  observe(node) {
    super.observe(node);
    queueMicrotask(() => {
      if (this.nodes.has(node)) this.fn([{ target: node, isIntersecting: true }]);
    });
  }
}
w.IntersectionObserver = globalThis.IntersectionObserver = Visible;
w.ResizeObserver = globalThis.ResizeObserver = Observer;
w.HTMLElement.prototype.showPopover = function () {
  this.dataset.open = 'true';
};
w.HTMLElement.prototype.hidePopover = function () {
  delete this.dataset.open;
};
w.HTMLElement.prototype.scrollIntoView = function () {};
w.HTMLElement.prototype.scrollTo = function (x, y) {
  this.scrollLeft = x;
  this.scrollTop = y;
};
w.Range.prototype.getClientRects = () => [];
w.Range.prototype.getBoundingClientRect = () => new w.DOMRect(0, 0, 0, 0);
Object.defineProperties(w.HTMLElement.prototype, {
  clientWidth: {
    get() {
      return 600;
    },
  },
  clientHeight: {
    get() {
      return 400;
    },
  },
});
const { EditorView } = require('@codemirror/view');
const { StateField } = require('@codemirror/state');
const { history, undo, redo } = require('@codemirror/commands');
function makePdf() {
  const ops = '0 0 1 rg 0 0 300 200 re f\n';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>',
    ...Array(2).fill(
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Resources << >> /Contents 5 0 R >>',
    ),
    '<< /Length ' + ops.length + ' >>\nstream\n' + ops + 'endstream',
  ];
  let s = '%PDF-1.4\n',
    xref = 'xref\n0 6\n0000000000 65535 f \n';
  for (const [i, obj] of objects.entries()) {
    xref += String(s.length).padStart(10, '0') + ' 00000 n \n';
    s += i + 1 + ' 0 obj\n' + obj + '\nendobj\n';
  }
  return new TextEncoder().encode(
    s + xref + 'trailer\n<< /Root 1 0 R /Size 6 >>\nstartxref\n' + s.length + '\n%%EOF',
  ).buffer;
}

class Component {
  disposals = [];
  load() {}
  register(fn) {
    this.disposals.push(fn);
  }
  registerDomEvent(el, type, fn, capture) {
    el.addEventListener(type, fn, capture);
    this.register(() => el.removeEventListener(type, fn, capture));
  }
  registerEvent() {}
  unload() {
    this.onunload?.();
    for (const d of this.disposals.splice(0)) d();
  }
}
class Plugin extends Component {
  commands = {};
  async loadData() {
    return null;
  }
  addSettingTab() {}
  addCommand(obj) {
    this.commands[obj.id] = obj;
  }
  registerEditorExtension(field) {
    this.field = field;
  }
  registerMarkdownPostProcessor(callback) {
    this.postprocess = callback;
  }
}
class TFile {
  constructor(path) {
    this.path = path;
    this.stat = { mtime: 1, size: 300 };
    this.extension = path.split('.').pop();
  }
}
const note = new TFile('Test.md'),
  attachment = new TFile('Sample.pdf');
const fixed = (value) => StateField.define({ create: () => value, update: (old) => old });
const notices = [];
const api = {
  Component,
  Plugin,
  TFile,
  loadPdfJs: async () => pdfjs,
  editorInfoField: fixed({ file: note }),
  editorLivePreviewField: fixed(true),
  MarkdownRenderer: {
    async render(_, value, dom) {
      dom.textContent = value;
    },
  },
  MarkdownRenderChild: Component,
  FuzzySuggestModal: class {},
  PluginSettingTab: class {},
  Notice: class {
    constructor(v) {
      notices.push(v);
    }
  },
};
const js = readFileSync('release/margin/main.js', 'utf8');
const output = { exports: {} };
Function(
  'module',
  'exports',
  'require',
  js,
)(output, output.exports, (id) => (id === 'obsidian' ? api : require(id)));
const Alongside = output.exports.default;
const sample = createInsert('Sample.pdf', { side: 'right', percent: 45 }, 'test-doc');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const waitFor = async (fn) => {
  for (let i = 0; i < 100; i++) {
    if (fn()) return;
    await sleep(12);
  }
  assert.fail('Timed out waiting for ' + String(fn));
};
const key = (el, key, mods = {}) =>
  el.dispatchEvent(new w.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...mods }));
async function setup(doc, exists = true) {
  const root = w.document.createElement('div');
  w.document.body.append(root);
  const plugin = new Alongside();
  plugin.app = {
    vault: {
      readBinary: async () => makePdf(),
      getAbstractFileByPath: () => note,
      cachedRead: async () => doc,
      on() {},
    },
    workspace: { activeLeaf: { view: { containerEl: root } } },
    metadataCache: { getFirstLinkpathDest: () => (exists ? attachment : null) },
  };
  await plugin.onload();
  const view = new EditorView({
    parent: root,
    doc,
    extensions: [history(), api.editorInfoField, api.editorLivePreviewField, plugin.field],
  });
  await waitFor(() => root.querySelector('.mg-pair'));
  return {
    root,
    plugin,
    view,
    close() {
      view.destroy();
      plugin.unload();
      root.remove();
    },
  };
}
after(() => w.close());

test('compiled plugin renders both PDF canvases, zooms, enters full-window mode and swaps columns', async (t) => {
  const { root, close, view, plugin } = await setup(sample);
  t.after(close);
  await waitFor(() => root.querySelectorAll('.mg-bitmap canvas').length === 2);
  const canvas = root.querySelector('canvas');
  assert.deepEqual(
    [...canvasMap.get(canvas).getContext('2d').getImageData(100, 80, 1, 1).data],
    [0, 0, 255, 255],
  );
  const page = root.querySelector('.mg-paper');
  page.focus();
  key(page, '+');
  assert.match(page.getAttribute('aria-label'), /125/);
  assert.equal(plugin.commands.farther.checkCallback(false), true);
  assert.match(page.getAttribute('aria-label'), /100/);
  key(page, 'f');
  assert.equal(root.querySelector('.mg-desk').dataset.open, 'true');
  key(page, 'Escape');
  assert.equal(root.querySelector('.mg-desk').hasAttribute('popover'), false);
  key(root.querySelector('.mg-rule'), 'Enter');
  assert.equal(scan(view.state.doc.toString())[0].side, 'left');
  key(root.querySelector('.mg-rule'), 'Home');
  assert.equal(scan(view.state.doc.toString())[0].percent, 50);
});
test('a lower annotation saves to the parent, survives blur, undo, redo and detaching', async (t) => {
  const { view, root, close } = await setup('Intro\n\n' + sample + '\n\nEnd');
  t.after(close);
  const col = root.querySelector('.mg-column');
  col.dispatchEvent(new w.MouseEvent('click', { bubbles: true, clientX: 452, clientY: 210 }));
  const cm = EditorView.findFromDOM(col.querySelector('.mg-compose'));
  assert.notEqual(cm, view);
  cm.dispatch({ changes: { from: 0, insert: 'First' } });
  cm.dispatch({ changes: { from: 5, insert: ' note' } });
  const content = () => view.state.doc.toString();
  const saved = content();
  assert.equal(at(scan(saved)[0], 1, { across: 0, down: 5000 }), 'First note');
  assert.equal(col.querySelector('.mg-writing').style.marginBlockStart, '200px');
  const page = root.querySelector('.mg-paper');
  page.focus();
  await sleep(5);
  assert.equal(col.querySelector('.mg-rich').textContent, 'First note');
  assert.ok(undo(view));
  assert.ok(redo(view));
  assert.equal(content(), saved);
  const active = root.querySelector('.mg-paper');
  active.focus();
  key(active, 'Backspace', { shiftKey: true });
  assert.equal(content(), 'Intro\n\nFirst note\n\nEnd');
  assert.ok(undo(view));
  assert.equal(content(), saved);
});
test('missing PDF still exposes existing notes and preserves legacy horizontal positions', async (t) => {
  const legacy = sample.replace(
    '<!-- margin:end -->',
    '<!-- margin:note 2 -->\n<!-- mp-at:2500,5000 -->\nLegacy\n<!-- margin:/note -->\n\n<!-- margin:end -->',
  );
  const { view, root, close } = await setup(legacy, false);
  t.after(close);
  assert.equal(root.querySelector('.mg-rich').textContent, 'Legacy');
  assert.equal(root.querySelector('.mg-writing').style.marginInlineStart, '150px');
  assert.equal(view.state.doc.toString(), legacy);
});
test('reading sections mount at the wikilink exactly once and export renders both images', async (t) => {
  const { root, close, plugin } = await setup(sample);
  t.after(close);
  const owner = new Component();
  t.after(() => owner.unload());
  const context = {
    sourcePath: note.path,
    addChild: (c) => owner.register(() => c.unload()),
    getSectionInfo: () => ({ text: sample, lineStart: 2, lineEnd: 2 }),
  };
  const area = root.appendChild(document.createElement('div'));
  area.className = 'markdown-preview-view';
  const el = area.appendChild(document.createElement('div'));
  await plugin.postprocess(el, context);
  assert.equal(el.querySelectorAll('.mg-pair').length, 2);
  const print = root.appendChild(document.createElement('div'));
  print.className = 'print';
  const target = print.appendChild(document.createElement('div'));
  target.className = 'markdown-preview-view';
  await plugin.postprocess(target, context);
  assert.equal(target.querySelectorAll('img').length, 2);
});

test('existing cells load, typing stays flush left even when clicked far right, and revisiting retains the lower note', async (t) => {
  const old = sample.replace(
    '<!-- margin:end -->',
    '<!-- margin:note 1 -->\nOld writing\n<!-- margin:/note -->\n\n<!-- margin:end -->',
  );
  const { view, root, close } = await setup(old);
  t.after(close);
  const cell = root.querySelector('.mg-column');
  assert.equal(cell.querySelector('.mg-rich').textContent, 'Old writing');
  cell.dispatchEvent(new w.MouseEvent('click', { clientX: 560, clientY: 310, bubbles: true }));
  const cm = EditorView.findFromDOM(cell.querySelector('.mg-compose'));
  assert.equal(view.state.doc.toString(), old);
  cm.dispatch({ changes: { from: 0, insert: 'Lower' } });
  root.querySelector('.mg-paper').focus();
  await sleep(5);
  const saved = view.state.doc.toString();
  const attached = scan(saved)[0];
  assert.equal(at(attached, 1, origin), 'Old writing');
  assert.equal(at(attached, 1, { down: 7500, across: 0 }), 'Lower');
  const reopened = await setup(saved);
  t.after(reopened.close);
  const pair = reopened.root.querySelectorAll('.mg-writing');
  assert.equal(pair[1].style.marginInlineStart, '0px');
  assert.equal(pair[1].style.marginBlockStart, '300px');
  assert.equal(pair[1].textContent, 'Lower');
});

test('leaving an empty editor does not write or add an undo entry', async (t) => {
  const { view, root, close } = await setup(sample);
  t.after(close);
  const col = root.querySelector('.mg-column');
  col.click();
  root.querySelector('.mg-paper').focus();
  await sleep(10);
  assert.equal(col.querySelector('.mg-writing'), null);
  assert.equal(view.state.doc.toString(), sample);
  assert.equal(undo(view), false);
});
test('active editing supports bullet continuation, emphasis, and parent undo', async (t) => {
  const { view, root, close } = await setup(sample);
  t.after(close);
  root.querySelector('.mg-column').click();
  const child = EditorView.findFromDOM(root.querySelector('.mg-compose'));
  child.dispatch(child.state.replaceSelection('- one'));
  key(child.contentDOM, 'Enter');
  assert.equal(child.state.doc.toString(), '- one\n- ');
  child.dispatch(child.state.replaceSelection('two'));
  child.dispatch({ selection: { anchor: 8, head: 11 } });
  key(
    child.contentDOM,
    'b',
    /Mac|iPhone|iPad/.test(navigator.platform) ? { metaKey: true } : { ctrlKey: true },
  );
  assert.equal(at(scan(view.state.doc.toString())[0], 1, origin), '- one\n- **two**');
  assert.equal(undo(view), true);
  assert.equal(child.state.doc.toString(), at(scan(view.state.doc.toString())[0], 1, origin));
});
test('normal edits above a block rebase all subsequent annotation writes', async (t) => {
  const { root, view, close } = await setup('A\n\n' + sample + '\n\nB');
  t.after(close);
  view.dispatch({ changes: { from: 0, insert: 'Longer section\n' } });
  root.querySelector('.mg-column').click();
  const child = EditorView.findFromDOM(root.querySelector('.mg-compose'));
  child.dispatch(child.state.replaceSelection('verified'));
  assert.ok(view.state.doc.toString().startsWith('Longer section\nA\n\n'));
  assert.equal(at(scan(view.state.doc.toString())[0], 1, origin), 'verified');
  assert.ok(view.state.doc.toString().endsWith('\n\nB'));
});

test('Vim follows the vault preference and edits only the focused annotation', async (t) => {
  const { view, root, close, plugin } = await setup(sample);
  t.after(close);
  let enabled = true;
  plugin.app.vault.getConfig = (name) => name === 'vimMode' && enabled;
  const col = root.querySelector('.mg-column');
  col.click();
  const editor = EditorView.findFromDOM(col.querySelector('.mg-compose'));
  const el = editor.contentDOM;
  const normal = () => editor.scrollDOM.classList.contains('cm-vimMode');
  const body = () => at(scan(view.state.doc.toString())[0], 1, origin);
  assert.ok(normal());
  key(el, 'i');
  assert.ok(!normal());
  editor.dispatch(editor.state.replaceSelection('hello world'));
  key(el, 'Escape');
  assert.ok(normal());
  assert.ok(editor.hasFocus);
  for (const k of '0dw') key(el, k);
  assert.equal(body(), 'world');
  key(el, 'u');
  assert.equal(body(), 'hello world');
  key(el, 'r', { ctrlKey: true });
  assert.equal(body(), 'world');
  for (const k of '0vld') key(el, k);
  assert.equal(body(), 'rld');
  col.focus();
  await sleep(10);
  enabled = false;
  col.querySelector('.mg-rich').click();
  const plain = col.querySelector('.cm-content');
  assert.ok(plain);
  assert.equal(col.querySelector('.cm-vimMode'), null);
  key(plain, 'Escape');
  await sleep(10);
  assert.equal(col.querySelector('.mg-compose'), null);
  assert.equal(body(), 'rld');
});

test('PDF dark mode targets only painted canvases, including after zoom', async (t) => {
  const { root, close } = await setup(sample);
  t.after(close);
  const match = '.pdfViewer.pdf-dark-mode .canvasWrapper';
  await waitFor(() => root.querySelectorAll('.mg-ink').length === 2);
  const viewers = root.querySelectorAll('.pdfViewer');
  assert.equal(viewers.length, 2);
  for (const node of viewers) node.classList.add('pdf-dark-mode');
  assert.equal(root.querySelectorAll(match).length, 2);
  const canvas = root.querySelector(match);
  assert.equal(canvas.tagName, 'CANVAS');
  assert.equal(root.querySelector('.mg-ink').closest(match), null);
  assert.equal(root.querySelector('.mg-column').closest('.pdfViewer'), null);
  key(root.querySelector('.mg-paper'), '+');
  await waitFor(() => root.querySelector(match) !== canvas);
  assert.equal(root.querySelectorAll(match).length, 2);
  for (const node of viewers) node.classList.remove('pdf-dark-mode');
  assert.equal(root.querySelector(match), null);
});

test('empty lines in all three gaps survive blur, reload and Backspace without moving page pins', async (t) => {
  const doc = sample.replace(
    '<!-- margin:end -->',
    '<!-- margin:note 2 -->\n<!-- mp-at:0,4000 -->\nPinned\n<!-- margin:/note -->\n\n<!-- margin:end -->',
  );
  const first = await setup(doc);
  t.after(first.close);
  const gaps = first.root.querySelectorAll('.mg-flow');
  assert.equal(gaps.length, 3);
  for (const gap of gaps) {
    gap.click();
    const el = gap.querySelector('.cm-content');
    key(el, 'Enter');
    key(el, 'Enter');
    key(el, 'Backspace');
    key(el, 'Escape');
    await sleep(5);
    assert.equal(gap.querySelector('.mg-rich').style.minHeight, '2lh');
  }
  const stored = first.view.state.doc.toString();
  const model = scan(stored)[0];
  assert.deepEqual(
    model.gaps.map((g) => g.entries[0].body),
    ['\n', '\n', '\n'],
  );
  assert.equal(at(model, 2, { across: 0, down: 4000 }), 'Pinned');
  const second = await setup(stored);
  t.after(second.close);
  for (const gap of second.root.querySelectorAll('.mg-flow')) {
    assert.equal(gap.querySelector('.mg-rich').style.minHeight, '2lh');
    gap.click();
    const child = EditorView.findFromDOM(gap.querySelector('.mg-compose'));
    child.dispatch({ selection: { anchor: 1 } });
    key(child.contentDOM, 'Backspace');
    key(child.contentDOM, 'Escape');
    await sleep(5);
  }
  assert.equal(second.view.state.doc.toString(), doc);
  assert.ok(undo(second.view));
  assert.ok(scan(second.view.state.doc.toString())[0].gaps.length);
  assert.ok(redo(second.view));
  assert.equal(second.view.state.doc.toString(), doc);
});

test('wide PDF widgets can paint beyond the readable column without restyling the editor', async (t) => {
  const { root, close, view } = await setup(sample);
  t.after(close);
  const widget = root.querySelector('.mg-origin');
  assert.equal(widget.style.getPropertyValue('contain'), 'none');
  assert.equal(widget.style.getPropertyPriority('contain'), 'important');
  assert.equal(view.contentDOM.style.getPropertyValue('contain'), '');
  assert.equal(view.contentDOM.style.getPropertyValue('width'), '');
});

test('arrow navigation uses one editor across gaps and pages without saving empty positions', async (t) => {
  const { view, root, close } = await setup(sample);
  t.after(close);
  root.querySelector('.mg-flow').click();
  const editor = EditorView.findFromDOM(root.querySelector('.mg-compose'));
  const el = editor.contentDOM;
  const move = (direction, label) => {
    key(el, direction);
    assert.equal(w.document.activeElement, el);
    assert.equal(root.querySelectorAll('.mg-compose').length, 1);
    assert.equal(el.getAttribute('aria-label'), label);
  };
  move('ArrowDown', 'Write beside page 1');
  move('ArrowDown', 'Write after page 1');
  move('ArrowDown', 'Write beside page 2');
  move('ArrowUp', 'Write after page 1');
  move('ArrowUp', 'Write beside page 1');
  move('ArrowUp', 'Write before the first page');
  assert.equal(view.state.doc.toString(), sample);
  assert.equal(undo(view), false);
});

test('Vim navigation preserves insert mode, motion keys and undo on return', async (t) => {
  const { view, plugin, root, close } = await setup(sample);
  t.after(close);
  plugin.app.vault.getConfig = () => true;
  root.querySelector('.mg-column').click();
  const editor = EditorView.findFromDOM(root.querySelector('.mg-compose'));
  const el = editor.contentDOM;
  key(el, 'i');
  editor.dispatch(editor.state.replaceSelection('hello'));
  key(el, 'ArrowDown');
  assert.equal(el.getAttribute('aria-label'), 'Write after page 1');
  assert.ok(!editor.scrollDOM.classList.contains('cm-vimMode'));
  key(el, 'j');
  assert.equal(el.getAttribute('aria-label'), 'Write after page 1');
  key(el, 'Escape');
  key(el, 'k');
  assert.equal(editor.state.doc.toString(), 'hello');
  assert.ok(editor.scrollDOM.classList.contains('cm-vimMode'));
  key(el, 'u');
  assert.equal(view.state.doc.toString(), sample);
  key(el, 'j');
  assert.equal(el.getAttribute('aria-label'), 'Write after page 1');
});
