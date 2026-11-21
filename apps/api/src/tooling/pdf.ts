import PDFDocument from 'pdfkit';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { existsSync } from 'node:fs';
import type { toolCustomerDto } from './service';

/** The mold passport as a PDF the owner can keep or forward. */

const here = path.dirname(fileURLToPath(import.meta.url));
function asset(name: string) {
  for (const dir of [path.join(here, '../../assets/fonts'), path.join(here, '../assets/fonts'), path.join(process.cwd(), 'assets/fonts')]) {
    const p = path.join(dir, name);
    if (existsSync(p)) return p;
  }
  return null;
}

// Brand palette (PDFs cannot read CSS variables; values mirror the website's global.css).
const C = { black: '#111111', red: '#E8251A', body: '#333333', muted: '#555555', hint: '#888888', border: '#E8E8E8', surface: '#F5F5F5' };
const day = (d: Date | string) => new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const num = (n: number) => n.toLocaleString('en-GB');

export function renderPassportPdf(t: ReturnType<typeof toolCustomerDto>): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      margins: { top: 48, bottom: 56, left: 48, right: 48 },
      bufferPages: true,
      info: { Title: `Mold passport ${t.reference}`, Author: 'CADLETE Designs' },
    });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const heavy = asset('poppins-800.ttf');
    const semi = asset('poppins-600.ttf');
    const body = asset('inter-latin-var.ttf');
    if (heavy) doc.registerFont('Heavy', heavy);
    if (semi) doc.registerFont('Semi', semi);
    if (body) doc.registerFont('Body', body);
    const F = { heavy: heavy ? 'Heavy' : 'Helvetica-Bold', semi: semi ? 'Semi' : 'Helvetica-Bold', body: body ? 'Body' : 'Helvetica' };
    const W = doc.page.width - 96;
    const L = 48;

    doc
      .font(F.heavy)
      .fontSize(20)
      .fillColor(C.black)
      .text('CADLETE', L, 48, { continued: true, characterSpacing: 0.8 })
      .fillColor(C.red)
      .text(' DESIGNS');
    doc
      .font(F.body)
      .fontSize(8.5)
      .fillColor(C.muted)
      .text('Production house: 404, Sanskar Heights, 150 ft Ring Road, Rajkot 360005, India', L, 76);
    doc.font(F.semi).fontSize(9).fillColor(C.red).text('MOLD PASSPORT', L, 48, { width: W, align: 'right', characterSpacing: 1.4 });
    doc.font(F.heavy).fontSize(18).fillColor(C.black).text(t.reference, L, 62, { width: W, align: 'right' });
    doc
      .font(F.body)
      .fontSize(8.5)
      .fillColor(C.muted)
      .text(`Printed ${day(new Date())}`, L, 86, { width: W, align: 'right' });

    let y = 112;
    doc
      .moveTo(L, y)
      .lineTo(L + W, y)
      .lineWidth(0.6)
      .strokeColor(C.border)
      .stroke();
    y += 14;
    doc.font(F.semi).fontSize(8).fillColor(C.hint).text('OWNER', L, y, { characterSpacing: 1 });
    doc
      .font(F.semi)
      .fontSize(12)
      .fillColor(C.black)
      .text(t.owner, L, y + 12);
    doc
      .font(F.body)
      .fontSize(9)
      .fillColor(C.body)
      .text(`Owned since ${day(t.ownedSince)}`, L, y + 30);
    doc.font(F.semi).fontSize(8).fillColor(C.hint).text('STATUS', L, y, { width: W, align: 'right', characterSpacing: 1 });
    doc
      .font(F.semi)
      .fontSize(11)
      .fillColor(C.black)
      .text(t.statusLabel, L, y + 12, { width: W, align: 'right' });
    y += 56;

    doc.font(F.heavy).fontSize(15).fillColor(C.black).text(t.name, L, y, { width: W });
    y = doc.y + 2;
    doc
      .font(F.body)
      .fontSize(9)
      .fillColor(C.muted)
      .text(`${t.kindLabel}${t.partNames.length ? ` · makes ${t.partNames.join(', ')}` : ''}`, L, y, { width: W });
    y = doc.y + 12;

    const rows: [string, string][] = [
      ['Material', t.material ?? 'Not recorded'],
      ['Cavities', t.cavities ? String(t.cavities) : 'Not recorded'],
      ['Size', t.size ?? 'Not recorded'],
      ['Weight', t.weightKg ? `${t.weightKg} kg` : 'Not recorded'],
      ['Press', t.pressTonnage ? `${num(t.pressTonnage)} t` : 'Not recorded'],
      ['Runner', t.runner ?? 'Not recorded'],
      ['Shots made', num(t.shotCount)],
      ['Expected life', t.expectedLifeShots ? `${num(t.expectedLifeShots)} shots (${t.lifeUsedPct}% used)` : 'Not stated'],
      ['Stored at', t.storageLocation ?? 'Not recorded'],
      ['Condition', t.condition ?? 'Not recorded'],
    ];
    const colW = (W - 16) / 2;
    rows.forEach(([k, v], i) => {
      const x = L + (i % 2) * (colW + 16);
      const yy = y + Math.floor(i / 2) * 34;
      doc.rect(x, yy, colW, 28).fill(C.surface);
      doc
        .font(F.semi)
        .fontSize(7.5)
        .fillColor(C.hint)
        .text(k.toUpperCase(), x + 8, yy + 5, { characterSpacing: 0.8 });
      doc
        .font(F.body)
        .fontSize(9.5)
        .fillColor(C.black)
        .text(v, x + 8, yy + 14, { width: colW - 16, ellipsis: true, height: 12 });
    });
    y += Math.ceil(rows.length / 2) * 34 + 10;

    // Ownership statement
    doc.font(F.semi).fontSize(8).fillColor(C.red).text('OWNERSHIP AND RIGHT TO MOVE', L, y, { characterSpacing: 1 });
    y += 13;
    const h = doc.heightOfString(t.statement, { width: W - 24 }) + 20;
    doc.rect(L, y, W, h).lineWidth(0.8).strokeColor(C.red).stroke();
    doc
      .font(F.body)
      .fontSize(9.5)
      .fillColor(C.body)
      .text(t.statement, L + 12, y + 10, { width: W - 24 });
    y += h + 18;

    // Log
    doc.font(F.semi).fontSize(8).fillColor(C.hint).text('LOG', L, y, { characterSpacing: 1 });
    y += 13;
    for (const e of t.log) {
      const text = `${e.title}${e.shots ? ` · ${num(e.shots)} shots` : ''}${e.note ? `\n${e.note}` : ''}`;
      const hh = doc.heightOfString(text, { width: W - 100 }) + 8;
      if (y + hh > doc.page.height - 70) {
        doc.addPage();
        y = 48;
      }
      doc.font(F.body).fontSize(8.5).fillColor(C.muted).text(day(e.createdAt), L, y, { width: 90 });
      doc
        .font(F.body)
        .fontSize(9)
        .fillColor(C.body)
        .text(text, L + 100, y, { width: W - 100 });
      y += hh;
      doc
        .moveTo(L, y - 3)
        .lineTo(L + W, y - 3)
        .lineWidth(0.4)
        .strokeColor(C.border)
        .stroke();
    }
    if (t.photos.length) {
      doc
        .font(F.body)
        .fontSize(8.5)
        .fillColor(C.muted)
        .text(`${t.photos.length} photo${t.photos.length === 1 ? '' : 's'} in the online passport.`, L, y + 6);
    }

    const pages = doc.bufferedPageRange();
    for (let i = 0; i < pages.count; i++) {
      doc.switchToPage(i);
      // The footer sits below the bottom margin; without this pdfkit would start a new page.
      const bottom = doc.page.margins.bottom;
      doc.page.margins.bottom = 0;
      doc
        .font(F.body)
        .fontSize(7.5)
        .fillColor(C.hint)
        .text(`${t.reference} · page ${i + 1} of ${pages.count} · cadletedesigns.com`, L, doc.page.height - 40, {
          width: W,
          align: 'center',
          lineBreak: false,
        });
      doc.page.margins.bottom = bottom;
    }
    doc.end();
  });
}
