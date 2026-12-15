import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createInsert, scan, at, patch, origin, pinForClick } from '../src/document.ts';
import { build } from 'esbuild';
const [mod] = (await build({ entryPoints: ['src/paper.ts'], write: false, format: 'esm' })).outputFiles;
const { magnification, transformZoom, Library } = await import(
  'data:text/javascript;base64,' + Buffer.from(mod.contents).toString('base64')
);

const line = (uid, side = 'right', w = 45) => '<!-- margin:v1 ' + uid + ' ' + side + ' ' + w + ' -->';
const raw = [
  'Ordinary paragraph',
  '',
  line('test-a'),
  '',
  '[[attachments/Week 1.pdf|Week 1]]',
  '',
  '<!-- margin:note 2 -->',
  '**heading**',
  '',
  'notes with 🦊 and [[links]]  ',
  '<!-- margin:/note -->',
  '',
  '<!-- margin:note 5 -->',
  '<!-- mp-at:2412,2600 -->',
  'older indent',
  '',
  '<!-- mp-at:0,7000 -->',
  'bottom',
  '<!-- margin:/note -->',
  '',
  '<!-- margin:end -->',
  '',
  'Later paragraph',
].join('\n');
const run = (s, change) => (change ? s.slice(0, change.from) + change.insert + s.slice(change.to) : s);
const update = (s, n, value, pin = origin) => {
  const item = scan(s)[0];
  return run(s, patch(s, item, { type: 'edit', pin, n, value, expected: at(item, n, pin) }));
};
test('unmodified notes keep their bytes and their exact cell contents', () => {
  const [b] = scan(raw);
  assert.equal(b.target, 'attachments/Week 1.pdf');
  assert.equal(at(b, 5, { across: 2412, down: 2600 }), 'older indent');
  assert.equal(update(raw, 2, at(b, 2, origin)), raw);
  assert.equal(run(raw, patch(raw, b, { type: 'resize', split: b })), raw);
  assert.equal(raw.slice(b.start, b.limit), b.original);
});
test('source mode examples, YAML, unrelated syntax and malformed markers are not widgets', () => {
  const bad = [
    raw.replace('margin:end', 'margin:other'),
    raw.replace('note 5', 'note 2'),
    raw.replace('0,7000', '2412,2600'),
    raw.replace('0,7000', '0,90001'),
    raw.replace('margin:/note', 'mystery'),
    raw + '\n' + raw,
    '---\n' + raw + '\n---',
    '~~~~\n' + raw + '\n~~~~',
    '```md\n' + raw + '\n```',
  ];
  for (const value of bad) assert.equal(scan(value).length, 0);
});
test('sparse page writes in reverse order, removal, partial fenced text, Unicode, LF and CRLF', () => {
  for (const nl of ['\n', '\r\n']) {
    let text = raw.replaceAll('\n', nl);
    const first = text;
    text = update(text, 90, 'αβ');
    text = update(text, 1, '```js\nfoo();');
    assert.equal(at(scan(text)[0], 1, origin), '```js' + nl + 'foo();');
    assert.deepEqual(
      scan(text)[0].leaves.map((x) => x.number),
      [1, 2, 5, 90],
    );
    text = update(text, 1, '');
    text = update(text, 90, '');
    assert.equal(text, first);
  }
});
test('edit only mutates the requested text, preserving legacy indentation and surrounding whitespace', () => {
  const modified = update(raw, 5, 'new **writing**', { across: 0, down: 7000 });
  assert.equal(modified, raw.replace('bottom', 'new **writing**'));
  assert.equal(update(modified, 5, 'bottom', { across: 0, down: 7000 }), raw);
});
test('detaching keeps notes in visual order, retaining siblings and normal Markdown', () => {
  const second = createInsert('b.pdf', { percent: 55, side: 'right' }, 'second');
  const text = raw + '\n' + second;
  const detached = run(text, patch(text, scan(text)[0], { type: 'detach' }));
  assert.equal(
    detached,
    'Ordinary paragraph\n\n**heading**\n\nnotes with 🦊 and [[links]]  \n\nolder indent\n\nbottom\n\nLater paragraph\n' +
      second,
  );
});
test('column changes are reversible without rewriting the PDF link', () => {
  const b = scan(raw)[0];
  const moved = run(raw, patch(raw, b, { type: 'resize', split: { side: 'left', percent: 80 } }));
  assert.equal(moved, raw.replace('right 45', 'left 80'));
  assert.equal(run(moved, patch(moved, scan(moved)[0], { type: 'resize', split: b })), raw);
});
test('stale positions, conflicting concurrent writes and reserved comments fail closed', () => {
  const b = scan(raw)[0];
  assert.throws(() => patch('prefix' + raw, b, { type: 'detach' }));
  assert.throws(() =>
    patch(raw, b, { type: 'edit', n: 2, pin: origin, expected: 'not here', value: 'mistake' }),
  );
  assert.throws(() => update(raw, 2, '<!-- margin:end -->'));
  assert.throws(() => update(raw, 2, '<!-- mp-at:0,800 -->'));
  assert.throws(() => createInsert('a#b.pdf', b));
});
test('legacy empty block stays sparse and can still be edited from a new document', () => {
  const text = createInsert('Example.pdf', { side: 'left', percent: 60 }, 'sample');
  assert.equal(text, line('sample', 'left', 60) + '\n\n[[Example.pdf]]\n\n<!-- margin:end -->');
  const lower = pinForClick(310, 600, 20);
  assert.deepEqual(lower, { across: 0, down: 5000 });
  const both = update(update(text, 2, 'later', lower), 2, 'earlier');
  assert.deepEqual(
    scan(both)[0].leaves[0].entries.map((x) => x.body),
    ['earlier', 'later'],
  );
  assert.equal(update(update(both, 2, ''), 2, '', lower), text);
});
test('keyboard zoom, pinch and anchor mapping', () => {
  assert.equal(magnification(2.6, 'closer'), 3);
  assert.equal(magnification(1.49, 'farther'), 1.25);
  assert.equal(magnification(1, 'farther'), 1);
  assert.equal(magnification(3, 'fit'), 1);
  assert.equal(transformZoom(1, 1.5, 0, 300), 150);
  assert.equal(transformZoom(1.5, 1, 150, 300), 0);
});
test('shared PDF releases exactly once on last consumer', async () => {
  let starts = 0,
    closed = 0;
  const api = {
    getDocument() {
      starts++;
      return {
        promise: Promise.resolve({}),
        destroy: async () => {
          closed++;
        },
      };
    },
  };
  const shelf = new Library(async () => api);
  const a = shelf.acquire('first', async () => new ArrayBuffer(0));
  const b = shelf.acquire('first', () => {
    throw Error('duplicate file read');
  });
  await Promise.all([a.promise, b.promise]);
  a.release();
  a.release();
  assert.equal(closed, 0);
  b.release();
  assert.equal(starts, 1);
  assert.equal(closed, 1);
});

test('writing before, between and after pages round-trips blank lines and detaches in order', () => {
  for (const nl of ['\n', '\r\n']) {
    const initial = raw.replaceAll('\n', nl);
    let doc = initial;
    function write(n, value, expected = '') {
      doc = run(doc, patch(doc, scan(doc)[0], { type: 'gap', n, value, expected }));
    }
    write(5, 'After');
    write(2, '\n\n');
    write(0, 'Before');
    const [b] = scan(doc);
    assert.deepEqual(
      b.gaps.map((g) => g.number),
      [0, 2, 5],
    );
    assert.equal(b.gaps[1].entries[0].body, nl + nl);
    assert.deepEqual(
      b.leaves.map((l) => l.entries),
      scan(initial)[0].leaves.map((l) => l.entries),
    );
    assert.throws(() => write(0, 'stale'));
    assert.throws(() => write(3, '<!-- margin:end -->'));
    const plain = run(doc, patch(doc, b, { type: 'detach' }));
    assert.match(plain, /Before[\s\S]+heading[\s\S]+bottom[\s\S]+After/);
    write(2, '', nl + nl);
    write(5, '', 'After');
    write(0, '', 'Before');
    assert.equal(doc, initial);
  }
});

test('centered lanes can share pins and gaps, detach in page order and revert losslessly', () => {
  for (const nl of ['\n', '\r\n']) {
    const legacy = raw.replaceAll('\n', nl);
    let doc = legacy;
    const edit = (op) => {
      doc = run(doc, patch(doc, scan(doc)[0], op));
    };
    const center = (centered) =>
      edit({ type: 'resize', split: { side: 'right', percent: 45, centered } });
    center(true);
    const extra = { type: 'edit', other: true, n: 2, pin: origin, value: 'second', expected: '' };
    const gap = { type: 'gap', other: true, n: 2, value: 'between', expected: '' };
    edit(gap);
    edit(extra);
    assert.throws(() => edit(extra), /another editor/);
    center(false);
    const [saved] = scan(doc);
    assert.equal(saved.otherLeaves[0].entries[0].body, 'second');
    assert.equal(saved.otherGaps[0].entries[0].body, 'between');
    assert.equal(at(saved, 2, origin), at(scan(legacy)[0], 2, origin));
    assert.match(
      run(doc, patch(doc, saved, { type: 'detach' })),
      /heading.*second.*between.*older indent/s,
    );
    for (const op of [extra, gap]) edit({ ...op, value: '', expected: op.value });
    assert.equal(doc, legacy);
  }
});
