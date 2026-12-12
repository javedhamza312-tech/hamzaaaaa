/**
 * Urdu (and other Arabic-script) text in PDFs. jsPDF's built-in fonts only draw Latin letters and it cannot join
 * Urdu letters, so those lines are drawn by the browser (which shapes them and orders mixed Urdu / English /
 * numbers correctly) and placed as pictures. Uses the device's own fonts: nothing to download, works offline.
 * Text without Arabic letters goes to jsPDF exactly as before.
 */
import type jsPDF from 'jspdf';

const ARABIC = /[؀-ۿݐ-ݿࢠ-ࣿﭐ-﷿ﹰ-ﻼ]/;
/** Right-to-left mark: keeps the direction of an Urdu paragraph on each of its wrapped lines. */
const RLM = '‏';
const FONTS = '"Noto Naskh Arabic", "Noto Sans Arabic", "Geeza Pro", "Segoe UI", Tahoma, Arial, sans-serif';
/** Picture pixels per PDF point (about 430 dots per inch). */
const SCALE = 6;
const PAD = 4;

export const hasUrdu = (text: string) => ARABIC.test(text);
const needsPicture = (text: string) => ARABIC.test(text) || text.includes(RLM);

/** The first letter with a direction decides the direction of the whole paragraph. */
export function isRightToLeft(text: string): boolean {
  if (text.startsWith(RLM)) return true;
  const first = /[\p{L}]/u.exec(text)?.[0];
  return !!first && ARABIC.test(first);
}

interface Options {
  align?: string;
  maxWidth?: number;
  baseline?: string;
}

export function withUrduText(doc: jsPDF): jsPDF {
  const canvas = typeof document === 'undefined' ? null : document.createElement('canvas');
  const ctx = canvas?.getContext('2d');
  if (!canvas || !ctx) return doc;

  const api = doc as any;
  const original = {
    text: api.text,
    split: api.splitTextToSize,
    unitWidth: api.getStringUnitWidth,
    textWidth: api.getTextWidth,
  };

  const fontAt = (px: number) => `${String(doc.getFont().fontStyle).includes('bold') ? 'bold ' : ''}${px}px ${FONTS}`;
  /** Width in multiples of the font size, as jsPDF counts it. */
  const urduUnits = (text: string) => {
    ctx.font = fontAt(100);
    ctx.direction = isRightToLeft(text) ? 'rtl' : 'ltr';
    return ctx.measureText(text).width / 100;
  };
  const widthOf = (text: string, fontSize: number) =>
    (needsPicture(text) ? urduUnits(text) * fontSize : original.unitWidth.call(doc, text) * fontSize) /
    doc.internal.scaleFactor;

  const wrap = (text: string, max: number, fontSize: number, options?: unknown): string[] =>
    text.split(/\r\n|\r|\n/).flatMap((paragraph) => {
      if (!needsPicture(paragraph)) return original.split.call(doc, paragraph, max, options) as string[];
      const mark = isRightToLeft(paragraph) && !paragraph.startsWith(RLM) ? RLM : '';
      const lines: string[] = [];
      let line = '';
      const fits = (value: string) => widthOf(mark + value, fontSize) <= max;
      for (const word of paragraph.split(' ')) {
        const joined = line ? `${line} ${word}` : word;
        if (fits(joined)) {
          line = joined;
          continue;
        }
        if (line) lines.push(mark + line);
        line = word;
        // A single word wider than the space is cut.
        while (line.length > 1 && !fits(line)) {
          let end = line.length - 1;
          while (end > 1 && !fits(line.slice(0, end))) end -= 1;
          lines.push(mark + line.slice(0, end));
          line = line.slice(end);
        }
      }
      lines.push(mark + line);
      return lines;
    });

  const draw = (text: string, x: number, y: number, options: Options) => {
    const fontSize = doc.getFontSize();
    const px = fontSize * SCALE;
    const direction = isRightToLeft(text) ? 'rtl' : 'ltr';
    const prepare = () => {
      ctx.font = fontAt(px);
      ctx.direction = direction;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';
    };
    prepare();
    const size = ctx.measureText(text);
    const left = Math.max(0, size.actualBoundingBoxLeft || 0);
    const right = Math.max(size.width, size.actualBoundingBoxRight || 0);
    const ascent = Math.max(px * 0.8, size.actualBoundingBoxAscent || 0);
    const descent = Math.max(px * 0.3, size.actualBoundingBoxDescent || 0);
    canvas.width = Math.ceil(left + right) + PAD * 2;
    canvas.height = Math.ceil(ascent + descent) + PAD * 2;
    // Resizing a canvas clears its settings.
    prepare();
    ctx.fillStyle = doc.getTextColor();
    ctx.fillText(text, PAD + left, PAD + ascent);

    /** Page units per picture pixel. */
    const unit = 1 / (SCALE * doc.internal.scaleFactor);
    const width = widthOf(text, fontSize);
    const start = options.align === 'right' ? x - width : options.align === 'center' ? x - width / 2 : x;
    const drop = options.baseline === 'top' ? (fontSize * 0.8) / doc.internal.scaleFactor : 0;
    doc.addImage(
      canvas.toDataURL('image/png'),
      'PNG',
      start - (PAD + left) * unit,
      y + drop - (PAD + ascent) * unit,
      canvas.width * unit,
      canvas.height * unit,
      undefined,
      'FAST'
    );
  };

  api.getStringUnitWidth = (text: string, ...rest: unknown[]) =>
    typeof text === 'string' && needsPicture(text) ? urduUnits(text) : original.unitWidth.call(doc, text, ...rest);

  api.getTextWidth = (text: string) =>
    typeof text === 'string' && needsPicture(text) ? widthOf(text, doc.getFontSize()) : original.textWidth.call(doc, text);

  api.splitTextToSize = (text: string | string[], max: number, options?: { fontSize?: number }) => {
    const parts = Array.isArray(text) ? text : [String(text)];
    if (!parts.some(needsPicture)) return original.split.call(doc, text, max, options);
    return parts.flatMap((part) => wrap(part, max, options?.fontSize || doc.getFontSize(), options));
  };

  api.text = (...args: any[]) => {
    const [text, x, y, options] = args;
    const parts: string[] = Array.isArray(text) ? text.map(String) : [String(text)];
    if (typeof x !== 'number' || !parts.some(needsPicture)) return original.text.apply(doc, args);
    const settings: Options = options && typeof options === 'object' ? options : {};
    const fontSize = doc.getFontSize();
    const lines = settings.maxWidth
      ? parts.flatMap((part) => wrap(part, settings.maxWidth as number, fontSize))
      : parts.flatMap((part) => part.split(/\r\n|\r|\n/));
    // Wrapped paragraphs get a little more room: Urdu letters reach higher and lower than Latin ones.
    const factor = settings.maxWidth ? Math.max(1.35, doc.getLineHeightFactor()) : doc.getLineHeightFactor();
    const lineHeight = (fontSize * factor) / doc.internal.scaleFactor;
    // A left-placed Urdu paragraph of several lines is lined up on its right edge, as Urdu is read.
    const block =
      (!settings.align || settings.align === 'left') && lines.length > 1 && lines.every(isRightToLeft)
        ? Math.max(...lines.map((line) => widthOf(line, fontSize)))
        : 0;
    lines.forEach((line, index) => {
      const top = y + index * lineHeight;
      const left = block ? x + block - widthOf(line, fontSize) : x;
      if (needsPicture(line)) draw(line, left, top, settings);
      else original.text.call(doc, line, left, top, { ...settings, maxWidth: undefined });
    });
    return doc;
  };

  return doc;
}
