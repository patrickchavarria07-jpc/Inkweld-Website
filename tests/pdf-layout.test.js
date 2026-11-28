import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new URL('../pdf-word-layout.js', import.meta.url), 'utf8');
const { pageSection } = runInNewContext(source + '\npdfWordLayout');

function model(kind) {
  return class {
    constructor(options) { Object.assign(this, { kind, ...options }); }
  };
}

const docx = {
  Paragraph: model('paragraph'), TextRun: model('run'), Tab: model('tab'),
  Table: model('table'), TableRow: model('row'), TableCell: model('cell'),
  AlignmentType: { LEFT: 'left', CENTER: 'center', RIGHT: 'right' },
  LineRuleType: { EXACT: 'exact' }, HeightRule: { ATLEAST: 'atLeast' },
  TabStopType: { LEFT: 'left' }, TableLayoutType: { FIXED: 'fixed' }, WidthType: { DXA: 'dxa' },
  SectionType: { NEXT_PAGE: 'nextPage' }, PageOrientation: { PORTRAIT: 'portrait', LANDSCAPE: 'landscape' },
};

const ops = { save: 1, restore: 2, transform: 3, constructPath: 4, stroke: 5, endPath: 6 };
const pdf = {
  OPS: ops,
  Util: {
    transform: ([a, b, c, d, e, f], [g, h, i, j, k, l]) =>
      [a * g + c * h, b * g + d * h, a * i + c * j, b * i + d * j, a * k + c * l + e, b * k + d * l + f],
  },
};

const textItem = (str, x, y, width, size, fontName = 'body') => ({
  str, width, fontName, transform: [size, 0, 0, size, x, y],
});

test('PDF layout creates a native Word table and preserves styled text when a font lacks metrics', async () => {
  const rules = [
    [60, 650, 540, 650], [60, 625, 540, 625], [60, 600, 540, 600],
    [60, 650, 60, 600], [300, 650, 300, 600], [540, 650, 540, 600],
  ];
  const fonts = new Map([['heading', { name: 'ABCDEF+Helvetica-BoldOblique' }]]);
  const page = {
    getViewport: () => ({ width: 600, height: 800, scale: 1, transform: [1, 0, 0, -1, 0, 800] }),
    getTextContent: async () => ({
      items: [
        textItem('Heading', 260, 730, 80, 18, 'heading'),
        textItem('Item', 68, 634, 25, 10), textItem('Quantity', 308, 634, 30, 10),
        textItem('Print', 68, 610, 25, 10), textItem('2', 308, 610, 8, 10),
      ],
      styles: { heading: { ascent: 0.8, descent: NaN }, body: { fontFamily: 'sans-serif' } },
    }),
    getOperatorList: async () => ({
      fnArray: rules.map(() => ops.constructPath),
      argsArray: rules.map(([x1, y1, x2, y2]) => [ops.stroke, [[0, x1, y1, 1, x2, y2]], [x1, y1, x2, y2]]),
    }),
    commonObjs: fonts,
  };

  const { section, hasText } = await pageSection(page, pdf, docx);
  assert.equal(hasText, true);
  assert.equal(section.properties.page.margin.left, 1200);
  assert.ok(Number.isFinite(section.properties.page.margin.bottom));
  const heading = section.children[0];
  assert.equal(heading.alignment, 'center');
  const [run] = heading.children;
  assert.equal(run.font, 'Arial');
  assert.equal(run.size, 36);
  assert.equal(run.bold, true);
  assert.equal(run.italics, true);
  const table = section.children.find(child => child.kind === 'table');
  assert.equal(table.rows.length, 2);
  assert.equal(table.rows[0].children.length, 2);
  assert.equal(table.rows[1].children[1].children[0].children[0].text, '2');
});
