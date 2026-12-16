import { describe, expect, it } from 'vitest';

import { parseTicketText } from '../../domain/ticketParse';
import { pdfText } from '../pdfText';

// Node's own modules, typed by hand: the app's types are React Native's.
const { readFileSync } = require('fs') as { readFileSync: (path: string) => Uint8Array };
const fixture = (name: string) => new Uint8Array(readFileSync(`${__dirname}/fixtures/${name}`));
declare const __dirname: string;
const today = new Date('2026-11-26T10:00:00Z');

describe('PDF tickets', () => {
  it('reads a PDF made by a browser: embedded fonts, compressed, a table', () => {
    const pages = pdfText(fixture('chrome-ticket.pdf'));
    expect(pages[0]).toContain('6E 2008 Udaipur (UDR) 06 Dec 2026, 08:55 Delhi (DEL) T2 06 Dec 2026, 10:25');
    const d = parseTicketText(pages, today);
    expect(d.flightNumber).toBe('6E2008');
    expect(d.departure).toBe('2026-12-06T08:55');
  });

  it('reads a PDF with standard fonts and ASCII85 streams', () => {
    const pages = pdfText(fixture('helvetica-ticket.pdf'));
    // One row of labels over one row of values: each value goes next to its label.
    expect(pages).toEqual(['Akasa Air E-Ticket\nFlight QP 1111\nFrom Mumbai (BOM) T2\nDeparture 06 Dec 2026 07:00\nTo Delhi (DEL) T1']);
    const d = parseTicketText(pages, today);
    expect(d.flightNumber).toBe('QP1111');
    expect(d.departure).toBe('2026-12-06T07:00');
  });

  it('finds the end of a stream whose length is a reference, and reads wrapped hex', () => {
    const content = 'BT /F1 10 Tf 40 700 Td (QP 1111 06 Dec 2026 07:00) Tj ET';
    const hex = [...content].map((c) => c.charCodeAt(0).toString(16).padStart(2, '0')).join('');
    const wrapped = hex.replace(/(.{40})/g, '$1\n');
    const pdf = (stream: string, length: string, filter = '') =>
      new Uint8Array(
        [
          ...`%PDF-1.4\n1 0 obj << /Type /Page /Resources << /Font << /F1 2 0 R >> >> /Contents 3 0 R >> endobj\n`,
          ...`2 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj\n`,
          ...`3 0 obj << /Length ${length}${filter} >>\nstream\n${stream}\nendstream\nendobj\n`,
          ...`4 0 obj ${stream.length} endobj\n%%EOF`,
        ].map((c) => c.charCodeAt(0)),
      );
    expect(pdfText(pdf(content, '4 0 R'))).toEqual(['QP 1111 06 Dec 2026 07:00']);
    expect(pdfText(pdf(`${wrapped}>`, String(wrapped.length + 1), ' /Filter /ASCIIHexDecode'))).toEqual(['QP 1111 06 Dec 2026 07:00']);
  });

  it('finds nothing in something that is not a PDF', () => {
    expect(pdfText(new Uint8Array([1, 2, 3]))).toEqual([]);
  });

  it('puts each value under a label next to it, as on a boarding pass', () => {
    // Made-up passenger, laid out like an Akasa boarding pass.
    const at = (x: number, y: number, t: string) => `BT /F1 9 Tf ${x} ${y} Td (${t}) Tj ET`;
    const content = [
      at(40, 760, 'DOE / JANE PNR: ABC123'),
      at(40, 740, 'From: Mumbai \\(Terminal 2\\)'),
      at(40, 728, 'To: Delhi \\(Terminal 1\\)'),
      at(40, 710, 'Flight'),
      at(110, 710, 'Gate'),
      at(160, 710, 'Seat'),
      at(210, 710, 'Boarding Time'),
      at(300, 710, 'Boarding Zone'),
      at(40, 698, 'QP1111'),
      at(110, 698, '--'),
      at(160, 698, '11D'),
      at(210, 698, '06:15'),
      at(300, 698, '2'),
      at(40, 676, 'Date: 06 Dec 2026'),
    ].join('\n');
    const pdf = new Uint8Array(
      [
        ...`%PDF-1.4\n1 0 obj << /Type /Page /Resources << /Font << /F1 2 0 R >> >> /Contents 3 0 R >> endobj\n`,
        ...`2 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj\n`,
        ...`3 0 obj << /Length ${content.length} >>\nstream\n${content}\nendstream\nendobj\n%%EOF`,
      ].map((c) => c.charCodeAt(0)),
    );
    const pages = pdfText(pdf);
    expect(pages[0]).toContain('Boarding Time 06:15');
    expect(pages[0]).toContain('Flight QP1111');
    // With no departure time printed, the boarding time is not taken as one.
    expect(parseTicketText(pages, today).departure).toBeUndefined();
  });
});
