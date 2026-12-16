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
};
function decorate(state: EditorState) {
  const { doc } = state;
  const active = doc.lineAt(state.selection.main.head);
  const marks: Range<Decoration>[] = [];
  for (const part of segments(doc, state.field(placement))) {
    if (part.from === part.to) continue;
    const source = state.sliceDoc(part.from, part.to);
    markdown.parse(source).iterate({
      enter(node) {
        const { name } = node;
        const from = node.from + part.from,
          to = node.to + part.from;
        if (from === to) return;
        if (name === 'ListMark' && /^[-+*][ \t]/.test(source.slice(node.from, node.to + 1))) {
          marks.push(bullet.range(from, to));
          return;
        }
        const style = name.startsWith('ATXHeading') ? 'heading' : styles[name];
        const inactive = to < active.from || from > active.to;
        if (
          inactive &&
          (style === 'syntax' || name === 'StrikethroughMark') &&
          node.node.parent?.name !== 'FencedCode'
        ) {
          marks.push(Decoration.replace({}).range(from, to));
        } else if (style) marks.push(Decoration.mark({ class: 'mg-md-' + style }).range(from, to));
      },
    });
  }
  return Decoration.set(marks, true);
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
