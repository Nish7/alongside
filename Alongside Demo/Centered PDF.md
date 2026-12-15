<!-- margin:v1 example-centered left 47 center -->

[[Memory.pdf]]

<!-- margin:note 1 -->
<!-- mp-at:0,1950 -->
**Why can two processes use the same address?**

Each process sees its own virtual address space.

<!-- mp-at:0,6950 -->
The memory management unit translates the address before the CPU accesses RAM.
<!-- margin:/note -->

<!-- margin:other-note 1 -->
<!-- mp-at:0,1700 -->
- Virtual addresses are local
- Page tables map them to RAM
<!-- margin:/note -->

<!-- margin:note 2 -->
<!-- mp-at:0,4000 -->
A page table changes the frame number but keeps the offset.

For a 4 KiB page, the offset occupies the low 12 bits.
<!-- margin:/note -->

<!-- margin:other-note 2 -->
<!-- mp-at:0,2500 -->
**Review**

Which bits stay the same after translation?
<!-- margin:/note -->

<!-- margin:end -->
