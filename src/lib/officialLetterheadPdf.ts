import { jsPDF } from 'jspdf';
import {
  buildFormattedStageALetter,
  formatDateDot,
  FormattedStageALetterModel,
  runStageABinarySearchFit,
  STAGE_A_OVERFLOW_MESSAGE,
  StageADataInput,
  StageAEntryInput,
  StageAFitTierSpec,
  StageASmeInput,
  StageAValidationError,
  TextSegment,
} from '@/lib/stageALetterFormatter';
import {
  OFFICIAL_LETTERHEAD_ASSETS,
  OFFICIAL_LETTERHEAD_TEXT,
} from '@/components/OfficialLetterhead';

export interface LetterheadPdfAssetPack {
  nimiLogo?: string | null;
  govEmblem?: string | null;
  skillIndiaLogo?: string | null;
  itiLogo?: string | null;
  dgtLogo?: string | null;
  headerTextStrip?: string | null;
  footerTextStrip?: string | null;
  arimoRegular?: string | null;
  arimoBold?: string | null;
  tinosRegular?: string | null;
  tinosBold?: string | null;
}

const BLUE_RGB: [number, number, number] = [40, 39, 126]; // #28277E
const BLACK_RGB: [number, number, number] = [0, 0, 0];

const A4_WIDTH_MM = 210;
const PAGE_MARGIN_X_MM = 15.24;
const CONTENT_WIDTH_MM = A4_WIDTH_MM - PAGE_MARGIN_X_MM * 2; // 179.52mm
const HEADER_RULE_Y_MM = 56.8;
const STAGE_A_START_Y_MM = 62.0; // ~2.6mm clear gap below blue header rule (1 blank line removed)
const BODY_START_Y_MM = 65.4;
const FOOTER_RULE_Y_MM = 263.8;
const BODY_MAX_Y_MM = 259.5;

async function fetchAsBase64String(url: string): Promise<string | null> {
  const dataUri = await fetchAsDataUri(url);
  if (!dataUri) return null;
  const commaIdx = dataUri.indexOf(',');
  return commaIdx >= 0 ? dataUri.slice(commaIdx + 1) : dataUri;
}

function registerUnicodeFontFamily(
  doc: jsPDF,
  familyName: string,
  vfsPrefix: string,
  regularBase64?: string | null,
  boldBase64?: string | null
): boolean {
  if (!regularBase64 || !boldBase64) return false;
  try {
    const regName = `${vfsPrefix}-Regular.ttf`;
    const boldName = `${vfsPrefix}-Bold.ttf`;
    doc.addFileToVFS(regName, regularBase64);
    doc.addFont(regName, familyName, 'normal', 'Identity-H');
    doc.addFileToVFS(boldName, boldBase64);
    doc.addFont(boldName, familyName, 'bold', 'Identity-H');
    return true;
  } catch {
    return false;
  }
}

async function fetchAsDataUri(url: string): Promise<string | null> {
  if (typeof window === 'undefined' || typeof fetch === 'undefined') return null;
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const blob = await res.blob();
    return await new Promise<string | null>((resolve) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(typeof reader.result === 'string' ? reader.result : null);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
}

function renderTextBannerToDataUri(
  widthPx: number,
  heightPx: number,
  drawFn: (ctx: CanvasRenderingContext2D) => void
): string | null {
  if (typeof document === 'undefined') return null;
  try {
    const scale = 5; // High-DPI (~480-600 DPI) transparent canvas strip for Devanagari text
    const canvas = document.createElement('canvas');
    canvas.width = widthPx * scale;
    canvas.height = heightPx * scale;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.scale(scale, scale);
    ctx.clearRect(0, 0, widthPx, heightPx);
    ctx.fillStyle = '#28277E';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    drawFn(ctx);
    return canvas.toDataURL('image/png');
  } catch {
    return null;
  }
}

export async function loadBrowserLetterheadPdfAssets(): Promise<LetterheadPdfAssetPack> {
  const [
    nimiLogo,
    govEmblem,
    skillIndiaLogo,
    itiLogo,
    dgtLogo,
    bundledHeaderStrip,
    bundledFooterStrip,
    arimoRegular,
    arimoBold,
    tinosRegular,
    tinosBold,
  ] = await Promise.all([
    fetchAsDataUri(OFFICIAL_LETTERHEAD_ASSETS.nimiLogo),
    fetchAsDataUri(OFFICIAL_LETTERHEAD_ASSETS.govEmblem),
    fetchAsDataUri(OFFICIAL_LETTERHEAD_ASSETS.skillIndiaLogo),
    fetchAsDataUri(OFFICIAL_LETTERHEAD_ASSETS.itiLogo),
    fetchAsDataUri(OFFICIAL_LETTERHEAD_ASSETS.dgtLogo),
    fetchAsDataUri('/letterhead/header-text-bilingual.png'),
    fetchAsDataUri('/letterhead/footer-text-bilingual.png'),
    fetchAsBase64String('/fonts/Arimo-Regular.ttf'),
    fetchAsBase64String('/fonts/Arimo-Bold.ttf'),
    fetchAsBase64String('/fonts/Tinos-Regular.ttf'),
    fetchAsBase64String('/fonts/Tinos-Bold.ttf'),
  ]);

  const headerTextStrip =
    bundledHeaderStrip ||
    renderTextBannerToDataUri(640, 108, (ctx) => {
      const cx = 320;
      ctx.font = 'bold 22px "Nirmala UI", "Noto Sans Devanagari", Arial, sans-serif';
      ctx.fillText(OFFICIAL_LETTERHEAD_TEXT.headerHindiName, cx, 2);

      ctx.font = 'bold 16.5px Arial, sans-serif';
      ctx.fillText(OFFICIAL_LETTERHEAD_TEXT.headerEnglishName, cx, 32);

      ctx.font = 'bold 14.2px "Nirmala UI", "Noto Sans Devanagari", Arial, sans-serif';
      ctx.fillText(
        `${OFFICIAL_LETTERHEAD_TEXT.headerAutonomousHindi}${OFFICIAL_LETTERHEAD_TEXT.headerAutonomousEnglish}`,
        cx,
        52
      );
      ctx.fillText(
        `${OFFICIAL_LETTERHEAD_TEXT.headerMinistryHindi}${OFFICIAL_LETTERHEAD_TEXT.headerMinistryEnglish}`,
        cx,
        70
      );
      ctx.fillText(
        `${OFFICIAL_LETTERHEAD_TEXT.headerGovHindi}${OFFICIAL_LETTERHEAD_TEXT.headerGovEnglish}`,
        cx,
        88
      );
    });

  const footerTextStrip =
    bundledFooterStrip ||
    renderTextBannerToDataUri(500, 72, (ctx) => {
      const cx = 250;
      ctx.font = 'bold 12.2px "Nirmala UI", "Noto Sans Devanagari", Arial, sans-serif';
      ctx.fillText(OFFICIAL_LETTERHEAD_TEXT.footerHindiAddress, cx, 2);

      ctx.font = 'bold 12.2px Arial, sans-serif';
      ctx.fillText(OFFICIAL_LETTERHEAD_TEXT.footerEnglishAddress, cx, 19);

      ctx.font = 'bold 12.2px "Nirmala UI", "Noto Sans Devanagari", Arial, sans-serif';
      ctx.fillText(
        `${OFFICIAL_LETTERHEAD_TEXT.footerOfficeHindi}${OFFICIAL_LETTERHEAD_TEXT.footerOfficeEnglish}`,
        cx,
        36
      );
      ctx.fillText(
        `${OFFICIAL_LETTERHEAD_TEXT.footerDirectorHindi}${OFFICIAL_LETTERHEAD_TEXT.footerDirectorEnglish} ${OFFICIAL_LETTERHEAD_TEXT.footerEmailHindi}${OFFICIAL_LETTERHEAD_TEXT.footerEmailEnglish}`,
        cx,
        53
      );
    });

  return {
    nimiLogo,
    govEmblem,
    skillIndiaLogo,
    itiLogo,
    dgtLogo,
    headerTextStrip,
    footerTextStrip,
    arimoRegular,
    arimoBold,
    tinosRegular,
    tinosBold,
  };
}

export function toPdfSafeText(input: unknown, preserveUnicode = false): string {
  if (input === null || input === undefined) return '';
  const base = String(input)
    .replace(/\u00A0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (preserveUnicode) return base;
  return base
    .replace(/₹/g, 'Rs. ')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\u2022/g, '*');
}

export function drawOfficialPdfHeader(doc: jsPDF, assets: LetterheadPdfAssetPack): void {
  // Center Bilingual Institution Text drawn before side logos so transparent box never covers logos
  if (assets.headerTextStrip) {
    doc.addImage(assets.headerTextStrip, 'PNG', 15.0, 26.2, 179.9, 29.6);
  } else {
    doc.setTextColor(...BLUE_RGB);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12.5);
    doc.text(OFFICIAL_LETTERHEAD_TEXT.headerEnglishName, A4_WIDTH_MM / 2, 34.0, { align: 'center' });
    doc.setFontSize(10);
    doc.text(OFFICIAL_LETTERHEAD_TEXT.headerAutonomousEnglish, A4_WIDTH_MM / 2, 39.2, { align: 'center' });
    doc.text(OFFICIAL_LETTERHEAD_TEXT.headerMinistryEnglish, A4_WIDTH_MM / 2, 44.2, { align: 'center' });
    doc.text(OFFICIAL_LETTERHEAD_TEXT.headerGovEnglish, A4_WIDTH_MM / 2, 49.2, { align: 'center' });
  }

  // Left: NIMI Logo
  if (assets.nimiLogo) {
    doc.addImage(assets.nimiLogo, 'PNG', 7.3, 16.5, 34.1, 13.0);
  }
  // Center Top: National Emblem
  if (assets.govEmblem) {
    doc.addImage(assets.govEmblem, 'PNG', 97.4, 7.2, 15.2, 18.6);
  }
  // Right: Skill India Logo
  if (assets.skillIndiaLogo) {
    doc.addImage(assets.skillIndiaLogo, 'PNG', 172.0, 12.4, 26.4, 20.8);
  }

  // Horizontal blue rule
  doc.setDrawColor(...BLUE_RGB);
  doc.setLineWidth(0.5);
  doc.line(PAGE_MARGIN_X_MM, HEADER_RULE_Y_MM, A4_WIDTH_MM - PAGE_MARGIN_X_MM, HEADER_RULE_Y_MM);
}

export function drawOfficialPdfFooter(doc: jsPDF, assets: LetterheadPdfAssetPack): void {
  // Horizontal blue rule
  doc.setDrawColor(...BLUE_RGB);
  doc.setLineWidth(0.45);
  doc.line(PAGE_MARGIN_X_MM, FOOTER_RULE_Y_MM, A4_WIDTH_MM - PAGE_MARGIN_X_MM, FOOTER_RULE_Y_MM);

  // Center Bilingual Address
  if (assets.footerTextStrip) {
    doc.addImage(assets.footerTextStrip, 'PNG', 33.5, 268.0, 143.0, 18.5);
  } else {
    doc.setTextColor(...BLUE_RGB);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.text(OFFICIAL_LETTERHEAD_TEXT.footerEnglishAddress, A4_WIDTH_MM / 2, 273.5, { align: 'center' });
    doc.text(OFFICIAL_LETTERHEAD_TEXT.footerOfficeEnglish, A4_WIDTH_MM / 2, 278.0, { align: 'center' });
    doc.text(
      `${OFFICIAL_LETTERHEAD_TEXT.footerDirectorEnglish} ${OFFICIAL_LETTERHEAD_TEXT.footerEmailEnglish}`,
      A4_WIDTH_MM / 2,
      282.5,
      { align: 'center' }
    );
  }

  // Left: ITI Logo
  if (assets.itiLogo) {
    doc.addImage(assets.itiLogo, 'PNG', 7.4, 271.5, 27.2, 14.3);
  }
  // Right: DGT Logo
  if (assets.dgtLogo) {
    doc.addImage(assets.dgtLogo, 'PNG', 175.4, 269.0, 26.2, 19.6);
  }
}

interface WordToken {
  text: string;
  bold: boolean;
  width: number;
}

function layoutMixedLines(
  doc: jsPDF,
  segments: TextSegment[],
  maxWidthMm: number,
  fontFamily: string,
  fontSizePt: number,
  preserveUnicode = false
): WordToken[][] {
  doc.setFontSize(fontSizePt);
  const rawTokens: Array<{ text: string; bold: boolean; joinPrev: boolean }> = [];

  segments.forEach((seg, segIdx) => {
    const raw = seg.text.replace(/\u00A0/g, ' ');
    const cleaned = preserveUnicode
      ? raw
      : raw
          .replace(/₹/g, 'Rs. ')
          .replace(/[\u2013\u2014]/g, '-')
          .replace(/[\u2018\u2019]/g, "'")
          .replace(/[\u201C\u201D]/g, '"');
    if (!cleaned) return;

    const leadingSpace = /^\s/.test(cleaned);
    const prevEndsWithSpace = segIdx > 0 && /\s$/.test(segments[segIdx - 1].text || '');
    const words = cleaned.trim().split(/\s+/).filter(Boolean);

    words.forEach((w, wIdx) => {
      const joinPrev = segIdx > 0 && wIdx === 0 && !leadingSpace && !prevEndsWithSpace;
      rawTokens.push({ text: w, bold: Boolean(seg.bold), joinPrev });
    });
  });

  // Use true TTF space width for embedded Unicode fonts; keep WinAnsi safety floor only for standard Type1 fonts
  doc.setFont(fontFamily, 'normal');
  const spaceW = preserveUnicode ? doc.getTextWidth(' ') : Math.max(doc.getTextWidth(' '), fontSizePt * 0.13);

  // Build word-groups that cannot wrap apart when joinPrev is true
  const groups: WordToken[][] = [];
  for (const rt of rawTokens) {
    doc.setFont(fontFamily, rt.bold ? 'bold' : 'normal');
    const measuredW = doc.getTextWidth(rt.text);
    const tok: WordToken = { text: rt.text, bold: rt.bold, width: measuredW };
    if (rt.joinPrev && groups.length > 0) {
      groups[groups.length - 1].push(tok);
    } else {
      groups.push([tok]);
    }
  }

  const lines: WordToken[][] = [];
  let currentLineGroups: WordToken[][] = [];
  let currentWidth = 0;

  for (const grp of groups) {
    const grpWidth = grp.reduce((s, t) => s + t.width, 0);
    const gap = currentLineGroups.length > 0 ? spaceW : 0;
    if (currentLineGroups.length > 0 && currentWidth + gap + grpWidth > maxWidthMm) {
      lines.push(currentLineGroups.flatMap((g, gi) => (gi > 0 ? [{ text: ' ', bold: false, width: spaceW }, ...g] : g)));
      currentLineGroups = [grp];
      currentWidth = grpWidth;
    } else {
      currentLineGroups.push(grp);
      currentWidth += gap + grpWidth;
    }
  }

  if (currentLineGroups.length > 0) {
    lines.push(currentLineGroups.flatMap((g, gi) => (gi > 0 ? [{ text: ' ', bold: false, width: spaceW }, ...g] : g)));
  }

  return lines;
}

class PdfFlowCursor {
  public y: number;
  constructor(
    public readonly doc: jsPDF,
    private readonly assets: LetterheadPdfAssetPack,
    options?: {
      startY?: number;
      disablePageBreak?: boolean;
      skipDecoration?: boolean;
    }
  ) {
    this.y = options?.startY ?? BODY_START_Y_MM;
    this.disablePageBreak = Boolean(options?.disablePageBreak);
    if (!options?.skipDecoration) {
      drawOfficialPdfHeader(doc, assets);
      drawOfficialPdfFooter(doc, assets);
    }
  }

  private readonly disablePageBreak: boolean;

  public ensureSpace(neededMm: number): void {
    if (this.disablePageBreak) return;
    if (this.y + neededMm > BODY_MAX_Y_MM) {
      this.doc.addPage();
      drawOfficialPdfHeader(this.doc, this.assets);
      drawOfficialPdfFooter(this.doc, this.assets);
      this.y = BODY_START_Y_MM;
    }
  }

  public drawMixedParagraph(
    segments: TextSegment[],
    options?: {
      x?: number;
      maxWidth?: number;
      fontFamily?: string;
      fontSizePt?: number;
      lineHeightMm?: number;
      justify?: boolean;
      afterSpacingMm?: number;
      preserveUnicode?: boolean;
    }
  ): void {
    const x = options?.x ?? PAGE_MARGIN_X_MM;
    const maxWidth = options?.maxWidth ?? CONTENT_WIDTH_MM;
    const fontFamily = options?.fontFamily ?? 'helvetica';
    const fontSizePt = options?.fontSizePt ?? 9.5;
    const lineHeightMm = options?.lineHeightMm ?? 4.43;
    const justify = options?.justify ?? true;
    const afterSpacingMm = options?.afterSpacingMm ?? 3.6;
    const preserveUnicode = options?.preserveUnicode ?? false;

    const lines = layoutMixedLines(this.doc, segments, maxWidth, fontFamily, fontSizePt, preserveUnicode);
    this.doc.setTextColor(...BLACK_RGB);
    this.doc.setFontSize(fontSizePt);

    lines.forEach((lineTokens, lineIdx) => {
      this.ensureSpace(lineHeightMm);
      const isLastLine = lineIdx === lines.length - 1;
      const spaceTokens = lineTokens.filter((t) => t.text === ' ');
      const wordsTotalWidth = lineTokens.reduce((sum, t) => sum + t.width, 0);
      const extraSpacePerGap =
        justify && !isLastLine && spaceTokens.length > 0 && maxWidth > wordsTotalWidth
          ? Math.min((maxWidth - wordsTotalWidth) / spaceTokens.length, 3.5)
          : 0;

      let cursorX = x;
      const resolvedTokens = lineTokens.map((tok, idx) => {
        if (tok.text !== ' ') return tok;
        const prevBold = idx > 0 && lineTokens[idx - 1].bold;
        const extraTimesBoldGap = fontFamily === 'times' && prevBold ? fontSizePt * 0.05 : 0;
        return {
          ...tok,
          bold: Boolean(prevBold && idx + 1 < lineTokens.length && lineTokens[idx + 1].bold),
          width: tok.width + extraSpacePerGap + extraTimesBoldGap,
        };
      });

      if (extraSpacePerGap === 0) {
        // Coalesce consecutive runs of matching weight so PDF viewers render natural word spacing
        let runIdx = 0;
        while (runIdx < resolvedTokens.length) {
          const startTok = resolvedTokens[runIdx];
          if (startTok.text === ' ' && !startTok.bold) {
            cursorX += startTok.width;
            runIdx += 1;
            continue;
          }
          let mergedText = startTok.text;
          let runWidth = startTok.width;
          const runBold = startTok.bold;
          let nextIdx = runIdx + 1;
          while (nextIdx < resolvedTokens.length) {
            const nextTok = resolvedTokens[nextIdx];
            const prevWasSpace = resolvedTokens[nextIdx - 1].text === ' ';
            if (nextTok.bold === runBold || (nextTok.text === ' ' && nextTok.bold === runBold)) {
              // Avoid merging across a non-bold space when nextTok is space with different bold
              if (nextTok.text === ' ' && nextIdx + 1 < resolvedTokens.length && resolvedTokens[nextIdx + 1].bold !== runBold) {
                break;
              }
              mergedText += nextTok.text;
              runWidth += nextTok.width;
              nextIdx += 1;
            } else {
              if (prevWasSpace) break;
              break;
            }
          }
          this.doc.setFont(fontFamily, runBold ? 'bold' : 'normal');
          this.doc.text(mergedText, cursorX, this.y);
          cursorX += runWidth;
          runIdx = nextIdx;
        }
      } else {
        for (const tok of resolvedTokens) {
          if (tok.text === ' ') {
            cursorX += tok.width;
          } else {
            this.doc.setFont(fontFamily, tok.bold ? 'bold' : 'normal');
            this.doc.text(tok.text, cursorX, this.y);
            cursorX += tok.width;
          }
        }
      }
      this.y += lineHeightMm;
    });

    this.y += afterSpacingMm;
  }
}

function renderStageAWithTier(
  doc: jsPDF,
  model: FormattedStageALetterModel,
  tier: StageAFitTierSpec,
  hasArimo: boolean,
  assets: LetterheadPdfAssetPack,
  skipDecoration: boolean
): number {
  const cursor = new PdfFlowCursor(doc, assets, {
    startY: STAGE_A_START_Y_MM,
    disablePageBreak: true,
    skipDecoration,
  });
  const font = hasArimo ? 'Arimo' : 'helvetica';
  const bodySize = tier.bodyFontPt;
  const lineH = tier.lineHeightMm;

  // 1. Reference Number & Date (~2.6mm clear below #28277E header separator)
  doc.setTextColor(...BLACK_RGB);
  doc.setFont(font, 'bold');
  doc.setFontSize(tier.refFontPt);
  doc.text(toPdfSafeText(model.referenceNumber, hasArimo), PAGE_MARGIN_X_MM, cursor.y);
  doc.text(toPdfSafeText(model.letterDateText, hasArimo), A4_WIDTH_MM - PAGE_MARGIN_X_MM, cursor.y, {
    align: 'right',
  });
  cursor.y += tier.refGapMm;

  // 2. Recipient Block (Bold)
  for (const rLine of model.recipientLines) {
    cursor.drawMixedParagraph([{ text: rLine, bold: true }], {
      fontFamily: font,
      fontSizePt: tier.refFontPt,
      lineHeightMm: Math.max(3.8, lineH + 0.15),
      justify: false,
      afterSpacingMm: 0,
      preserveUnicode: hasArimo,
    });
  }
  cursor.y += tier.recipGapMm;

  // 3. Subject Line
  cursor.drawMixedParagraph(
    [
      { text: `${model.subjectPrefix} `, bold: true },
      { text: model.subjectRest, bold: false },
    ],
    {
      fontFamily: font,
      fontSizePt: tier.subjFontPt,
      lineHeightMm: Math.max(3.8, lineH + 0.15),
      justify: false,
      afterSpacingMm: tier.subjGapMm,
      preserveUnicode: hasArimo,
    }
  );

  // 4. Intro Paragraph
  cursor.drawMixedParagraph([{ text: model.introParagraph }], {
    fontFamily: font,
    fontSizePt: bodySize,
    lineHeightMm: lineH,
    justify: true,
    afterSpacingMm: tier.paraGapMm,
    preserveUnicode: hasArimo,
  });

  // 5. Proposal Paragraph
  cursor.drawMixedParagraph(model.proposalSegments, {
    fontFamily: font,
    fontSizePt: bodySize,
    lineHeightMm: lineH,
    justify: true,
    afterSpacingMm: tier.paraGapMm,
    preserveUnicode: hasArimo,
  });

  // 6. Numbered SME List (Bold, adaptive indent)
  model.smeList.forEach((smeName, idx) => {
    cursor.drawMixedParagraph([{ text: `${idx + 1}.  ${smeName}`, bold: true }], {
      x: PAGE_MARGIN_X_MM + tier.listIndentMm,
      maxWidth: CONTENT_WIDTH_MM - tier.listIndentMm,
      fontFamily: font,
      fontSizePt: bodySize,
      lineHeightMm: lineH,
      justify: false,
      afterSpacingMm: idx === model.smeList.length - 1 ? tier.listAfterGapMm : tier.listItemGapMm,
      preserveUnicode: hasArimo,
    });
  });

  // 7. Schedule Paragraph
  cursor.drawMixedParagraph(model.scheduleSegments, {
    fontFamily: font,
    fontSizePt: bodySize,
    lineHeightMm: lineH,
    justify: true,
    afterSpacingMm: tier.paraGapMm,
    preserveUnicode: hasArimo,
  });

  // 8. Academic & Technical Support Paragraph
  cursor.drawMixedParagraph(model.supportSegments, {
    fontFamily: font,
    fontSizePt: bodySize,
    lineHeightMm: lineH,
    justify: true,
    afterSpacingMm: tier.paraGapMm,
    preserveUnicode: hasArimo,
  });

  // 9. Remuneration & Authorised Travel Agencies Paragraph
  cursor.drawMixedParagraph(model.remunerationSegments, {
    fontFamily: font,
    fontSizePt: bodySize,
    lineHeightMm: lineH,
    justify: true,
    afterSpacingMm: Math.max(1.2, tier.paraGapMm - 0.4),
    preserveUnicode: hasArimo,
  });

  // 10. Agencies Numbered List (1-4)
  model.agencies.forEach((agency, idx) => {
    cursor.drawMixedParagraph([{ text: `${idx + 1}.  ${agency}`, bold: false }], {
      x: PAGE_MARGIN_X_MM + tier.listIndentMm,
      maxWidth: CONTENT_WIDTH_MM - tier.listIndentMm,
      fontFamily: font,
      fontSizePt: bodySize,
      lineHeightMm: lineH,
      justify: false,
      afterSpacingMm:
        idx === model.agencies.length - 1 ? tier.listAfterGapMm : Math.min(0.4, tier.listItemGapMm),
      preserveUnicode: hasArimo,
    });
  });

  // 11. Closing Paragraph
  cursor.drawMixedParagraph([{ text: model.closingParagraph }], {
    fontFamily: font,
    fontSizePt: bodySize,
    lineHeightMm: lineH,
    justify: true,
    afterSpacingMm: tier.closingGapMm,
    preserveUnicode: hasArimo,
  });

  // 12. Regards + reserved 18-20mm handwritten signature space + Signatory (never collapsed)
  const sigRightX = A4_WIDTH_MM - PAGE_MARGIN_X_MM;
  doc.setFont(font, 'bold');
  doc.setFontSize(bodySize);
  doc.text(toPdfSafeText(model.regardsText, hasArimo), sigRightX, cursor.y, {
    align: 'right',
  });
  cursor.y += tier.signatureDropMm;
  doc.text(toPdfSafeText(model.signatoryText, hasArimo), sigRightX, cursor.y, {
    align: 'right',
  });

  return cursor.y;
}

export interface StageAPdfFitResult {
  fits: boolean;
  tier: StageAFitTierSpec;
  finalYMm: number;
  overflowMessage?: string;
}

export function measureStageAPdfFit(
  params: StageADataInput,
  sme: StageASmeInput | null | undefined,
  entry: StageAEntryInput | null | undefined,
  assets: LetterheadPdfAssetPack = {}
): StageAPdfFitResult {
  const model = buildFormattedStageALetter(params, sme, entry);
  const probeDoc = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait' });
  const hasArimo = registerUnicodeFontFamily(probeDoc, 'Arimo', 'Arimo', assets.arimoRegular, assets.arimoBold);
  let probeCount = 0;

  const res = runStageABinarySearchFit((candidateSpec) => {
    if (probeCount > 0) {
      probeDoc.addPage();
      probeDoc.deletePage(1);
    }
    probeCount += 1;
    return renderStageAWithTier(probeDoc, model, candidateSpec, hasArimo, assets, true);
  }, BODY_MAX_Y_MM);
  return {
    fits: res.fits,
    tier: res.spec,
    finalYMm: res.finalYMm,
    overflowMessage: res.overflowMessage,
  };
}

export function buildStageAPdfDocument(
  params: StageADataInput,
  sme: StageASmeInput | null | undefined,
  entry: StageAEntryInput | null | undefined,
  assets: LetterheadPdfAssetPack = {}
): jsPDF {
  const fit = measureStageAPdfFit(params, sme, entry, assets);
  if (!fit.fits) {
    throw new StageAValidationError(fit.overflowMessage || STAGE_A_OVERFLOW_MESSAGE);
  }
  const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait' });
  const hasArimo = registerUnicodeFontFamily(doc, 'Arimo', 'Arimo', assets.arimoRegular, assets.arimoBold);
  const model = buildFormattedStageALetter(params, sme, entry);
  renderStageAWithTier(doc, model, fit.tier, hasArimo, assets, false);
  return doc;
}

export interface StageBPdfInput {
  programmeName?: string;
  workTitle?: string;
  location?: string;
  startDate?: string;
  endDate?: string;
  topicsCovered?: string;
  ratePerDay?: number;
  trade?: string;
  submissionDate?: string;
  verifierName?: string;
  verifierDesignation?: string;
  verifierOrganisation?: string;
  verificationDate?: string;
}

export function buildStageBPdfDocument(
  params: StageBPdfInput,
  sme: StageASmeInput | null | undefined,
  entry: (StageAEntryInput & { ratePerDay?: number | null }) | null | undefined,
  assets: LetterheadPdfAssetPack = {}
): jsPDF {
  const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait' });
  const hasTinos = registerUnicodeFontFamily(doc, 'Tinos', 'Tinos', assets.tinosRegular, assets.tinosBold);
  const cursor = new PdfFlowCursor(doc, assets);
  const font = hasTinos ? 'Tinos' : 'times';
  const bulletChar = hasTinos ? '•' : '*';
  const dashChar = hasTinos ? '–' : '-';
  const currencyPrefix = hasTinos ? '₹' : 'Rs. ';

  const smeName = toPdfSafeText(sme?.name, hasTinos) || 'Subject Matter Expert';
  const smeDesignation = toPdfSafeText(sme?.designation, hasTinos) || 'Designation';
  const smeInstitute = toPdfSafeText(sme?.institute, hasTinos) || 'Institute';
  const smeLocation = toPdfSafeText(sme?.location, hasTinos) || 'Location';
  const bTrade = toPdfSafeText(params.trade || entry?.trade || 'General', hasTinos) || 'General';
  const isMultiple = /[,/&;]|\band\b/i.test(bTrade);
  const tradeNoun = isMultiple ? 'trades' : 'trade';
  const programmeName =
    toPdfSafeText(params.programmeName, hasTinos) || 'PM e-Vidya Classroom Teaching Video Production';
  const workLocation = toPdfSafeText(params.location, hasTinos) || 'NIMI, Chennai';
  const startDot = formatDateDot(params.startDate);
  const endDot = formatDateDot(params.endDate);
  const subDot = formatDateDot(params.submissionDate);
  const verDot = formatDateDot(params.verificationDate);
  const rate = params.ratePerDay || entry?.ratePerDay || 1500;

  const rawTopics = (params.topicsCovered || entry?.topic || 'E-Content Video Production Topics').trim();
  let topicLines = rawTopics.split(/\r?\n/).map((l) => toPdfSafeText(l, hasTinos)).filter(Boolean);
  if (topicLines.length === 1 && rawTopics.includes(';') && !rawTopics.includes('\n')) {
    topicLines = rawTopics.split(';').map((l) => toPdfSafeText(l, hasTinos)).filter(Boolean);
  }
  const dense = topicLines.length > 8;
  const bodySize = dense ? 8.8 : 9.3;
  const bodyLineH = dense ? 3.9 : 4.25;

  // Title: WORK COMPLETION CERTIFICATE
  cursor.ensureSpace(8);
  doc.setTextColor(...BLACK_RGB);
  doc.setFont(font, 'bold');
  doc.setFontSize(12);
  const titleText = 'WORK COMPLETION CERTIFICATE';
  doc.text(titleText, A4_WIDTH_MM / 2, cursor.y, { align: 'center' });
  const titleWidth = doc.getTextWidth(titleText);
  doc.setDrawColor(...BLACK_RGB);
  doc.setLineWidth(0.3);
  doc.line(A4_WIDTH_MM / 2 - titleWidth / 2, cursor.y + 0.8, A4_WIDTH_MM / 2 + titleWidth / 2, cursor.y + 0.8);
  cursor.y += 6.5;

  // Exact preserved Stage B paragraphs
  cursor.drawMixedParagraph(
    [
      { text: 'This is to certify that ' },
      { text: smeName, bold: true },
      { text: ', ' },
      { text: 'Guest Expert / Subject Matter Expert (SME)', bold: true },
      { text: ', has successfully completed the ' },
      { text: programmeName, bold: true },
      { text: ' for the ' },
      { text: bTrade, bold: true },
      { text: ` ${tradeNoun} at the ` },
      { text: workLocation, bold: true },
      { text: ', during the period from ' },
      { text: startDot, bold: true },
      { text: ' to ' },
      { text: endDot, bold: true },
      { text: '.' },
    ],
    {
      fontFamily: font,
      fontSizePt: bodySize,
      lineHeightMm: bodyLineH,
      justify: true,
      afterSpacingMm: 2.5,
      preserveUnicode: hasTinos,
    }
  );

  cursor.drawMixedParagraph(
    [
      { text: 'As the ' },
      { text: 'Guest Expert / Subject Matter Expert (SME)', bold: true },
      { text: ', ' },
      { text: smeName, bold: true },
      {
        text: ' effectively delivered the assigned classroom sessions in accordance with the approved curriculum, ensuring technical accuracy, instructional quality, and compliance with the applicable standards for PM e-Vidya digital learning content.',
      },
    ],
    {
      fontFamily: font,
      fontSizePt: bodySize,
      lineHeightMm: bodyLineH,
      justify: true,
      afterSpacingMm: 2.5,
      preserveUnicode: hasTinos,
    }
  );

  cursor.drawMixedParagraph(
    [
      {
        text: 'The following topics were successfully delivered and recorded for integration into the PM e-Vidya Digital Learning Platform:',
      },
    ],
    {
      fontFamily: font,
      fontSizePt: bodySize,
      lineHeightMm: bodyLineH,
      justify: false,
      afterSpacingMm: 1.5,
      preserveUnicode: hasTinos,
    }
  );

  // Topics Box (1, 2, or 3 columns with automatic pagination)
  const cols = topicLines.length <= 2 ? 1 : topicLines.length <= 8 ? 2 : 3;
  const colW = CONTENT_WIDTH_MM / cols;
  const topicFontSize = topicLines.length > 14 ? 7.5 : topicLines.length > 8 ? 8.0 : 8.5;
  const topicLineH = topicLines.length > 14 ? 3.3 : 3.6;

  doc.setFont(font, 'normal');
  doc.setFontSize(topicFontSize);
  const rowsCount = Math.ceil(topicLines.length / cols);
  for (let r = 0; r < rowsCount; r++) {
    const rowItems = Array.from({ length: cols }, (_, c) => topicLines[r + c * rowsCount] || '');
    const wrappedCols = rowItems.map((item) =>
      item ? (doc.splitTextToSize(`${bulletChar} ${item}`, colW - 4) as string[]) : []
    );
    const maxLinesInRow = Math.max(1, ...wrappedCols.map((w) => w.length));
    const needed = maxLinesInRow * topicLineH + 1.4;
    cursor.ensureSpace(needed);

    const rowY = cursor.y;
    const boxTop = rowY - 2.6;
    doc.setFillColor(248, 250, 252);
    doc.rect(PAGE_MARGIN_X_MM, boxTop, CONTENT_WIDTH_MM, needed, 'F');
    doc.setDrawColor(226, 232, 240); // #e2e8f0 subtle box framing matching original Stage B
    doc.setLineWidth(0.25);
    doc.line(PAGE_MARGIN_X_MM, boxTop, PAGE_MARGIN_X_MM, boxTop + needed);
    doc.line(PAGE_MARGIN_X_MM + CONTENT_WIDTH_MM, boxTop, PAGE_MARGIN_X_MM + CONTENT_WIDTH_MM, boxTop + needed);
    if (r === 0) doc.line(PAGE_MARGIN_X_MM, boxTop, PAGE_MARGIN_X_MM + CONTENT_WIDTH_MM, boxTop);
    if (r === rowsCount - 1) doc.line(PAGE_MARGIN_X_MM, boxTop + needed, PAGE_MARGIN_X_MM + CONTENT_WIDTH_MM, boxTop + needed);
    doc.setTextColor(...BLACK_RGB);
    doc.setFont(font, 'normal');
    doc.setFontSize(topicFontSize);
    wrappedCols.forEach((lines, cIdx) => {
      lines.forEach((ln, lIdx) => {
        doc.text(ln, PAGE_MARGIN_X_MM + 2.5 + cIdx * colW, rowY + lIdx * topicLineH);
      });
    });
    cursor.y += needed;
  }
  cursor.y += 3.0;

  cursor.drawMixedParagraph(
    [
      {
        text: 'The recorded classroom sessions have been completed satisfactorily and are certified for further processing as per the applicable NIMI norms.',
      },
    ],
    {
      fontFamily: font,
      fontSizePt: bodySize,
      lineHeightMm: bodyLineH,
      justify: true,
      afterSpacingMm: 3.5,
      preserveUnicode: hasTinos,
    }
  );

  // Payment / Work Table (matching exact 16% / 28% / 24% / 18% / 14% columns & Rupee format from original Stage B)
  const colWidths = [28.7, 50.3, 43.1, 32.3, 25.12]; // Sum = 179.52mm
  const headers = ['Trade(s)', 'Guest Expert (SME)', 'Work Completed', 'Date', 'Amount (Rs.)'];
  const smeDetailLines = [smeName, `${smeDesignation}, ${smeInstitute}, ${smeLocation}`];
  doc.setFont(font, 'normal');
  doc.setFontSize(8.2);
  const cellWrapped: string[][] = [
    doc.splitTextToSize(bTrade, colWidths[0] - 3),
    smeDetailLines.flatMap((line) => doc.splitTextToSize(line, colWidths[1] - 3)),
    doc.splitTextToSize(
      toPdfSafeText(params.workTitle, hasTinos) || 'Classroom Teaching Video Production',
      colWidths[2] - 3
    ),
    doc.splitTextToSize(`${startDot} ${dashChar} ${endDot}`, colWidths[3] - 3),
    doc.splitTextToSize(`${currencyPrefix}${rate}/- (per Day)`, colWidths[4] - 3),
  ];
  const headerH = 7.4;
  const maxBodyLines = Math.max(2, ...cellWrapped.map((c) => c.length));
  const rowH = maxBodyLines * 3.8 + 5.2;
  cursor.ensureSpace(headerH + rowH + 4.0);

  let tableX = PAGE_MARGIN_X_MM;
  doc.setDrawColor(...BLACK_RGB);
  doc.setLineWidth(0.25);
  headers.forEach((h, i) => {
    doc.setFillColor(248, 250, 252);
    doc.rect(tableX, cursor.y, colWidths[i], headerH, 'FD');
    doc.setFont(font, 'bold');
    doc.setFontSize(8.3);
    if (i === 3) {
      doc.text(h, tableX + colWidths[i] / 2, cursor.y + 4.9, { align: 'center' });
    } else if (i === 4) {
      doc.text(h, tableX + colWidths[i] - 1.8, cursor.y + 4.9, { align: 'right' });
    } else {
      doc.text(h, tableX + 1.8, cursor.y + 4.9);
    }
    tableX += colWidths[i];
  });
  cursor.y += headerH;

  tableX = PAGE_MARGIN_X_MM;
  cellWrapped.forEach((lines, i) => {
    doc.rect(tableX, cursor.y, colWidths[i], rowH, 'S');
    lines.forEach((ln, lIdx) => {
      const isBoldCell = i === 0 || (i === 1 && lIdx === 0);
      doc.setFont(font, isBoldCell ? 'bold' : 'normal');
      doc.setFontSize(8.1);
      if (i === 3) {
        doc.text(ln, tableX + colWidths[i] / 2, cursor.y + 4.6 + lIdx * 3.8, { align: 'center' });
      } else if (i === 4) {
        doc.text(ln, tableX + colWidths[i] - 1.8, cursor.y + 4.6 + lIdx * 3.8, { align: 'right' });
      } else {
        doc.text(ln, tableX + 1.8, cursor.y + 4.6 + lIdx * 3.8);
      }
    });
    tableX += colWidths[i];
  });
  cursor.y += rowH + 6.0;

  // Dual Declaration Block (underlined headings, vertical dashed divider, bold verifierName)
  const halfW = (CONTENT_WIDTH_MM - 6) / 2;
  const leftDecl1 = `I, ${smeName}, hereby declare that I have successfully completed the ${programmeName} for the ${bTrade} ${tradeNoun} during the period from ${startDot} to ${endDot}.`;
  const leftDecl2 =
    'I certify that the assigned topics were delivered as per the approved curriculum and that the work has been completed satisfactorily for processing of honorarium as per applicable NIMI norms.';
  const rightDecl1 =
    'Certified that the above work has been completed satisfactorily and verified as per the requirements of the National Instructional Media Institute (NIMI).';

  doc.setFont(font, 'normal');
  doc.setFontSize(8.2);
  const leftL1 = doc.splitTextToSize(leftDecl1, halfW - 2) as string[];
  const leftL2 = doc.splitTextToSize(leftDecl2, halfW - 2) as string[];
  const rightL1 = doc.splitTextToSize(rightDecl1, halfW - 4) as string[];
  const blockH = Math.max(leftL1.length + leftL2.length, rightL1.length) * 3.6 + 34;
  cursor.ensureSpace(blockH);

  const declStartY = cursor.y;
  const rightX = PAGE_MARGIN_X_MM + halfW + 6;
  const dividerX = PAGE_MARGIN_X_MM + halfW + 3;

  doc.setFont(font, 'bold');
  doc.setFontSize(8.8);
  const declLeftTitle = 'SME DECLARATION';
  const declRightTitle = 'NIMI VERIFICATION';
  doc.text(declLeftTitle, PAGE_MARGIN_X_MM, declStartY);
  doc.text(declRightTitle, rightX, declStartY);
  doc.setDrawColor(...BLACK_RGB);
  doc.setLineWidth(0.25);
  doc.line(PAGE_MARGIN_X_MM, declStartY + 0.7, PAGE_MARGIN_X_MM + doc.getTextWidth(declLeftTitle), declStartY + 0.7);
  doc.line(rightX, declStartY + 0.7, rightX + doc.getTextWidth(declRightTitle), declStartY + 0.7);

  let ly = declStartY + 5.0;
  doc.setFont(font, 'normal');
  doc.setFontSize(8.1);
  leftL1.forEach((ln) => {
    doc.text(ln, PAGE_MARGIN_X_MM, ly);
    ly += 3.6;
  });
  ly += 1.6;
  leftL2.forEach((ln) => {
    doc.text(ln, PAGE_MARGIN_X_MM, ly);
    ly += 3.6;
  });
  ly += 12.0;
  doc.text('Signature of Guest Expert:', PAGE_MARGIN_X_MM, ly);
  ly += 3.7;
  const desigLines = doc.splitTextToSize(`Designation: ${smeDesignation}, ${smeInstitute}`, halfW - 2) as string[];
  desigLines.forEach((ln) => {
    doc.text(ln, PAGE_MARGIN_X_MM, ly);
    ly += 3.7;
  });
  doc.text(`Date: ${subDot}`, PAGE_MARGIN_X_MM, ly);

  let ry = declStartY + 5.0;
  rightL1.forEach((ln) => {
    doc.text(ln, rightX, ry);
    ry += 3.6;
  });
  ry += 14.0;
  doc.text('Signature', rightX, ry);
  ry += 3.7;
  const verifierNameText = toPdfSafeText(params.verifierName, hasTinos) || 'Shri. Ashfaq Ahmed';
  const namePrefix = 'Name: ';
  doc.setFont(font, 'normal');
  doc.text(namePrefix, rightX, ry);
  doc.setFont(font, 'bold');
  doc.text(verifierNameText, rightX + doc.getTextWidth(namePrefix), ry);
  doc.setFont(font, 'normal');
  ry += 3.7;
  doc.text(`Designation: ${toPdfSafeText(params.verifierDesignation, hasTinos) || 'Assistant Manager'}`, rightX, ry);
  ry += 3.7;
  const orgLines = doc.splitTextToSize(
    `Organisation: ${toPdfSafeText(params.verifierOrganisation, hasTinos) || 'National Instructional Media Institute (NIMI), Chennai'}`,
    halfW - 4
  ) as string[];
  orgLines.forEach((ln) => {
    doc.text(ln, rightX, ry);
    ry += 3.7;
  });
  doc.text(`Date: ${verDot}`, rightX, ry);

  // Vertical dashed divider matching original border-left: 1px dashed #cbd5e1
  const divTop = declStartY + 2.5;
  const divBottom = Math.max(ly, ry) + 1.0;
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.3);
  for (let dy = divTop; dy < divBottom; dy += 2.4) {
    doc.line(dividerX, dy, dividerX, Math.min(dy + 1.2, divBottom));
  }

  return doc;
}

export async function createStageAPdfBlob(
  params: StageADataInput,
  sme: StageASmeInput | null | undefined,
  entry: StageAEntryInput | null | undefined
): Promise<Blob> {
  const assets = await loadBrowserLetterheadPdfAssets();
  const doc = buildStageAPdfDocument(params, sme, entry, assets);
  return doc.output('blob');
}

let activeStageAPrintCleanup: (() => void) | null = null;

/**
 * Prints Stage A Approval Letter using the exact generated A4 PDF Blob in an off-screen iframe.
 * Reuses the PDF Download engine so Print does not depend on Background Graphics CSS settings,
 * never triggers an automatic file download, and never revokes the Blob URL prematurely.
 */
export async function printStageAPdf(
  params: StageADataInput,
  sme: StageASmeInput | null | undefined,
  entry: StageAEntryInput | null | undefined
): Promise<void> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return;
  }

  if (activeStageAPrintCleanup) {
    activeStageAPrintCleanup();
    activeStageAPrintCleanup = null;
  }

  const pdfBlob = await createStageAPdfBlob(params, sme, entry);
  const blobUrl = URL.createObjectURL(pdfBlob);

  const iframe = document.createElement('iframe');
  iframe.id = 'stage-a-pdf-print-frame';
  iframe.title = 'Stage A Approval Letter Print';
  iframe.setAttribute('aria-hidden', 'true');
  iframe.style.position = 'fixed';
  iframe.style.left = '-9999px';
  iframe.style.top = '0';
  iframe.style.width = '1px';
  iframe.style.height = '1px';
  iframe.style.border = '0';
  iframe.style.opacity = '0';
  iframe.style.pointerEvents = 'none';

  let cleanedUp = false;
  let fallbackSafetyTimer: ReturnType<typeof setTimeout> | null = null;
  let loadFallbackTimer: ReturnType<typeof setTimeout> | null = null;

  const cleanup = () => {
    if (cleanedUp) return;
    cleanedUp = true;
    if (fallbackSafetyTimer) {
      clearTimeout(fallbackSafetyTimer);
      fallbackSafetyTimer = null;
    }
    if (loadFallbackTimer) {
      clearTimeout(loadFallbackTimer);
      loadFallbackTimer = null;
    }
    try {
      window.removeEventListener('afterprint', scheduleAfterPrintCleanup);
    } catch {
      // Ignore detach errors
    }
    try {
      iframe.contentWindow?.removeEventListener('afterprint', scheduleAfterPrintCleanup);
    } catch {
      // Ignore cross-frame listener detach
    }
    if (iframe.parentNode) {
      iframe.parentNode.removeChild(iframe);
    }
    URL.revokeObjectURL(blobUrl);
    if (activeStageAPrintCleanup === cleanup) {
      activeStageAPrintCleanup = null;
    }
  };

  function scheduleAfterPrintCleanup() {
    // Give the print spooler a brief buffer after closing the dialog before revoking
    setTimeout(cleanup, 1000);
  }

  activeStageAPrintCleanup = cleanup;
  fallbackSafetyTimer = setTimeout(cleanup, 120000);
  window.addEventListener('afterprint', scheduleAfterPrintCleanup, { once: true });

  await new Promise<void>((resolve, reject) => {
    let triggered = false;

    const triggerPrint = () => {
      if (triggered) return;
      triggered = true;
      if (loadFallbackTimer) {
        clearTimeout(loadFallbackTimer);
        loadFallbackTimer = null;
      }

      setTimeout(() => {
        try {
          const frameWin = iframe.contentWindow;
          if (frameWin && typeof frameWin.print === 'function') {
            try {
              frameWin.addEventListener('afterprint', scheduleAfterPrintCleanup, { once: true });
            } catch {
              // Ignore if PDF viewer document disallows listener
            }
            frameWin.focus();
            frameWin.print();
            resolve();
            return;
          }
        } catch {
          // Fall through to popup fallback if iframe PDF print is blocked
        }

        try {
          const popup = window.open(blobUrl, '_blank', 'noopener');
          if (popup) {
            popup.focus();
            popup.addEventListener?.('load', () => {
              try {
                popup.print();
              } catch {
                // User can still print directly from opened PDF tab
              }
            });
            resolve();
            return;
          }
        } catch {
          // Ignore popup block error below
        }

        cleanup();
        reject(new Error('Unable to open print preview for Stage A Approval Letter.'));
      }, 150);
    };

    iframe.onload = triggerPrint;
    iframe.onerror = () => {
      cleanup();
      reject(new Error('Failed to load Stage A Approval Letter PDF for printing.'));
    };

    // Fallback in case a browser PDF plugin suppresses iframe onload
    loadFallbackTimer = setTimeout(triggerPrint, 2500);
    iframe.src = blobUrl;
    document.body.appendChild(iframe);
  });
}

export async function downloadStageAPdf(
  params: StageADataInput,
  sme: StageASmeInput | null | undefined,
  entry: StageAEntryInput | null | undefined,
  filename: string
): Promise<void> {
  const assets = await loadBrowserLetterheadPdfAssets();
  const doc = buildStageAPdfDocument(params, sme, entry, assets);
  doc.save(filename.endsWith('.pdf') ? filename : `${filename}.pdf`);
}

export async function downloadStageBPdf(
  params: StageBPdfInput,
  sme: StageASmeInput | null | undefined,
  entry: (StageAEntryInput & { ratePerDay?: number | null }) | null | undefined,
  filename: string
): Promise<void> {
  const assets = await loadBrowserLetterheadPdfAssets();
  const doc = buildStageBPdfDocument(params, sme, entry, assets);
  doc.save(filename.endsWith('.pdf') ? filename : `${filename}.pdf`);
}
