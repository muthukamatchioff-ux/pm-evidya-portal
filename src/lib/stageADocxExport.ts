import {
  AlignmentType,
  BorderStyle,
  Document,
  Footer,
  Header,
  ImageRun,
  Packer,
  Paragraph,
  Table,
  TableCell,
  TableLayoutType,
  TableRow,
  TextRun,
  VerticalAlign,
  WidthType,
} from 'docx';
import {
  buildFormattedStageALetter,
  estimateStageAFitResult,
  STAGE_A_OVERFLOW_MESSAGE,
  StageADataInput,
  StageAEntryInput,
  StageAFitTierSpec,
  StageASmeInput,
  StageAValidationError,
  TextSegment,
} from '@/lib/stageALetterFormatter';

export interface StageADocxAssetPack {
  nimiLogo: Uint8Array;
  govEmblem: Uint8Array;
  skillIndiaLogo: Uint8Array;
  itiLogo: Uint8Array;
  dgtLogo: Uint8Array;
  headerTextStrip: Uint8Array;
  footerTextStrip: Uint8Array;
}

const OFFICIAL_BLUE_HEX = '28277E';
const BLACK_HEX = '000000';
const ARIAL_FONT = 'Arial';

// Fixed A4 Portrait geometry (11906 x 16838 twips; 15.24mm L/R margins = 864 twips each)
const A4_WIDTH_TWIPS = 11906;
const A4_HEIGHT_TWIPS = 16838;
const MARGIN_X_TWIPS = 864;
const CONTENT_WIDTH_TWIPS = A4_WIDTH_TWIPS - MARGIN_X_TWIPS * 2; // 10178 twips (~179.52mm)
const HEADER_TOP_TWIPS = 280; // ~4.9mm from top edge
const BODY_TOP_TWIPS = 3320; // ~58.5mm (2.5mm clear below #28277E header separator)
const FOOTER_BOTTOM_TWIPS = 280; // ~4.9mm from bottom edge
const BODY_BOTTOM_TWIPS = 1860; // ~32.8mm reserved for locked Region C Footer

const NO_BORDER = {
  style: BorderStyle.NONE,
  size: 0,
  color: 'FFFFFF',
} as const;

const NO_CELL_BORDERS = {
  top: NO_BORDER,
  bottom: NO_BORDER,
  left: NO_BORDER,
  right: NO_BORDER,
  insideHorizontal: NO_BORDER,
  insideVertical: NO_BORDER,
} as const;

function toHalfPt(pt: number): number {
  return Math.max(16, Math.round(pt * 2));
}

function toTwipsFromPt(pt: number): number {
  return Math.max(0, Math.round(pt * 20));
}

function toLineSpacingTwips(lineHeightMultiple: number): number {
  // Word line spacing multiple in 240ths of a line
  return Math.max(240, Math.round(lineHeightMultiple * 240));
}

function createTextRuns(segments: TextSegment[], fontSizePt: number): TextRun[] {
  const size = toHalfPt(fontSizePt);
  return segments.map(
    (seg) =>
      new TextRun({
        text: seg.text,
        bold: Boolean(seg.bold),
        font: ARIAL_FONT,
        size,
        color: BLACK_HEX,
      })
  );
}

function buildOfficialDocxHeader(assets: StageADocxAssetPack): Header {
  const colLeftW = 2200;
  const colCenterW = 5778;
  const colRightW = 2200;

  const headerTable = new Table({
    width: { size: CONTENT_WIDTH_TWIPS, type: WidthType.DXA },
    layout: TableLayoutType.FIXED,
    columnWidths: [colLeftW, colCenterW, colRightW],
    borders: {
      top: NO_BORDER,
      left: NO_BORDER,
      right: NO_BORDER,
      insideHorizontal: NO_BORDER,
      insideVertical: NO_BORDER,
      bottom: {
        style: BorderStyle.SINGLE,
        size: 12, // 1.5pt #28277E official separator rule
        color: OFFICIAL_BLUE_HEX,
      },
    },
    rows: [
      new TableRow({
        children: [
          new TableCell({
            width: { size: colLeftW, type: WidthType.DXA },
            verticalAlign: VerticalAlign.BOTTOM,
            borders: NO_CELL_BORDERS,
            margins: { top: 0, bottom: 20, left: 0, right: 20 },
            children: [
              new Paragraph({
                alignment: AlignmentType.LEFT,
                spacing: { before: 0, after: 0, line: 240 },
                children: [
                  new ImageRun({
                    type: 'png',
                    data: assets.nimiLogo,
                    transformation: { width: 108, height: 41 },
                  }),
                ],
              }),
            ],
          }),
          new TableCell({
            width: { size: colCenterW, type: WidthType.DXA },
            verticalAlign: VerticalAlign.TOP,
            borders: NO_CELL_BORDERS,
            margins: { top: 0, bottom: 0, left: 0, right: 0 },
            children: [
              new Paragraph({
                alignment: AlignmentType.CENTER,
                spacing: { before: 0, after: 0, line: 240 },
                children: [
                  new ImageRun({
                    type: 'png',
                    data: assets.govEmblem,
                    transformation: { width: 41, height: 50 },
                  }),
                ],
              }),
            ],
          }),
          new TableCell({
            width: { size: colRightW, type: WidthType.DXA },
            verticalAlign: VerticalAlign.CENTER,
            borders: NO_CELL_BORDERS,
            margins: { top: 0, bottom: 20, left: 20, right: 0 },
            children: [
              new Paragraph({
                alignment: AlignmentType.RIGHT,
                spacing: { before: 0, after: 0, line: 240 },
                children: [
                  new ImageRun({
                    type: 'png',
                    data: assets.skillIndiaLogo,
                    transformation: { width: 82, height: 65 },
                  }),
                ],
              }),
            ],
          }),
        ],
      }),
      new TableRow({
        children: [
          new TableCell({
            columnSpan: 3,
            width: { size: CONTENT_WIDTH_TWIPS, type: WidthType.DXA },
            verticalAlign: VerticalAlign.TOP,
            borders: {
              top: NO_BORDER,
              left: NO_BORDER,
              right: NO_BORDER,
              bottom: {
                style: BorderStyle.SINGLE,
                size: 12,
                color: OFFICIAL_BLUE_HEX,
              },
            },
            margins: { top: 10, bottom: 60, left: 0, right: 0 },
            children: [
              new Paragraph({
                alignment: AlignmentType.CENTER,
                spacing: { before: 0, after: 0, line: 240 },
                children: [
                  new ImageRun({
                    type: 'png',
                    data: assets.headerTextStrip,
                    transformation: { width: 610, height: 100 },
                  }),
                ],
              }),
            ],
          }),
        ],
      }),
    ],
  });

  return new Header({
    children: [headerTable],
  });
}

function buildOfficialDocxFooter(assets: StageADocxAssetPack): Footer {
  const colLeftW = 1650;
  const colCenterW = 6878;
  const colRightW = 1650;

  const topRuleBorder = {
    style: BorderStyle.SINGLE,
    size: 12, // 1.5pt #28277E top separator rule
    color: OFFICIAL_BLUE_HEX,
  } as const;

  const footerTable = new Table({
    width: { size: CONTENT_WIDTH_TWIPS, type: WidthType.DXA },
    layout: TableLayoutType.FIXED,
    columnWidths: [colLeftW, colCenterW, colRightW],
    borders: {
      top: topRuleBorder,
      bottom: NO_BORDER,
      left: NO_BORDER,
      right: NO_BORDER,
      insideHorizontal: NO_BORDER,
      insideVertical: NO_BORDER,
    },
    rows: [
      new TableRow({
        children: [
          new TableCell({
            width: { size: colLeftW, type: WidthType.DXA },
            verticalAlign: VerticalAlign.CENTER,
            borders: { top: topRuleBorder, bottom: NO_BORDER, left: NO_BORDER, right: NO_BORDER },
            margins: { top: 70, bottom: 0, left: 0, right: 20 },
            children: [
              new Paragraph({
                alignment: AlignmentType.LEFT,
                spacing: { before: 0, after: 0, line: 240 },
                children: [
                  new ImageRun({
                    type: 'png',
                    data: assets.itiLogo,
                    transformation: { width: 84, height: 44 },
                  }),
                ],
              }),
            ],
          }),
          new TableCell({
            width: { size: colCenterW, type: WidthType.DXA },
            verticalAlign: VerticalAlign.CENTER,
            borders: { top: topRuleBorder, bottom: NO_BORDER, left: NO_BORDER, right: NO_BORDER },
            margins: { top: 70, bottom: 0, left: 20, right: 20 },
            children: [
              new Paragraph({
                alignment: AlignmentType.CENTER,
                spacing: { before: 0, after: 0, line: 240 },
                children: [
                  new ImageRun({
                    type: 'png',
                    data: assets.footerTextStrip,
                    transformation: { width: 430, height: 56 },
                  }),
                ],
              }),
            ],
          }),
          new TableCell({
            width: { size: colRightW, type: WidthType.DXA },
            verticalAlign: VerticalAlign.CENTER,
            borders: { top: topRuleBorder, bottom: NO_BORDER, left: NO_BORDER, right: NO_BORDER },
            margins: { top: 70, bottom: 0, left: 20, right: 0 },
            children: [
              new Paragraph({
                alignment: AlignmentType.RIGHT,
                spacing: { before: 0, after: 0, line: 240 },
                children: [
                  new ImageRun({
                    type: 'png',
                    data: assets.dgtLogo,
                    transformation: { width: 82, height: 61 },
                  }),
                ],
              }),
            ],
          }),
        ],
      }),
    ],
  });

  return new Footer({
    children: [footerTable],
  });
}

async function fetchUint8Asset(url: string): Promise<Uint8Array> {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Failed to load letterhead asset: ${url}`);
  }
  const buf = await res.arrayBuffer();
  return new Uint8Array(buf);
}

export async function loadBrowserStageADocxAssets(): Promise<StageADocxAssetPack> {
  const [
    nimiLogo,
    govEmblem,
    skillIndiaLogo,
    itiLogo,
    dgtLogo,
    headerTextStrip,
    footerTextStrip,
  ] = await Promise.all([
    fetchUint8Asset('/letterhead/nimi-logo.png'),
    fetchUint8Asset('/letterhead/gov-emblem.png'),
    fetchUint8Asset('/letterhead/skill-india-logo.png'),
    fetchUint8Asset('/letterhead/iti-logo.png'),
    fetchUint8Asset('/letterhead/dgt-logo.png'),
    fetchUint8Asset('/letterhead/header-text-bilingual.png'),
    fetchUint8Asset('/letterhead/footer-text-bilingual.png'),
  ]);

  return {
    nimiLogo,
    govEmblem,
    skillIndiaLogo,
    itiLogo,
    dgtLogo,
    headerTextStrip,
    footerTextStrip,
  };
}

/**
 * Builds a genuine OOXML (.docx) Document for Stage A — Approval Letter:
 * - Fixed A4 Portrait (210mm x 297mm = 11906 x 16838 twips)
 * - Region A (Header) locked in native Word w:hdr
 * - Region C (Footer) locked at fixed bottom position in native Word w:ftr
 * - Region B (Body) dynamically fitted via binary-search layout spec with editable Arial text
 */
export function buildStageADocxDocument(
  params: StageADataInput,
  sme: StageASmeInput | null | undefined,
  entry: StageAEntryInput | null | undefined,
  assets: StageADocxAssetPack,
  explicitLayout?: StageAFitTierSpec
): Document {
  const model = buildFormattedStageALetter(params || {}, sme, entry);
  const fit = explicitLayout
    ? { fits: true, tier: explicitLayout }
    : estimateStageAFitResult(model, 195.0);

  if (!fit.fits) {
    throw new StageAValidationError(STAGE_A_OVERFLOW_MESSAGE);
  }

  const spec = fit.tier;
  const lineSpacing = toLineSpacingTwips(spec.wordLineHeight);
  const refHalfPt = toHalfPt(spec.refFontPt);
  const bodyHalfPt = toHalfPt(spec.bodyFontPt);
  const pBotTwips = toTwipsFromPt(spec.wordParaBottomPt);
  const headGapTwips = toTwipsFromPt(spec.wordHeadGapPt);
  const subjGapTwips = toTwipsFromPt(spec.wordSubjGapPt);
  const listIndentTwips = toTwipsFromPt(spec.wordListIndentPt);
  const sigGapTwips = toTwipsFromPt(spec.wordSignatureGapPt); // 1080 twips = 54pt = 19.05mm

  // Ref No (left) & Date (flush right) row
  const refDateTable = new Table({
    width: { size: CONTENT_WIDTH_TWIPS, type: WidthType.DXA },
    layout: TableLayoutType.FIXED,
    columnWidths: [7000, 3178],
    borders: NO_CELL_BORDERS,
    rows: [
      new TableRow({
        children: [
          new TableCell({
            width: { size: 7000, type: WidthType.DXA },
            borders: NO_CELL_BORDERS,
            margins: { top: 0, bottom: 0, left: 0, right: 0 },
            children: [
              new Paragraph({
                alignment: AlignmentType.LEFT,
                spacing: { before: 0, after: headGapTwips, line: 240 },
                children: [
                  new TextRun({
                    text: model.referenceNumber,
                    bold: true,
                    font: ARIAL_FONT,
                    size: refHalfPt,
                    color: BLACK_HEX,
                  }),
                ],
              }),
            ],
          }),
          new TableCell({
            width: { size: 3178, type: WidthType.DXA },
            borders: NO_CELL_BORDERS,
            margins: { top: 0, bottom: 0, left: 0, right: 0 },
            children: [
              new Paragraph({
                alignment: AlignmentType.RIGHT,
                spacing: { before: 0, after: headGapTwips, line: 240 },
                children: [
                  new TextRun({
                    text: model.letterDateText,
                    bold: true,
                    font: ARIAL_FONT,
                    size: refHalfPt,
                    color: BLACK_HEX,
                  }),
                ],
              }),
            ],
          }),
        ],
      }),
    ],
  });

  // Recipient block ("To / The Principal, / Institution / Address")
  const recipientParagraphs = model.recipientLines.map(
    (line, idx) =>
      new Paragraph({
        alignment: AlignmentType.LEFT,
        spacing: {
          before: 0,
          after: idx === model.recipientLines.length - 1 ? headGapTwips : 0,
          line: Math.min(276, lineSpacing),
        },
        children: [
          new TextRun({
            text: line,
            bold: true,
            font: ARIAL_FONT,
            size: refHalfPt,
            color: BLACK_HEX,
          }),
        ],
      })
  );

  // Subject
  const subjectPara = new Paragraph({
    alignment: AlignmentType.LEFT,
    spacing: { before: 0, after: subjGapTwips, line: Math.min(276, lineSpacing) },
    children: [
      new TextRun({
        text: `${model.subjectPrefix} `,
        bold: true,
        font: ARIAL_FONT,
        size: refHalfPt,
        color: BLACK_HEX,
      }),
      new TextRun({
        text: model.subjectRest,
        bold: false,
        font: ARIAL_FONT,
        size: refHalfPt,
        color: BLACK_HEX,
      }),
    ],
  });

  // Intro & Proposal
  const introPara = new Paragraph({
    alignment: AlignmentType.JUSTIFIED,
    spacing: { before: 0, after: pBotTwips, line: lineSpacing },
    children: [
      new TextRun({
        text: model.introParagraph,
        font: ARIAL_FONT,
        size: bodyHalfPt,
        color: BLACK_HEX,
      }),
    ],
  });

  const proposalPara = new Paragraph({
    alignment: AlignmentType.JUSTIFIED,
    spacing: { before: 0, after: pBotTwips, line: lineSpacing },
    children: createTextRuns(model.proposalSegments, spec.bodyFontPt),
  });

  // SME Numbered List
  const smeParagraphs = model.smeList.map(
    (name, idx) =>
      new Paragraph({
        alignment: AlignmentType.LEFT,
        indent: { left: listIndentTwips },
        spacing: {
          before: 0,
          after: idx === model.smeList.length - 1 ? pBotTwips : 16,
          line: lineSpacing,
        },
        children: [
          new TextRun({
            text: `${idx + 1}.  ${name}`,
            bold: true,
            font: ARIAL_FONT,
            size: bodyHalfPt,
            color: BLACK_HEX,
          }),
        ],
      })
  );

  // Schedule, Support, Remuneration
  const schedulePara = new Paragraph({
    alignment: AlignmentType.JUSTIFIED,
    spacing: { before: 0, after: pBotTwips, line: lineSpacing },
    children: createTextRuns(model.scheduleSegments, spec.bodyFontPt),
  });

  const supportPara = new Paragraph({
    alignment: AlignmentType.JUSTIFIED,
    spacing: { before: 0, after: pBotTwips, line: lineSpacing },
    children: createTextRuns(model.supportSegments, spec.bodyFontPt),
  });

  const remunerationPara = new Paragraph({
    alignment: AlignmentType.JUSTIFIED,
    spacing: { before: 0, after: Math.max(20, Math.round(pBotTwips * 0.65)), line: lineSpacing },
    children: createTextRuns(model.remunerationSegments, spec.bodyFontPt),
  });

  // Agencies Numbered List
  const agencyParagraphs = model.agencies.map(
    (agency, idx) =>
      new Paragraph({
        alignment: AlignmentType.LEFT,
        indent: { left: listIndentTwips },
        spacing: {
          before: 0,
          after: idx === model.agencies.length - 1 ? pBotTwips : 12,
          line: lineSpacing,
        },
        children: [
          new TextRun({
            text: `${idx + 1}.  ${agency}`,
            font: ARIAL_FONT,
            size: bodyHalfPt,
            color: BLACK_HEX,
          }),
        ],
      })
  );

  // Closing Paragraph
  const closingPara = new Paragraph({
    alignment: AlignmentType.JUSTIFIED,
    spacing: { before: 0, after: Math.max(40, headGapTwips), line: lineSpacing },
    children: [
      new TextRun({
        text: model.closingParagraph,
        font: ARIAL_FONT,
        size: bodyHalfPt,
        color: BLACK_HEX,
      }),
    ],
  });

  // Regards + Fixed 18-20mm Handwritten Signature Gap + Signatory
  const regardsPara = new Paragraph({
    alignment: AlignmentType.RIGHT,
    keepNext: true,
    spacing: { before: 30, after: sigGapTwips, line: 240 },
    children: [
      new TextRun({
        text: model.regardsText,
        bold: true,
        font: ARIAL_FONT,
        size: bodyHalfPt,
        color: BLACK_HEX,
      }),
    ],
  });

  const signatoryPara = new Paragraph({
    alignment: AlignmentType.RIGHT,
    spacing: { before: 0, after: 0, line: 240 },
    children: [
      new TextRun({
        text: model.signatoryText,
        bold: true,
        font: ARIAL_FONT,
        size: bodyHalfPt,
        color: BLACK_HEX,
      }),
    ],
  });

  return new Document({
    creator: 'PM e-Vidya Portal — NIMI',
    title: 'Approval Letter',
    sections: [
      {
        properties: {
          page: {
            size: {
              width: A4_WIDTH_TWIPS,
              height: A4_HEIGHT_TWIPS,
            },
            margin: {
              top: BODY_TOP_TWIPS,
              right: MARGIN_X_TWIPS,
              bottom: BODY_BOTTOM_TWIPS,
              left: MARGIN_X_TWIPS,
              header: HEADER_TOP_TWIPS,
              footer: FOOTER_BOTTOM_TWIPS,
              gutter: 0,
            },
          },
        },
        headers: {
          default: buildOfficialDocxHeader(assets),
        },
        footers: {
          default: buildOfficialDocxFooter(assets),
        },
        children: [
          refDateTable,
          ...recipientParagraphs,
          subjectPara,
          introPara,
          proposalPara,
          ...smeParagraphs,
          schedulePara,
          supportPara,
          remunerationPara,
          ...agencyParagraphs,
          closingPara,
          regardsPara,
          signatoryPara,
        ],
      },
    ],
  });
}

export async function buildStageADocxBuffer(
  params: StageADataInput,
  sme: StageASmeInput | null | undefined,
  entry: StageAEntryInput | null | undefined,
  assets: StageADocxAssetPack,
  explicitLayout?: StageAFitTierSpec
): Promise<Buffer> {
  const doc = buildStageADocxDocument(params, sme, entry, assets, explicitLayout);
  return Packer.toBuffer(doc);
}

export async function buildStageADocxBlob(
  params: StageADataInput,
  sme: StageASmeInput | null | undefined,
  entry: StageAEntryInput | null | undefined,
  assets: StageADocxAssetPack,
  explicitLayout?: StageAFitTierSpec
): Promise<Blob> {
  const doc = buildStageADocxDocument(params, sme, entry, assets, explicitLayout);
  return Packer.toBlob(doc);
}

export async function downloadStageADocx(
  params: StageADataInput,
  sme: StageASmeInput | null | undefined,
  entry: StageAEntryInput | null | undefined,
  filename: string,
  explicitLayout?: StageAFitTierSpec
): Promise<void> {
  const cleanFilename = filename.endsWith('.docx') ? filename : `${filename.replace(/\.doc$/i, '')}.docx`;
  const assets = await loadBrowserStageADocxAssets();
  const blob = await buildStageADocxBlob(params, sme, entry, assets, explicitLayout);
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = cleanFilename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
