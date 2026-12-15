# Alongside

Created and maintained by [Nishil Kapadia](https://github.com/Nish7).

**Read a PDF and write in either margin.**

Write directly alongside your lecture slides, research papers and textbooks. Keep everything in Markdown.

![Alongside showing two virtual memory slides on the left and Markdown notes aligned with each diagram on the right](docs/alongside.png)

*Alongside in Reading View, captured in a browser test environment using the [sample note](Alongside%20Demo/Start%20here.md) and [PDF](Alongside%20Demo/Memory.pdf).*

## Install

In Obsidian, open **Settings → Community plugins → Browse**, search for **Alongside**, then install and enable it. [Alongside in the Community directory](https://community.obsidian.md/plugins/margin)

## Try the demo vault

1. Clone this repository. With Node.js 24 or later installed, run `npm ci` and `npm run check` from the project root.
2. Open a copy of the **Alongside Demo** folder as a separate vault in Obsidian Desktop.
3. Copy the built `release/margin` folder into the demo vault’s `.obsidian/plugins/` directory.
4. In Settings → Community plugins, enable community plugins, refresh the list and enable **Alongside**.
5. Open **Start here** in Live Preview. Click beside the third slide to write your first note.

### Centered research paper template

Open **Research Paper → Paper reading notes** in the demo vault. The PDF opens in the center, with summaries on the left and questions and next steps on the right. Scroll to page 5 to see the notes alongside Figure 1.

![An open-access paper centered between two columns of Markdown notes, with summaries on the left and questions on the right](docs/centered-research-paper.png)

To try it in your own vault, save the [Markdown template](Alongside%20Demo/Research%20Paper/Paper%20reading%20notes.md) and [companion PDF](Alongside%20Demo/Research%20Paper/Structuring%20papers.pdf) in the same vault folder. The template includes instructions for reusing it with another paper.

The sample uses *Ten simple rules for structuring papers* by Brett Mensh and Konrad Kording under the Creative Commons Attribution license. [Article and license](https://doi.org/10.1371/journal.pcbi.1005619)

### Attention Is All You Need

The [Transformer reading template](Alongside%20Demo/Research%20Paper/Attention%20Is%20All%20You%20Need%20-%20Reading%20notes.md) starts on the paper's first page with the main contribution and a reading guide. Later pages trace the encoder and decoder, work through scaled dot-product attention, and interpret the translation results. Each page pairs explanations with questions you can answer as you read.

![The first page of Attention Is All You Need centered between two columns of notes in a white theme](docs/attention-first-page.png)

Save the [original arXiv PDF](https://arxiv.org/pdf/1706.03762v7#page=1) as `Attention Is All You Need.pdf` beside the template, then open the note in Live Preview.

## Write and navigate

Use **Alongside → Insert PDF notes** from the command palette on a blank line and choose a vault PDF. The PDF and notes scroll together. Click at the height of a diagram to begin a note at the left writing margin. Click another empty height for a separate thought. Existing writing opens for editing. Type `- ` to see a bullet immediately. Headings, emphasis, inline code, links and strikethrough have live styling. Formatting markers fade out when the cursor leaves the line. Obsidian renders the full Markdown when you leave the margin. Empty clicks leave the document unchanged.

### Center the PDF

In Live Preview, focus the PDF and press **C**, or run **Alongside → Toggle centered PDF with notes on both sides**. To start new PDFs this way, choose **Settings → Alongside → PDF position → Center**.

Existing notes stay on their side. Click at any height on the opposite side to start a separate note. Drag either divider to resize both margins equally. Press **C** again with the page focused to return to two columns. The second margin appears below the original notes for each page. Centering again restores both sides.

### Spacing and shortcuts

Click the space above the first slide, between slides or below the last slide to write in the notes column. Press Enter to add a line and Backspace at the beginning of a line to remove the line break. Each following slide moves with its notes. After the last slide, the extra lines extend the document. In Vim, use `i` before typing or use `o`, `O` and `dd` from Normal mode.

| Action | Result |
| --- | --- |
| C with a PDF focused or Shift+Enter on a divider | Toggle centered layout |
| Drag the gap | Adjust the entire block from 20% to 80% notes width |
| Right-click the gap | Swap sides |
| Double-click the gap | Reset the split to 50% |
| Tab to the divider | Use arrow keys to resize, Shift for larger steps, Enter to swap or Home to reset |
| Click a PDF page, then press + or =, − or 0 | Zoom in, out or fit that page |
| Pinch or Ctrl-scroll | Zoom around the pointer, up to 300% |
| Scroll a zoomed slide or drag with Space or the middle mouse button | Pan a magnified page |
| Double-click a slide | Reset its magnification |
| F with a page focused | Toggle full-window reading and editing |
| Escape | Return to Normal mode in Vim, finish a non-Vim edit, or exit full-window mode with a page focused |
| Shift+Backspace or Shift+Delete with a PDF focused in Live Preview | Detach the PDF, keeping the writing in page order and the file in the vault |
| Cmd/Ctrl+Z, Shift+Cmd/Ctrl+Z | Undo or redo through the parent note |
| Cmd/Ctrl+B or I | Wrap the selection in bold or italic Markdown |
| Tab or Shift+Tab in a list | Indent or outdent the item |
| Enter in a list | Continue a bullet, task or numbered item |

Commands for centering, zoom, fit, full window and removal can be assigned hotkeys. Select a page first. Settings control the initial split and side, available width, font size, line height, paragraph spacing and the two gaps. Surrounding Markdown keeps its own width and typography. The preview supports Reading View and includes a print renderer for Obsidian PDF export.

## Vault and clipboard access

The PDF picker lists file paths in the current vault when you open it, filters them to PDFs, and opens the file you choose. Alongside reads the linked PDF and the note that contains it. It does not send either to a service. In Vim mode, an explicit `"+` register command can read or write the system clipboard. Ordinary Vim yanks and pastes use Vim’s own registers.

## Vim and dark PDFs

Each side of a PDF is one continuous editor. Use Up and Down or `j` and `k` to cross notes, page gaps and pages. Click at any unused height to start a new note. Vertical space used to align existing text with a slide stays out of copied text. Empty gaps and empty pages each have a writable line.

Use `V` followed by `j`, `k` or `G` to select lines. Use `y` to copy, `d` to delete, and `u` to undo, including across pages. Shift+Arrow selections work without Vim. In centered view each side has its own selection. PDF links and placement markers stay outside the editable text.

| Keys | Motion |
| --- | --- |
| Ctrl+D / Ctrl+U | Half a window down / up |
| Ctrl+F / Ctrl+B or Page Down / Page Up | One window down / up with two lines of overlap |
| Ctrl+E / Ctrl+Y | Scroll down / up one line |
| `gg` / `G` | Beginning / end of the PDF writing area |
| `H` / `M` / `L` | Top / middle / bottom of the visible area |
| `zt` / `zz` / `zb` | Place the cursor line near the top / center / bottom of the window |

When Vim key bindings are enabled in Obsidian, click a note to start in Normal mode. Press `i` to insert, Escape to return to Normal, and click outside to finish. Use `u` and Ctrl+R for undo and redo across the active margin. The surrounding Markdown document keeps its own history. Reopen the annotation after changing the Vim preference. Custom mappings from other plugins do not automatically transfer.

With PDF Toggle Dark Mode enabled, use its existing toggle or theme-following setting. The plugin filters the painted PDF pages. Text selection, writing and print images remain separate. Without that plugin, the pages retain their original colors.

## File format and compatibility

- The PDF remains a vault wikilink. Page numbers refer to physical PDF order. Replacing a file with reordered slides may change what an annotation refers to.
- In Source mode, keep Alongside's HTML comments and give each PDF block a unique ID within the note.
- New writing is left-aligned. Vertical position is relative to the page frame. Longer notes push later ones down to avoid overlap.
- The inline editor uses CodeMirror and Obsidian's Markdown renderer. Third-party editor extensions and autocomplete may differ from the surrounding editor. Password-protected PDFs and OCR are outside the preview's scope.
- The plugin uses Obsidian's PDF.js runtime and local vault APIs. No telemetry, remote renderer or external database is required. Links or embeds in your Markdown follow Obsidian's usual behavior.

## Build and verify

Use Node.js 24 or later and npm. From this directory run

```sh
npm ci
npm run check
```

The check runs TypeScript and Obsidian ESLint checks, builds into `release/margin` and executes the test suite. For a build alone run `npm run build`. Obsidian supplies CodeMirror and PDF.js at runtime. The build bundles the MIT-licensed @replit/codemirror-vim and @replit/codemirror-vim-core packages with their license notice. The npm PDF.js and canvas packages are for development and testing.

The tests use actual CodeMirror history and PDF.js rendering in a simulated host. The Obsidian application, text formatting, layout measurements, and system print dialog are not exercised by that host. Before a public release, confirm the layout in desktop Obsidian using light and dark themes, resize and zoom on a trackpad, check selectable text, verify saved edits after restarting, and inspect an actual exported PDF.

## Project map

- `src/document.ts` reads and patches the Markdown grammar.
- `src/paper.ts` shares open PDFs and manages page painting, selection and zoom.
- `src/writing.ts` coordinates the active margin and rendered previews.
- `src/lane.ts` tracks the page and position of each line through edits and undo.
- `src/geometry.ts` aligns the editor with the PDF and handles viewport motions.
- `src/markdown.ts` renders Markdown while typing.
- `src/desk.ts` coordinates page pairs, the divider, focus and full-window behavior.
- `src/plugin.ts` connects Live Preview, Reading View, export and commands.
- `src/options.ts` validates settings and supplies the settings tab.

## Credits and license

Alongside is inspired by [Pagebound Notes](https://github.com/lukasarcher/pagebound-notes) and distributed under the [MIT License](LICENSE).
