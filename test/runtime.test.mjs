// Run the distributable in an in-memory host. Only Obsidian's UI and layout
// measurements are stubbed: CodeMirror, history and PDF.js are real libraries.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { host } from './host.mjs';
import { createRequire, registerHooks } from 'node:module';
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
  Text: w.Text,
  Window: w.Window,
  Element: w.Element,
  getComputedStyle: w.getComputedStyle.bind(w),
});
w.createEl = (tag) => w.document.createElement(tag);
w.createDiv = () => w.createEl('div');
w.createSpan = () => w.createEl('span');
Object.defineProperty(w.Node.prototype, 'win', {
  get() {
    return (this.ownerDocument ?? this).defaultView;
  },
});
w.Node.prototype.createEl = function (tag) {
  return this.appendChild(this.win.createEl(tag));
};
w.Node.prototype.createDiv = function () {
  return this.createEl('div');
};
w.Node.prototype.createSpan = function () {
  return this.createEl('span');
};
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
w.document.elementFromPoint = () => null;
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
const { StateField, EditorSelection } = require('@codemirror/state');
const { history, undo, redo } = require('@codemirror/commands');
// jsdom has no caret geometry. Model an unwrapped line per row for
// CodeMirror's pixel-based up/down primitive in the keyboard tests.
function unwrapped(cm) {
  cm.moveVertically = (range, forward) => {
    const doc = cm.state.doc;
    const line = doc.lineAt(range.head);
    const next = doc.line(Math.max(1, Math.min(doc.lines, line.number + (forward ? 1 : -1))));
    return EditorSelection.cursor(Math.min(next.to, next.from + range.head - line.from));
  };
}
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
  ItemView: class {},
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
// Load the exact CommonJS bundle with a test-only Obsidian host.
const bundle = new URL('../release/margin/main.js', import.meta.url);
const hooks = registerHooks({
  resolve(id, context, next) {
    if (id === 'obsidian')
      return { url: new URL('./host.mjs', import.meta.url).href, shortCircuit: true };
    return next(id, context);
  },
  load(url, context, next) {
    if (url === bundle.href)
      return { format: 'commonjs', source: readFileSync(bundle), shortCircuit: true };
    return next(url, context);
  },
});
Object.assign(host, api);
const Alongside = (() => {
  try {
    return require('../release/margin/main.js').default;
  } finally {
    hooks.deregister();
  }
})();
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
    workspace: { getActiveViewOfType: () => ({ containerEl: root }) },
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
  cm.dispatch(cm.state.replaceSelection('First'));
  cm.dispatch(cm.state.replaceSelection(' note'));
  const content = () => view.state.doc.toString();
  const saved = content();
  assert.equal(at(scan(saved)[0], 1, { across: 0, down: 5000 }), 'First note');

  const page = root.querySelector('.mg-paper');
  page.focus();
  await sleep(5);
  assert.equal(col.querySelector('.mg-rich').textContent, 'First note');
  assert.equal(col.querySelector('.mg-writing').style.marginBlockStart, '200px');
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
  cm.dispatch(cm.state.replaceSelection('Lower'));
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
  assert.equal(child.state.doc.toString(), '\n- one\n- \n\n\n');
  child.dispatch(child.state.replaceSelection('two'));
  child.dispatch({ selection: { anchor: 9, head: 12 } });
  key(
    child.contentDOM,
    'b',
    /Mac|iPhone|iPad/.test(navigator.platform) ? { metaKey: true } : { ctrlKey: true },
  );
  assert.equal(at(scan(view.state.doc.toString())[0], 1, origin), '- one\n- **two**');
  assert.equal(undo(view), true);
  assert.equal(
    child.state.doc.toString(),
    '\n' + at(scan(view.state.doc.toString())[0], 1, origin) + '\n\n\n',
  );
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

test('Vim follows the vault preference and retains normal editing commands', async (t) => {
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
    child.dispatch({
      selection: {
        anchor: child.state.doc.line([...second.root.querySelectorAll('.mg-flow')].indexOf(gap) * 2 + 2)
          .from,
      },
    });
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

test('clicking the PDF preserves leading, interior and trailing blank lines beside a slide', async (t) => {
  const { view, root, close } = await setup(sample);
  t.after(close);
  const source = '\nFirst\n\nSecond\n\n\nThird\n';
  const col = root.querySelector('.mg-column');
  const render = api.MarkdownRenderer.render;
  t.after(() => {
    api.MarkdownRenderer.render = render;
  });
  api.MarkdownRenderer.render = async (_, value, dom) => {
    for (const text of value.trim().split(/\n{2,}/)) dom.createEl('p').textContent = text;
  };
  col.click();
  const cm = EditorView.findFromDOM(root.querySelector('.mg-compose'));
  cm.dispatch(cm.state.replaceSelection(source));
  root.querySelector('.mg-paper').focus();
  await waitFor(() => col.querySelector('.mg-rich p'));
  const preview = col.querySelector('.mg-rich');
  assert.equal(preview.style.paddingBlockStart, '1lh');
  assert.equal(preview.style.paddingBlockEnd, '1lh');
  assert.ok(preview.children[0].classList.contains('mg-before-gap'));
  assert.equal(preview.children[1].style.marginBlockStart, '1lh');
  assert.equal(preview.children[2].style.marginBlockStart, '2lh');
  assert.equal(at(scan(view.state.doc.toString())[0], 1, origin), source);
  preview.click();
  const reopened = EditorView.findFromDOM(col.querySelector('.mg-compose'));
  assert.ok(reopened.state.doc.toString().includes(source));
});

test('a loose list keeps its typed gaps and one bullet separator on PDF focus', async (t) => {
  const { view, root, close } = await setup(sample);
  t.after(close);
  const source = '- First\n- Second\n\n- Third\n\nAfter the list\n\n';
  const col = root.querySelector('.mg-column');
  const render = api.MarkdownRenderer.render;
  t.after(() => {
    api.MarkdownRenderer.render = render;
  });
  api.MarkdownRenderer.render = async (_, value, dom) => {
    const ul = dom.createEl('ul');
    for (const text of ['First', 'Second', 'Third']) {
      const li = ul.createEl('li');
      li.append('\n');
      li.createEl('p').textContent = text;
      li.append('\n');
    }
    dom.createEl('p').textContent = 'After the list';
  };
  col.click();
  const cm = EditorView.findFromDOM(root.querySelector('.mg-compose'));
  cm.dispatch(cm.state.replaceSelection(source));
  root.querySelector('.mg-paper').focus();
  await waitFor(() => col.querySelector('.mg-inline-bullets'));
  const preview = col.querySelector('.mg-rich');
  const items = preview.querySelectorAll('li');
  assert.equal(items[0].firstChild.tagName, 'P');
  assert.equal(items[1].style.marginBlockStart, '0lh');
  assert.equal(items[2].style.marginBlockStart, '1lh');
  assert.equal(preview.lastElementChild.style.marginBlockStart, '1lh');
  assert.equal(preview.style.paddingBlockEnd, '2lh');
  assert.equal(at(scan(view.state.doc.toString())[0], 1, origin), source);
});

test('editing stays out of the PDF grid flow despite CodeMirror position priority', async (t) => {
  const { root, close } = await setup(sample);
  t.after(close);
  root.querySelector('.mg-flow').click();
  const editor = root.querySelector('.mg-compose.cm-editor');
  assert.ok(editor);
  const sheet = w.document.createElement('style');
  sheet.textContent = readFileSync('release/margin/styles.css', 'utf8');
  w.document.head.append(sheet);
  t.after(() => sheet.remove());
  // jsdom does not model the cascade between competing !important rules reliably.
  const rule = Array.from(sheet.sheet.cssRules).find(
    (entry) =>
      entry.selectorText && editor.matches(entry.selectorText) && entry.style.position === 'absolute',
  );
  assert.ok(rule);
  assert.equal(rule.style.getPropertyPriority('position'), 'important');
});

test('wide PDF widgets can paint beyond the readable column without restyling the editor', async (t) => {
  const { root, close, view } = await setup(sample);
  t.after(close);
  const widget = root.querySelector('.mg-origin');
  const sheet = w.document.createElement('style');
  sheet.textContent = readFileSync('release/margin/styles.css', 'utf8');
  w.document.head.append(sheet);
  t.after(() => sheet.remove());
  assert.equal(w.getComputedStyle(widget).contain, 'none');
  assert.equal(view.contentDOM.style.getPropertyValue('contain'), '');
  assert.equal(view.contentDOM.style.getPropertyValue('width'), '');
});

function writingName(el) {
  const id = el.getAttribute('aria-labelledby');
  const area = el.closest('.mg-desk').querySelector('[role=group][aria-labelledby="' + id + '"]');
  assert.ok(area);
  for (const target of [area, el]) {
    assert.equal(target.hasAttribute('aria-label'), false);
    assert.equal(target.hasAttribute('title'), false);
  }

  assert.equal(area.getAttribute('aria-labelledby'), id);
  const name = el.ownerDocument.getElementById(id);
  assert.ok(name?.hidden);
  return name.textContent;
}

test('writing areas have accessible names without hover tooltips', async (t) => {
  const { root, close } = await setup(sample);
  t.after(close);
  const areas = [...root.querySelectorAll('.mg-column, .mg-flow')];
  const ids = areas.map((area) => area.getAttribute('aria-labelledby'));
  assert.equal(new Set(ids).size, areas.length);
  for (const area of areas) {
    assert.ok(writingName(area).startsWith('Write '));
    assert.ok(area.matches(':empty'));
  }
  areas[1].click();
  const cm = EditorView.findFromDOM(areas[1].querySelector('.mg-compose'));
  assert.equal(writingName(cm.contentDOM), 'Write beside page 1');
  cm.dispatch(cm.state.replaceSelection('test'));
  assert.equal(writingName(cm.contentDOM), 'Write beside page 1');
});

test('arrow navigation uses one editor across gaps and pages without saving empty positions', async (t) => {
  const { view, root, close } = await setup(sample);
  t.after(close);
  root.querySelector('.mg-flow').click();
  const editor = EditorView.findFromDOM(root.querySelector('.mg-compose'));
  const el = editor.contentDOM;
  unwrapped(editor);
  const move = (direction, label) => {
    key(el, direction);
    assert.equal(w.document.activeElement, el);
    assert.equal(root.querySelectorAll('.mg-compose').length, 1);
    assert.equal(writingName(el), label);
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

for (const vimMode of [true, false]) {
  test(
    (vimMode ? 'Vim' : 'Arrow') +
      ' steps through a blank page at the measured line height and saves only at the selected row',
    async (t) => {
      const { root, view, plugin, close } = await setup(sample);
      t.after(close);
      plugin.app.vault.getConfig = () => vimMode;
      const col = root.querySelector('.mg-column');
      col.getBoundingClientRect = () => new w.DOMRect(0, 0, 300, 400);
      col.click();
      const cm = EditorView.findFromDOM(root.querySelector('.mg-compose'));
      unwrapped(cm);
      Object.defineProperty(cm, 'defaultLineHeight', { value: 32 });
      const move = (down) =>
        key(cm.contentDOM, vimMode ? (down ? 'j' : 'k') : down ? 'ArrowDown' : 'ArrowUp');
      for (let i = 0; i < 5; i++) move(true);
      move(false);
      assert.equal(writingName(cm.contentDOM), 'Write beside page 1');
      assert.equal(view.state.doc.toString(), sample);
      assert.equal(cm.state.doc.toString(), '\n\n\n\n');
      if (vimMode) key(cm.contentDOM, 'i');
      cm.dispatch(cm.state.replaceSelection('at the diagram'));
      const saved = view.state.doc.toString();
      assert.equal(at(scan(saved)[0], 1, { across: 0, down: 3200 }), 'at the diagram');
      key(cm.contentDOM, 'ArrowDown');
      assert.equal(view.state.doc.toString(), saved);
      assert.equal(writingName(cm.contentDOM), 'Write beside page 1');
      key(cm.contentDOM, 'ArrowUp');
      assert.equal(cm.state.doc.toString(), '\nat the diagram\n\n\n');
      if (vimMode) {
        key(cm.contentDOM, 'Escape');
        key(cm.contentDOM, 'u');
        assert.equal(view.state.doc.toString(), sample);
      } else {
        assert.ok(undo(view));
        assert.equal(view.state.doc.toString(), sample);
      }
    },
  );
}

test('Vim navigation preserves insert mode, motion keys and undo on return', async (t) => {
  const { view, plugin, root, close } = await setup(sample);
  t.after(close);
  plugin.app.vault.getConfig = () => true;
  root.querySelector('.mg-column').click();
  const editor = EditorView.findFromDOM(root.querySelector('.mg-compose'));
  const el = editor.contentDOM;
  unwrapped(editor);
  key(el, 'i');
  editor.dispatch(editor.state.replaceSelection('hello'));
  key(el, 'ArrowDown');
  assert.equal(writingName(el), 'Write after page 1');
  assert.ok(!editor.scrollDOM.classList.contains('cm-vimMode'));
  key(el, 'j');
  assert.equal(writingName(el), 'Write after page 1');
  key(el, 'Escape');
  key(el, 'k');
  assert.equal(editor.state.doc.toString(), '\nhello\n\n\n');
  assert.ok(editor.scrollDOM.classList.contains('cm-vimMode'));
  key(el, 'u');
  assert.equal(view.state.doc.toString(), sample);
  key(el, 'j');
  assert.equal(writingName(el), 'Write after page 1');
});

test('live bullets keep Markdown source, continue on Enter and skip fenced code', async (t) => {
  const { view, root, close } = await setup(sample);
  t.after(close);
  root.querySelector('.mg-column').click();
  const editor = EditorView.findFromDOM(root.querySelector('.mg-compose'));
  editor.dispatch(editor.state.replaceSelection('- **one**'));
  assert.equal(editor.dom.querySelector('.mg-md-strong').textContent, '**one**');
  key(editor.contentDOM, 'Enter');
  assert.equal(editor.dom.querySelectorAll('.mg-bullet').length, 2);
  assert.equal(at(scan(view.state.doc.toString())[0], 1, origin), '- **one**\n- ');
  key(editor.contentDOM, 'Enter');
  assert.equal(at(scan(view.state.doc.toString())[0], 1, origin), '- **one**\n');
  editor.dispatch(editor.state.replaceSelection('\n~~~\n- literal'));
  key(editor.contentDOM, 'Enter');
  assert.equal(editor.dom.querySelectorAll('.mg-bullet').length, 1);
  assert.ok(at(scan(view.state.doc.toString())[0], 1, origin).endsWith('- literal\n'));
});

test('center command keeps the PDF mounted, both margins survive reload and detach', async (t) => {
  const first = await setup(sample);
  t.after(first.close);
  const { root, view, plugin } = first;
  const pdf = root.querySelector('.mg-paper');
  pdf.focus();
  assert.ok(plugin.commands.center.checkCallback(false));
  assert.equal(root.querySelector('.mg-paper'), pdf);
  const put = async (selector, text) => {
    const col = root.querySelector(selector);
    col.click();
    const editor = EditorView.findFromDOM(col.querySelector('.mg-compose'));
    editor.dispatch(editor.state.replaceSelection(text));
    pdf.focus();
    await sleep(5);
  };
  await put('.mg-column', 'original');
  await put('.mg-column[data-other]', 'opposite');
  await put('.mg-flow[data-other]', 'before');
  key(root.querySelectorAll('.mg-rule')[1], 'ArrowLeft');
  const saved = view.state.doc.toString();
  const [model] = scan(saved);
  assert.equal(model.percent, 46);
  assert.equal(model.centered, true);
  assert.equal(at(model, 1, origin), 'original');
  assert.equal(model.otherLeaves[0].entries[0].body, 'opposite');
  const second = await setup(saved);
  t.after(second.close);
  const page = second.root.querySelector('.mg-paper');
  page.focus();
  key(page, 'c');
  assert.equal(second.root.querySelector('.mg-desk').hasAttribute('data-centered'), false);
  assert.match(second.root.querySelector('.mg-column[data-other]').textContent, /opposite/);
  key(second.root.querySelector('.mg-rule'), 'Enter', { shiftKey: true });
  assert.equal(second.view.state.doc.toString(), saved);
  key(page, 'Backspace', { shiftKey: true });
  assert.equal(second.view.state.doc.toString(), 'before\n\noriginal\n\nopposite');
});

test('Ctrl+D and Ctrl+U move an editable line through a blank margin without adding text', async (t) => {
  const { root, plugin, view, close } = await setup(sample);
  t.after(close);
  plugin.app.vault.getConfig = () => true;
  const page = root.querySelector('.mg-column');
  page.getBoundingClientRect = () => new w.DOMRect(0, -view.scrollDOM.scrollTop, 300, 400);
  page.click();
  const cm = EditorView.findFromDOM(root.querySelector('.mg-compose'));
  Object.defineProperty(cm, 'defaultLineHeight', { value: 20 });
  cm.coordsAtPos = () => new w.DOMRect(0, 2, 1, 16);
  const initial = cm.state.doc.toString();
  const half = (letter, scroll) => {
    key(cm.contentDOM, letter, { ctrlKey: true });
    assert.equal(view.scrollDOM.scrollTop, scroll);
    assert.equal(writingName(cm.contentDOM), 'Write beside page 1');
    assert.equal(cm.state.doc.toString(), initial);
    assert.equal(view.state.doc.toString(), sample);
  };
  half('d', 200);
  half('u', 0);
  half('d', 200);
  key(cm.contentDOM, 'i');
  cm.dispatch(cm.state.replaceSelection('Halfway'));
  assert.equal(at(scan(view.state.doc.toString())[0], 1, { across: 0, down: 5000 }), 'Halfway');
  key(cm.contentDOM, 'Escape');
  key(cm.contentDOM, 'u');
  assert.equal(view.state.doc.toString(), sample);
});

test('Vim half-page motions scroll the parent and stay on the second side without editing', async (t) => {
  const { root, plugin, view, close } = await setup(sample);
  t.after(close);
  plugin.app.vault.getConfig = () => true;
  key(root.querySelector('.mg-paper'), 'c');
  const before = view.state.doc.toString();
  const lanes = [...root.querySelectorAll('[data-other]')];
  Object.defineProperty(view.scrollDOM, 'scrollHeight', { value: 1600 });
  for (const [index, element] of lanes.entries()) {
    element.getBoundingClientRect = () =>
      new w.DOMRect(0, index * 180 - view.scrollDOM.scrollTop, 300, 180);
  }
  lanes[0].click();
  const cm = EditorView.findFromDOM(lanes[0].querySelector('.mg-compose'));
  cm.coordsAtPos = (pos) => new w.DOMRect(0, pos * 200 - view.scrollDOM.scrollTop, 1, 20);
  cm.posAtCoords = ({ y }) => Math.round((y + view.scrollDOM.scrollTop) / 200);
  key(cm.contentDOM, 'd', { ctrlKey: true });
  assert.equal(view.scrollDOM.scrollTop, 200);
  assert.equal(cm.state.selection.main.head, 1);
  assert.equal(writingName(cm.contentDOM), writingName(lanes[1]));
  key(cm.contentDOM, 'u', { ctrlKey: true });
  assert.equal(view.scrollDOM.scrollTop, 0);
  assert.equal(cm.state.selection.main.head, 0);
  assert.equal(writingName(cm.contentDOM), writingName(lanes[0]));
  key(cm.contentDOM, 'G', { shiftKey: true });
  assert.equal(cm.state.selection.main.head, 4);
  assert.equal(writingName(cm.contentDOM), writingName(lanes.at(-1)));
  key(cm.contentDOM, 'g');
  key(cm.contentDOM, 'g');
  assert.equal(cm.state.selection.main.head, 0);
  assert.equal(writingName(cm.contentDOM), writingName(lanes[0]));
  assert.equal(view.state.doc.toString(), before);
});

const mixed = sample.replace(
  '<!-- margin:end -->',
  [
    '<!-- margin:note 1 -->',
    'alpha',
    '',
    '<!-- mp-at:0,6000 -->',
    'beta',
    '<!-- margin:/note -->',
    '',
    '<!-- margin:gap 1 -->',
    'between',
    '<!-- margin:/note -->',
    '',
    '<!-- margin:note 2 -->',
    '<!-- mp-at:0,4500 -->',
    'gamma',
    '<!-- margin:/note -->',
    '',
    '<!-- margin:end -->',
  ].join('\n'),
);

test('Visual line operations cross pins, gaps and pages and undo restores exact placement', async (t) => {
  const { root, view, close, plugin } = await setup(mixed);
  t.after(close);
  plugin.app.vault.getConfig = () => true;
  root.querySelector('.mg-column .mg-rich').click();
  const cm = EditorView.findFromDOM(root.querySelector('.mg-compose'));
  unwrapped(cm);
  const play = (keys) => {
    for (const k of keys) key(cm.contentDOM, k);
  };
  const source = () => view.state.doc.toString();
  assert.equal(cm.state.doc.toString(), '\nalpha\nbeta\nbetween\ngamma\n');
  play('0V3j');
  assert.equal(
    cm.state.sliceDoc(cm.state.selection.main.from, cm.state.selection.main.to),
    'alpha\nbeta\nbetween\ngamma',
  );
  play('d');
  assert.equal(source(), sample);
  play('u');
  assert.equal(source(), mixed);
  key(cm.contentDOM, 'r', { ctrlKey: true });
  assert.equal(source(), sample);
  play('u');
  assert.equal(source(), mixed);
  play('ggjdj');
  assert.equal(scan(source())[0].leaves.length, 1);
  assert.equal(at(scan(source())[0], 2, { across: 0, down: 4500 }), 'gamma');
  assert.equal(scan(source())[0].gaps[0].entries[0].body, 'between');
  play('u');
  assert.equal(source(), mixed);
});
test('a cross-page replace is one parent undo and preserves untouched Markdown', async (t) => {
  const { root, view, close } = await setup(mixed);
  t.after(close);
  root.querySelector('.mg-rich').click();
  const cm = EditorView.findFromDOM(root.querySelector('.mg-compose'));
  const { doc } = cm.state;
  cm.dispatch({ selection: { anchor: doc.line(2).from + 2, head: doc.line(5).from + 3 } });
  cm.dispatch(cm.state.replaceSelection('X'));
  const after = scan(view.state.doc.toString())[0];
  assert.equal(at(after, 1, origin), 'alXma');
  assert.equal(after.gaps.length, 0);
  assert.equal(after.leaves.length, 1);
  assert.ok(undo(view));
  assert.equal(view.state.doc.toString(), mixed);
  assert.equal(cm.state.doc.toString(), doc.toString());
});

test('a linewise delete retains the following pin, even after a second edit and undo', async (t) => {
  const { root, view, close, plugin } = await setup(mixed);
  t.after(close);
  plugin.app.vault.getConfig = () => true;
  root.querySelector('.mg-rich').click();
  const cm = EditorView.findFromDOM(root.querySelector('.mg-compose'));
  const press = (k) => key(cm.contentDOM, k);
  press('d');
  press('d');
  const surviving = () => at(scan(view.state.doc.toString())[0], 1, { across: 0, down: 6000 });
  assert.equal(surviving(), 'beta');
  press('A');
  cm.dispatch(cm.state.replaceSelection('!'));
  press('Escape');
  assert.equal(surviving(), 'beta!');
  press('u');
  assert.equal(surviving(), 'beta');
  press('u');
  assert.equal(view.state.doc.toString(), mixed);
});

test('an unfinished code fence cannot turn off bullets on the next page', async (t) => {
  const { root, close } = await setup(mixed.replace('alpha', '~~~').replace('gamma', '- **gamma**'));
  t.after(close);
  root.querySelector('.mg-rich').click();
  const cm = EditorView.findFromDOM(root.querySelector('.mg-compose'));
  assert.equal(cm.dom.querySelectorAll('.mg-bullet').length, 1);
  assert.equal(cm.dom.querySelectorAll('.mg-md-strong .mg-delimiter').length, 2);
  cm.dispatch({ selection: { anchor: cm.state.doc.line(5).from } });
  assert.equal(cm.dom.querySelector('.mg-md-strong').textContent, '**gamma**');
  assert.equal(cm.dom.querySelectorAll('.mg-md-strong .mg-delimiter').length, 0);
});

test('sample notes survive immediate exit, reopening and undo without touching the other margin', async (t) => {
  for (const name of ['Start here', 'Centered PDF']) {
    const original = readFileSync(
      new URL('../Alongside Demo/' + name + '.md', import.meta.url),
      'utf8',
    );
    const { root, view, close } = await setup(original);
    t.after(close);
    const flow = root.querySelector('.mg-flow:not([data-other])');
    const pdf = root.querySelector('.mg-paper');
    const text = 'Résumé 📄\n\n- First\n- Second\n\n- Third\n\n';
    flow.click();
    const editor = EditorView.findFromDOM(flow.querySelector('.mg-compose'));
    editor.dispatch(editor.state.replaceSelection(text));
    pdf.focus();
    await waitFor(() => !root.querySelector('.mg-compose'));
    const saved = view.state.doc.toString();
    const block = scan(saved)[0];
    assert.equal(block.gaps[0].entries[0].body, text);
    assert.equal(undo(view), true);
    assert.equal(view.state.doc.toString(), original);
    assert.equal(redo(view), true);
    assert.equal(view.state.doc.toString(), saved);
    const reopened = await setup(saved);
    t.after(reopened.close);
    const first = reopened.root.querySelector('.mg-flow:not([data-other])');
    assert.equal(first.querySelector('.mg-rich').textContent, text);
    first.click();
    const child = EditorView.findFromDOM(first.querySelector('.mg-compose'));
    assert.ok(child.state.doc.toString().startsWith(text));
    key(child.contentDOM, 'Escape');
    await waitFor(() => !reopened.root.querySelector('.mg-compose'));
    assert.equal(reopened.view.state.doc.toString(), saved);
  }
});

test('rapid switches between margins keep a single editor and every edit on its own side', async (t) => {
  const { root, view, close } = await setup(
    createInsert('Sample.pdf', { side: 'left', percent: 47, centered: true }, 'rapid'),
  );
  t.after(close);
  const sides = ['.mg-column:not([data-other])', '.mg-column[data-other]'];
  const expected = ['', ''];
  for (let i = 0; i < 24; i++) {
    const side = i % 2;
    const area = root.querySelector(sides[side]);
    area.click();
    await Promise.resolve();
    assert.equal(root.querySelectorAll('.mg-compose').length, 1);
    const cm = EditorView.findFromDOM(area.querySelector('.mg-compose'));
    const suffix = ' ' + i;
    const from = cm.state.doc.line(2).to;
    cm.dispatch({ changes: { from, insert: suffix } });
    expected[side] += suffix;
    if (i % 3 === 0) {
      root.querySelector('.mg-paper').focus();
      await Promise.resolve();
    }
  }
  root.querySelector('.mg-paper').focus();
  await waitFor(() => !root.querySelector('.mg-compose'));
  const source = view.state.doc.toString();
  const item = scan(source)[0];
  assert.deepEqual(
    [item.leaves, item.otherLeaves].map((rows) => rows[0].entries[0].body),
    expected,
  );
  const fresh = await setup(source);
  t.after(fresh.close);
  assert.deepEqual(
    sides.map((s) => fresh.root.querySelector(s + ' .mg-rich').textContent),
    expected,
  );
});

test('clicking rendered text edits that source line even when Markdown hides the lines above it', async (t) => {
  const { root, view, close } = await setup(sample);
  t.after(close);
  const col = root.querySelector('.mg-column');
  col.click();
  const cm = EditorView.findFromDOM(col.querySelector('.mg-compose'));
  const text = '~~~js\nAlpha\nBravo\n~~~\n\n> One\n> Two';
  cm.dispatch(cm.state.replaceSelection(text));
  const pdf = root.querySelector('.mg-paper');
  pdf.focus();
  await waitFor(() => !root.querySelector('.mg-compose'));
  const hit = w.document.caretPositionFromPoint;
  t.after(() => {
    if (hit) w.document.caretPositionFromPoint = hit;
    else delete w.document.caretPositionFromPoint;
  });
  for (const [shown, word] of [
    ['Alpha\nBravo\n', 'Bravo'],
    ['One\nTwo', 'Two'],
  ]) {
    const preview = col.querySelector('.mg-rich');
    preview.textContent = shown;
    w.document.caretPositionFromPoint = () => ({
      offsetNode: preview.firstChild,
      offset: shown.indexOf(word) + 1,
    });
    preview.click();
    const child = EditorView.findFromDOM(col.querySelector('.mg-compose'));
    const expected = text.indexOf(word) + 1;
    child.dispatch(child.state.replaceSelection('!'));
    assert.equal(
      at(scan(view.state.doc.toString())[0], 1, origin),
      text.slice(0, expected) + '!' + text.slice(expected),
    );
    pdf.focus();
    await waitFor(() => !root.querySelector('.mg-compose'));
    assert.ok(undo(view));
    assert.equal(at(scan(view.state.doc.toString())[0], 1, origin), text);
  }
});

test('undo after an immediate return to the second margin only undoes the new typing', async (t) => {
  const { root, view, close } = await setup(
    createInsert('Sample.pdf', { side: 'right', percent: 46, centered: true }, 'history'),
  );
  t.after(close);
  const area = root.querySelector('.mg-column[data-other]');
  const type = async (text) => {
    area.click();
    const cm = EditorView.findFromDOM(area.querySelector('.mg-compose'));
    for (const char of text) {
      cm.dispatch({ changes: { from: cm.state.doc.line(2).to, insert: char } });
    }
    root.querySelector('.mg-paper').focus();
    await waitFor(() => !root.querySelector('.mg-compose'));
  };
  await type('First');
  const before = view.state.doc.toString();
  await type(' second');
  const after = view.state.doc.toString();
  assert.ok(after.includes('First second'));
  assert.ok(undo(view));
  assert.equal(view.state.doc.toString(), before);
  assert.ok(redo(view));
  assert.equal(view.state.doc.toString(), after);
});

test('leaving a margin preserves rich source lines, blank rows, controls and click positions', async (t) => {
  const { root, view, close } = await setup(sample);
  t.after(close);
  const text = [
    '',
    '## Title',
    '',
    '1. first',
    '2. second',
    '',
    '- Parent',
    '  - Nested',
    '  continuation',
    '',
    '> Quote',
    '',
    '- [ ] Task',
    '',
    '~~~js',
    'repeat',
    'repeat',
    '~~~',
    '',
    '**Bold** and *italic*',
    '',
  ].join('\n');
  const col = root.querySelector('.mg-column');
  const render = api.MarkdownRenderer.render;
  const box = w.createEl('input');
  box.type = 'checkbox';
  const copy = w.createEl('button');
  copy.className = 'copy-code-button';
  copy.createEl('svg');
  t.after(() => {
    api.MarkdownRenderer.render = render;
  });
  api.MarkdownRenderer.render = async (_, value, dom) => {
    dom.createEl('li').append(box);
    dom.createEl('pre').append(copy);
  };
  col.click();
  const editor = EditorView.findFromDOM(col.querySelector('.mg-compose'));
  editor.dispatch(editor.state.replaceSelection(text));
  root.querySelector('.mg-paper').focus();
  await waitFor(() => col.querySelector('.mg-source-line'));
  const lines = col.querySelectorAll('.mg-source-line');
  assert.equal(lines.length, text.split('\n').length);
  assert.equal(lines[7].textContent, '  • Nested');
  assert.equal(lines[8].textContent, '  continuation');
  assert.equal(lines[10].textContent, '> Quote');
  assert.equal(lines[12].querySelector('input'), box);
  assert.equal(lines[14].querySelector('button'), copy);
  assert.equal(lines[19].querySelectorAll('.mg-delimiter').length, 4);
  assert.equal(col.querySelector('.mg-rich').style.paddingBlockStart, '');
  assert.equal(col.querySelector('.mg-rich').style.paddingBlockEnd, '');
  const target = lines[16].querySelector('span');
  const saved = w.document.caretPositionFromPoint;
  t.after(() => {
    if (saved) w.document.caretPositionFromPoint = saved;
    else delete w.document.caretPositionFromPoint;
  });
  w.document.caretPositionFromPoint = () => ({ offsetNode: target.firstChild, offset: 3 });
  target.click();
  const active = EditorView.findFromDOM(col.querySelector('.mg-compose'));
  active.dispatch(active.state.replaceSelection('!'));
  assert.equal(
    at(scan(view.state.doc.toString())[0], 1, origin),
    text.replace('repeat\nrepeat', 'repeat\nrep!eat'),
  );
});

test('rich lines with a link keep the Obsidian renderer and the original link', async (t) => {
  const { root, close } = await setup(sample);
  t.after(close);
  const col = root.querySelector('.mg-column');
  const render = api.MarkdownRenderer.render;
  t.after(() => {
    api.MarkdownRenderer.render = render;
  });
  const link = w.createEl('a');
  link.textContent = 'reference';
  api.MarkdownRenderer.render = async (_, value, dom) => {
    dom.createEl('p').append(link);
  };
  col.click();
  const editor = EditorView.findFromDOM(col.querySelector('.mg-compose'));
  editor.dispatch(editor.state.replaceSelection('## Heading\n\n[reference](https://example.org)'));
  root.querySelector('.mg-paper').focus();
  await waitFor(() => col.querySelector('.mg-rich a'));
  assert.equal(col.querySelector('.mg-rich a'), link);
  assert.equal(col.querySelector('.mg-source-line'), null);
});
