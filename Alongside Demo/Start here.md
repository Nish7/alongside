In Live Preview, click the empty space beside a slide to add a note. Try writing beside the diagram on the third page.

<!-- margin:v1 example-memory left 47 -->

[[Memory.pdf]]

<!-- margin:note 1 -->
<!-- mp-at:0,1950 -->
**Why can two processes use the same address?**

Each process sees its own virtual address space.

<!-- mp-at:0,6950 -->
The memory management unit translates the address before the CPU accesses RAM.
<!-- margin:/note -->

<!-- margin:note 2 -->
<!-- mp-at:0,4000 -->
A page table changes the frame number but keeps the offset.

For a 4 KiB page, the offset occupies the low 12 bits.
<!-- margin:/note -->

<!-- margin:end -->

## Try the controls

- Click above, between or below the slides. Press Enter to add space and Backspace to remove it. In Vim, press i first.
- Focus a slide and press **C** to center it. Write on either side, then drag either divider to resize the margins.
- Type a dash and a space to start a bullet list. In Vim Normal mode, use Ctrl+D and Ctrl+U to move half a window.
- Drag the gap between columns. Right-click it to swap sides.
- Click a slide and press **F** to fill the window. Press **Esc** to return.
- Press **+** to zoom in and **0** to fit the slide again.
- Click the PDF in Live Preview and press **Shift+Backspace** to detach it. Undo restores the layout.

Alongside by [Nishil Kapadia](https://github.com/Nish7).
