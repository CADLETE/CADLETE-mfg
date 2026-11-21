import PDFDocument from 'pdfkit';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { existsSync } from 'node:fs';
import type { Quote, QuoteVersion, QuoteLineItem } from '../generated/prisma/client';

const here = path.dirname(fileURLToPath(import.meta.url));
function asset(name: string) {
  for (const dir of [path.join(here, '../../assets/fonts'), path.join(here, '../assets/fonts'), path.join(process.cwd(), 'assets/fonts')]) {
    const p = path.join(dir, name);
    if (existsSync(p)) return p;
  }
  return null;
}

const COMPANY = {
  name: 'CADLETE Designs',
  lines: [
    'A-106, Sun South Street, South Bopal',
    'Ahmedabad 380058, Gujarat, India',
    'info@cadletedesigns.com · +91 83202 11773',
    'cadletedesigns.com',
  ],
};

// Brand palette (PDFs cannot read CSS variables; values mirror src/styles/global.css).
const C = { black: '#111111', red: '#E8251A', body: '#333333', muted: '#555555', hint: '#888888', border: '#E8E8E8', surface: '#F5F5F5' };

const money = (v: { toString(): string } | number, currency: string) =>
  `${currency} ${new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(v.toString()))}`;
const day = (d: Date) => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

export type PdfInput = {
  quote: Quote;
  version: QuoteVersion & { lineItems: QuoteLineItem[] };
  customer: { name?: string; company?: string; email?: string; country?: string } | null;
  requestReference: string | null;
  approveUrl: string;
};

export function renderQuotePdf(input: PdfInput): Promise<Buffer> {
  const { quote, version: v } = input;
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      margins: { top: 48, bottom: 64, left: 48, right: 48 },
      bufferPages: true,
      info: { Title: `Quotation ${quote.reference}`, Author: 'CADLETE Designs' },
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

    // Header: wordmark + document title
    doc
      .font(F.heavy)
      .fontSize(20)
      .fillColor(C.black)
      .text('CADLETE', L, 48, { continued: true, characterSpacing: 0.8 })
      .fillColor(C.red)
      .text(' DESIGNS');
    doc.font(F.body).fontSize(8.5).fillColor(C.muted);
    COMPANY.lines.forEach((l, i) => doc.text(l, L, 76 + i * 11));
    const kindLabel = v.kind === 'PRELIMINARY_ESTIMATE' ? 'PRELIMINARY ESTIMATE' : 'QUOTATION';
    doc.font(F.semi).fontSize(9).fillColor(C.red).text(kindLabel, L, 48, { width: W, align: 'right', characterSpacing: 1.4 });
    doc.font(F.heavy).fontSize(18).fillColor(C.black).text(quote.reference, L, 62, { width: W, align: 'right' });
    doc.font(F.body).fontSize(8.5).fillColor(C.muted);
    const meta = [
      `Version ${v.version}`,
      `Issued ${day(v.issuedAt ?? v.createdAt)}`,
      `Valid until ${day(v.validUntil)}`,
      ...(input.requestReference ? [`Request ${input.requestReference}`] : []),
    ];
    meta.forEach((m, i) => doc.text(m, L, 86 + i * 11, { width: W, align: 'right' }));

    let y = 150;
    doc
      .moveTo(L, y)
      .lineTo(L + W, y)
      .lineWidth(0.6)
      .strokeColor(C.border)
      .stroke();
    y += 14;
    doc.font(F.semi).fontSize(8).fillColor(C.hint).text('PREPARED FOR', L, y, { characterSpacing: 1 });
    const cust = input.customer ?? {};
    doc
      .font(F.semi)
      .fontSize(11)
      .fillColor(C.black)
      .text(cust.company || cust.name || 'Customer', L, y + 12);
    doc
      .font(F.body)
      .fontSize(9)
      .fillColor(C.body)
      .text([cust.company ? cust.name : null, cust.email, cust.country].filter(Boolean).join(' · '), L, y + 28);
    if (v.leadTimeDays) {
      doc.font(F.semi).fontSize(8).fillColor(C.hint).text('PRODUCTION TIME', L, y, { width: W, align: 'right', characterSpacing: 1 });
      doc
        .font(F.semi)
        .fontSize(11)
        .fillColor(C.black)
        .text(`${v.leadTimeDays} working days`, L, y + 12, { width: W, align: 'right' });
    }
    y += 56;

    // Line items
    const cols = { n: L, desc: L + 22, qty: L + W - 190, unit: L + W - 130, amt: L + W - 70 };
    const header = (yy: number) => {
      doc.rect(L, yy, W, 20).fill(C.surface);
      doc.font(F.semi).fontSize(8).fillColor(C.muted);
      doc.text('#', cols.n + 6, yy + 6);
      doc.text('DESCRIPTION', cols.desc, yy + 6, { characterSpacing: 0.6 });
      doc.text('QTY', cols.qty, yy + 6, { width: 50, align: 'right' });
      doc.text('UNIT PRICE', cols.unit - 10, yy + 6, { width: 70, align: 'right' });
      doc.text('AMOUNT', cols.amt, yy + 6, { width: 70, align: 'right' });
      return yy + 26;
    };
    y = header(y);
    v.lineItems.forEach((l, i) => {
      // The description keeps the spec order chosen at pricing time (JSONB does not preserve key order).
      const specs =
        l.description ??
        (l.specs && typeof l.specs === 'object'
          ? Object.entries(l.specs as Record<string, string>)
              .map(([k, val]) => `${k}: ${val}`)
              .join(' · ')
          : '');
      const descWidth = cols.qty - cols.desc - 12;
      const h =
        Math.max(
          doc.font(F.semi).fontSize(9.5).heightOfString(l.title, { width: descWidth }) +
            (specs ? doc.font(F.body).fontSize(8).heightOfString(specs, { width: descWidth }) + 3 : 0),
          14,
        ) + 10;
      if (y + h > doc.page.height - 200) {
        doc.addPage();
        y = header(56);
      }
      const isDiscount = l.kind === 'DISCOUNT';
      doc
        .font(F.body)
        .fontSize(9)
        .fillColor(C.hint)
        .text(String(i + 1), cols.n + 6, y);
      doc.font(F.semi).fontSize(9.5).fillColor(C.black).text(l.title, cols.desc, y, { width: descWidth });
      if (specs)
        doc
          .font(F.body)
          .fontSize(8)
          .fillColor(C.muted)
          .text(specs, cols.desc, doc.y + 2, { width: descWidth });
      doc.font(F.body).fontSize(9).fillColor(C.body);
      doc.text(Number(l.quantity.toString()).toLocaleString('en-IN'), cols.qty, y, { width: 50, align: 'right' });
      doc.text(money(l.unitPrice, '').trim(), cols.unit - 10, y, { width: 70, align: 'right' });
      doc.text(`${isDiscount ? '-' : ''}${money(l.total, '').trim()}`, cols.amt, y, { width: 70, align: 'right' });
      y += h;
      doc
        .moveTo(L, y - 4)
        .lineTo(L + W, y - 4)
        .lineWidth(0.5)
        .strokeColor(C.border)
        .stroke();
    });

    // Totals
    y += 6;
    const row = (label: string, value: string, strong = false) => {
      doc
        .font(strong ? F.heavy : F.body)
        .fontSize(strong ? 12 : 9.5)
        .fillColor(strong ? C.black : C.body);
      doc.text(label, L + W - 260, y, { width: 150, align: 'right' });
      doc.text(value, L + W - 100, y, { width: 100, align: 'right' });
      y += strong ? 20 : 15;
    };
    row('Subtotal', money(v.subtotal, v.currency));
    if (Number(v.discountTotal) > 0) row('Discount', `- ${money(v.discountTotal, v.currency)}`);
    if (Number(v.shippingTotal) > 0) row('Shipping', money(v.shippingTotal, v.currency));
    const tax = (v.calculation as any)?.tax ?? (v.calculation as any)?.outcome?.tax;
    if (Number(v.taxTotal) > 0) row(tax?.label ? `${tax.label} (${tax.ratePct}%)` : 'Tax', money(v.taxTotal, v.currency));
    doc
      .moveTo(L + W - 260, y)
      .lineTo(L + W, y)
      .lineWidth(0.8)
      .strokeColor(C.black)
      .stroke();
    y += 8;
    if (v.kind === 'PRELIMINARY_ESTIMATE') row('Estimated total', money(v.grandTotal, v.currency), true);
    else row('Total', money(v.grandTotal, v.currency), true);

    const section = (title: string, items: string[]) => {
      if (!items.length) return;
      if (y > doc.page.height - 160) {
        doc.addPage();
        y = 56;
      }
      y += 10;
      doc.font(F.semi).fontSize(8).fillColor(C.red).text(title.toUpperCase(), L, y, { characterSpacing: 1.2 });
      y = doc.y + 4;
      doc.font(F.body).fontSize(8.5).fillColor(C.body);
      for (const it of items) {
        doc.text(`•  ${it}`, L, y, { width: W });
        y = doc.y + 3;
      }
    };
    if (v.kind === 'PRELIMINARY_ESTIMATE')
      section('Important', [
        'This is a preliminary estimate, not a binding offer. An engineer will confirm the final price after reviewing your files.',
      ]);
    if ((v.calculation as any)?.outcome?.isDemoPricing)
      section('Test document', ['Generated from demonstration pricing data. These are not CADLETE prices.']);
    section('Assumptions', v.assumptions);
    section('Not included', v.exclusions);
    section(
      'Terms',
      [v.terms, v.customerNotes].filter((x): x is string => !!x),
    );
    section('How to accept', [`Review and approve this quotation online: ${input.approveUrl}`]);

    // Footer on every page
    const range = doc.bufferedPageRange();
    for (let i = range.start; i < range.start + range.count; i++) {
      doc.switchToPage(i);
      // Drawing inside the bottom margin would make PDFKit start a new page.
      const bottom = doc.page.margins.bottom;
      doc.page.margins.bottom = 0;
      doc.font(F.body).fontSize(7.5).fillColor(C.hint);
      doc.text(`Confidential. Prepared by CADLETE Designs for ${cust.company || cust.name || 'the customer'}.`, L, doc.page.height - 40, {
        width: W / 1.5,
        lineBreak: false,
      });
      doc.text(`${quote.reference} · Page ${i - range.start + 1} of ${range.count}`, L, doc.page.height - 40, {
        width: W,
        align: 'right',
        lineBreak: false,
      });
      doc.page.margins.bottom = bottom;
    }
    doc.end();
  });
}
