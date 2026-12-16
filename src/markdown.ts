import { Decoration, EditorView, WidgetType } from '@codemirror/view';
import { StateField, type EditorState, type Range } from '@codemirror/state';
import { indentLess, indentMore } from '@codemirror/commands';
import { placement, segments } from './lane.ts';
import { GFM, parser } from '@lezer/markdown';

const markdown = parser.configure(GFM);

// Markdown wraps every item of a loose list in a paragraph, even when only
// one pair of items has a blank line. Read the gaps from the source instead.
export function preserveWritingLayout(source: string, root: HTMLElement) {
  const blocks = root.querySelectorAll<HTMLElement>(':scope > p, :scope > ul');
  if (!blocks.length || (blocks.length === 1 && blocks[0].matches('p'))) return;
  const doc = markdown.parse(source).topNode;
  const nodes = [...doc.getChildren('Paragraph'), ...doc.getChildren('BulletList')].sort(
    (a, b) => a.from - b.from,
  );
  if (nodes.length !== blocks.length) return;
  const gap = (previous: HTMLElement, current: HTMLElement, from: number, to: number) => {
    if (previous.nextElementSibling !== current) return;
    const between = source.slice(from, to);
    if (between.trim()) return;
    const empty = between.split('\n').length - 2;
    previous.classList.add('mg-before-gap');
    current.style.marginBlockStart = Math.max(0, empty) + 'lh';
  };
  nodes.forEach((node, i) => {
    const block = blocks[i];
    if (i) gap(blocks[i - 1], block, nodes[i - 1].to, node.from);
    if (node.name !== 'BulletList' || !block.matches('ul')) return;
    // Preserve Obsidian's controls and structure for tasks and complex lists.
    if (block.querySelector('.task-list-item, input, ul, ol, pre, blockquote, p + p')) return;
    const items = node.getChildren('ListItem');
    const lines = block.querySelectorAll<HTMLElement>(':scope > li');
    if (items.length !== lines.length) return;
    block.classList.add('mg-inline-bullets');
    // The newline Obsidian emits before a loose item's <p> would become a
    // second space after the inline bullet. Only remove that formatting node.
    for (const line of lines) {
      const separator = line.querySelector(':scope > p')?.previousSibling;
      if (separator?.nodeType === 3 && !separator.textContent?.trim()) separator.remove();
    }
    for (let j = 1; j < items.length; j++) gap(lines[j - 1], lines[j], items[j - 1].to, items[j].from);
  });
}

class Bullet extends WidgetType {
  toDOM(view: EditorView) {
    const dot = view.dom.win.createSpan();
    dot.className = 'mg-bullet';
    dot.textContent = '•';
    return dot;
  }
}
const bullet = Decoration.replace({ widget: new Bullet() });
const styles: Record<string, string> = {
  StrongEmphasis: 'strong',
  Emphasis: 'em',
  Strikethrough: 'strike',
  InlineCode: 'code',
  Link: 'link',
  Blockquote: 'quote',
  TaskMarker: 'task',
  HeaderMark: 'syntax',
  EmphasisMark: 'syntax',
  CodeMark: 'syntax',
  StrikethroughMark: 'syntax',
  FencedCode: 'block-code',
};
// Use one set of source ranges for the editor and the unfocused margin.
// An inactive delimiter still occupies its measured width, so revealing it
// on the cursor line cannot rewrap the paragraph.
interface Token {
  from: number;
  to: number;
  style: string;
}
function tokens(source: string) {
  const marks: Token[] = [];
  markdown.parse(source).iterate({
    enter(node) {
      const { name, from, to } = node;
      if (from === to) return;
      let style = name.startsWith('ATXHeading') ? 'heading' : styles[name];
      if (name === 'ListMark' && /^[-+*][ \t]/.test(source.slice(from, to + 1))) style = 'bullet';
      if (name === 'CodeMark' && node.node.parent?.name === 'FencedCode') style = 'fence';
      if (style) marks.push({ from, to, style });
    },
  });
  return marks;
}

function decorate(state: EditorState) {
  const { doc } = state;
  const active = doc.lineAt(state.selection.main.head);
  const marks: Range<Decoration>[] = [];
  for (const part of segments(doc, state.field(placement))) {
    if (part.from === part.to) continue;
    const source = state.sliceDoc(part.from, part.to);
    for (const token of tokens(source)) {
      const from = part.from + token.from,
        to = part.from + token.to;
      const inactive = to < active.from || from > active.to;
      if (token.style === 'bullet') marks.push(bullet.range(from, to));
      else {
        const faded = inactive && token.style === 'syntax' ? ' mg-delimiter' : '';
        marks.push(Decoration.mark({ class: 'mg-md-' + token.style + faded }).range(from, to));
      }
    }
  }
  return Decoration.set(marks, true);
}

// Obsidian's block renderer collapses continuation lines, changes indentation
// and removes fences. Match CodeMirror's lines for these forms in Live Preview.
// Keep interactive embeds, callouts, links and plugin-rendered content native.
export function matchEditorLines(source: string, root: HTMLElement) {
  if (!/^(?:[ \t]+\S|\d+[.)]\s|>|#{1,6} |~~~|```|[-*+] \[[ xX]\])|[*_`~]/m.test(source)) return false;
  if (
    root.querySelector(
      'a, img, iframe, video, audio, table, .callout, .math, .internal-embed, [class*="block-language-"], .mermaid, .markdown-embed, .footnotes, .cm-embed-block, svg:not(button *, .list-bullet *), button:not(.copy-code-button), input:not([type=checkbox])',
    )
  )
    return false;
  if (/\[\[|^>\s*\[!|^\s*(?:---+|\*\*\*+)\s*$|<\/?[a-z][^>]*>/im.test(source)) return false;
  const marks = tokens(source);
  const checks = [...root.querySelectorAll<HTMLInputElement>('input[type=checkbox]')];
  if (checks.length !== marks.filter((t) => t.style === 'task').length) return false;
  const copy = [...root.querySelectorAll<HTMLButtonElement>('.copy-code-button')];
  const dom = root.ownerDocument;
  const fragment = dom.createDocumentFragment();
  let offset = 0,
    index = 0;
  const stack: Token[] = [];
  for (const text of source.split('\n')) {
    const line = root.win.createDiv();
    line.className = 'mg-source-line';
    line.dataset.from = String(offset);
    fragment.append(line);
    const end = offset + text.length;
    if (!text) line.createEl('br');
    while (offset < end) {
      while (stack.length && stack[stack.length - 1].to <= offset) stack.pop();
      while (index < marks.length && marks[index].from <= offset) {
        const mark = marks[index++];
        if (mark.to > offset) stack.push(mark);
      }
      const stop = Math.min(end, marks[index]?.from ?? end, stack.at(-1)?.to ?? end);
      const value = source.slice(offset, stop);
      const span = root.win.createSpan();
      span.dataset.from = String(offset);
      const type = stack.at(-1)?.style;
      span.className = stack
        .map((t) => (t.style === 'bullet' ? 'mg-bullet' : 'mg-md-' + t.style))
        .join(' ');
      span.textContent = type === 'bullet' ? '•' : value;
      if (type === 'syntax') span.classList.add('mg-delimiter');
      if (type === 'task') {
        const box = checks.shift();
        if (box) {
          span.classList.add('mg-check');
          span.append(box);
        }
      }
      if (type === 'fence' && stack.some((t) => t.style === 'block-code' && t.from === offset)) {
        const button = copy.shift();
        if (button) line.append(button);
      }
      line.append(span);
      offset = stop;
    }
    offset++;
  }
  root.style.removeProperty('padding-block-start');
  root.style.removeProperty('padding-block-end');
  root.replaceChildren(fragment);
  return true;
}
export const liveMarkdown = StateField.define({
  create: decorate,
  update: (marks, tr) =>
    tr.docChanged ||
    tr.startState.doc.lineAt(tr.startState.selection.main.head).number !==
      tr.newDoc.lineAt(tr.newSelection.main.head).number
      ? decorate(tr.state)
      : marks,
  provide: (field) => EditorView.decorations.from(field),
});

// Only continue real Markdown lists. Leave fenced examples to CodeMirror.
export function listPrefix(view: EditorView) {
  const { doc, selection } = view.state;
  const row = doc.lineAt(selection.main.head);
  const parts = /^(\s*)(\d+[.)]|[*+-])[ \t]+(?:\[[ xX]\][ \t]+)?/.exec(row.text);
  if (!parts) return null;
  const section = segments(doc, view.state.field(placement)).find(
    (p) => p.first <= row.number && p.last >= row.number,
  )!;
  const marker = markdown
    .parse(view.state.sliceDoc(section.from, section.to))
    .resolveInner(row.from - section.from + parts[1].length, 1);
  return marker.name === 'ListMark' ? parts : null;
}
export const listIndent = {
  key: 'Tab',
  run: (view: EditorView) => !!listPrefix(view) && indentMore(view),
  shift: (view: EditorView) => !!listPrefix(view) && indentLess(view),
};
