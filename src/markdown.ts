import { Decoration, EditorView, WidgetType } from '@codemirror/view';
import { StateField, type EditorState, type Range } from '@codemirror/state';
import { indentLess, indentMore } from '@codemirror/commands';
import { placement, segments } from './lane.ts';
import { GFM, parser } from '@lezer/markdown';

const markdown = parser.configure(GFM);

// A rendered paragraph break normally collapses any number of empty lines.
// Only map top-level paragraphs, never blank lines inside code or a list.
export function preserveParagraphGaps(source: string, root: HTMLElement) {
  if (!/\n[ \t]*\n/.test(source)) return;
  const paragraphs = root.querySelectorAll<HTMLElement>(':scope > p');
  if (paragraphs.length < 2) return;
  const tree = markdown.parse(source);
  const nodes = tree.topNode.getChildren('Paragraph');
  if (nodes.length !== paragraphs.length) return;
  for (let i = 1; i < nodes.length; i++) {
    const previous = paragraphs[i - 1];
    const current = paragraphs[i];
    if (previous.nextElementSibling !== current) continue;
    const between = source.slice(nodes[i - 1].to, nodes[i].from);
    if (between.trim()) continue;
    const empty = between.split('\n').length - 2;
    if (empty > 0) {
      previous.classList.add('mg-before-gap');
      current.style.marginBlockStart = empty + 'lh';
    }
  }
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
