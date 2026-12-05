// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Thor Whalen
// Generate tests/fixtures/sample.pdf: an invented one-page process sheet with the traits real
// handouts have (two columns, a phrase repeated in several places, a letter-spaced heading,
// typographic quotes). Rerun only to change the fixture; tests pin its text.
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import fs from 'node:fs';

const doc = await PDFDocument.create();
doc.setTitle('The Weekly Plan');
const page = doc.addPage([595.28, 841.89]);
const reg = await doc.embedFont(StandardFonts.Helvetica);
const bold = await doc.embedFont(StandardFonts.HelveticaBold);
const ink = rgb(0.1, 0.1, 0.1);
const text = (s, x, y, { size = 11, font = reg } = {}) => page.drawText(s, { x, y, size, font, color: ink });
// A letter-spaced kicker, drawn letter by letter.
let x = 40;
for (const ch of 'FIELD NOTES') {
  if (ch !== ' ') text(ch, x, 800, { size: 9, font: bold });
  x += ch === ' ' ? 9 : 9.5;
}
text('The Weekly Plan', 40, 770, { size: 26, font: bold });
text('How a small team decides what to do on Monday.', 40, 748, { size: 12 });
// Left column
text('Why it matters', 40, 712, { size: 14, font: bold });
text('A plan nobody reads is a wish. Write it down,', 40, 694);
text('share it before nine, and keep it to one page.', 40, 680);
text('Steps', 40, 650, { size: 14, font: bold });
text('1. List what shipped last week.', 40, 632);
text('2. Pick three goals; say why each matters.', 40, 618);
text('3. Name an owner for every goal.', 40, 604);
text('4. Flag anything blocked and who can unblock it.', 40, 590);
// Right column
text('Review', 320, 712, { size: 14, font: bold });
text('On Friday the team checks each goal: done,', 320, 694);
text('moved, or dropped. Why it moved is written', 320, 680);
text('next to it, in one line.', 320, 666);
text('Owners', 320, 636, { size: 14, font: bold });
text('An owner is not the person who does the work;', 320, 618);
text('it is the person who says when it is done.', 320, 604);
text('“Done” means someone else can use it.', 320, 590);
// Footer box
text('Rule of thumb: three goals, one page, one owner each.', 40, 540, { size: 12, font: bold });
fs.writeFileSync(new URL('../tests/fixtures/sample.pdf', import.meta.url), await doc.save({ useObjectStreams: false }));
console.log('wrote tests/fixtures/sample.pdf');
