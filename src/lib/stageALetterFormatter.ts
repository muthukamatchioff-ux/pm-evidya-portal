export interface TextSegment {
  text: string;
  bold?: boolean;
}

export interface StageADataInput {
  refNoPrefix?: string;
  year?: string;
  refNoSuffix?: string;
  referenceNumberOverride?: string;
  letterDate?: string;
  recipientDesignation?: string;
  recipientInst?: string;
  recipientLoc?: string;
  salutation?: string;
  additionalSmes?: string;
  smeListOverride?: string[];
  tradeOverride?: string;
  duration?: string;
  startDate?: string;
  shootingLocation?: string;
  isExtension?: boolean;
  reasonForExtension?: string;
  extensionDate?: string;
  signatory?: string;
}

export interface StageASmeInput {
  name?: string | null;
  designation?: string | null;
  institute?: string | null;
  address?: string | null;
  location?: string | null;
}

export interface StageAEntryInput {
  trade?: string | null;
  topic?: string | null;
  epicSequence?: number | null;
}

const KNOWN_SALUTATION_RE = /^(Shri\.?|Smt\.?|Dr\.?|Mr\.?|Mrs\.?|Ms\.?|Prof\.?|Miss)\s+/i;

export const OFFICIAL_AUTHORISED_TRAVEL_AGENCIES: readonly string[] = [
  'Balmer Lawrie & Company Limited',
  'Ashok Travels & Tours',
  'Indian Railway Catering and Tourism Corporation (IRCTC)',
  'Tamil Nadu State Transport Corporation (TNSTC)',
];

function cleanStr(val: unknown): string {
  if (val === null || val === undefined) return '';
  const s = String(val).replace(/\s+/g, ' ').trim();
  if (!s || s.toLowerCase() === 'undefined' || s.toLowerCase() === 'null') return '';
  return s;
}

export function formatDateDot(dateStr?: string | null): string {
  const cleaned = cleanStr(dateStr);
  if (!cleaned) return '';
  if (/^\d{2}\.\d{2}\.\d{4}$/.test(cleaned)) return cleaned;
  const isoMatch = cleaned.match(/^(\d{4})-(\d{2})-(\d{2})(?:T.*)?$/);
  if (isoMatch) {
    return `${isoMatch[3]}.${isoMatch[2]}.${isoMatch[1]}`;
  }
  const d = new Date(cleaned);
  if (isNaN(d.getTime())) return cleaned;
  return `${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')}.${d.getFullYear()}`;
}

export function splitSalutationAndName(rawName?: string | null, defaultSalutation = 'Shri.'): {
  salutation: string;
  name: string;
} {
  const cleaned = cleanStr(rawName);
  if (!cleaned) {
    return { salutation: cleanStr(defaultSalutation) || 'Shri.', name: 'Subject Matter Expert' };
  }
  const match = cleaned.match(KNOWN_SALUTATION_RE);
  if (match) {
    const extracted = match[1].trim();
    const rest = cleaned.slice(match[0].length).trim();
    if (rest) {
      return { salutation: extracted, name: rest };
    }
  }
  return { salutation: cleanStr(defaultSalutation), name: cleaned };
}

export function formatSingleSmeName(rawName?: string | null, preferredSalutation?: string): string {
  const cleanedName = cleanStr(rawName);
  if (!cleanedName) {
    const sal = cleanStr(preferredSalutation) || 'Shri.';
    return `${sal} Subject Matter Expert`.trim();
  }
  const existingMatch = cleanedName.match(KNOWN_SALUTATION_RE);
  if (existingMatch) {
    const baseName = cleanedName.slice(existingMatch[0].length).trim();
    const chosenSal = cleanStr(preferredSalutation);
    if (chosenSal) {
      return `${chosenSal} ${baseName}`.replace(/\s+/g, ' ').trim();
    }
    return `${existingMatch[1].trim()} ${baseName}`.replace(/\s+/g, ' ').trim();
  }
  const sal = preferredSalutation !== undefined ? cleanStr(preferredSalutation) : 'Shri.';
  return sal ? `${sal} ${cleanedName}`.replace(/\s+/g, ' ').trim() : cleanedName;
}

export function formatStageASmeList(params: StageADataInput, sme?: StageASmeInput | null): string[] {
  if (Array.isArray(params.smeListOverride) && params.smeListOverride.length > 0) {
    const seenOverride = new Set<string>();
    const overrideList: string[] = [];
    for (const rawItem of params.smeListOverride) {
      const item = cleanStr(rawItem);
      if (!item) continue;
      if (!seenOverride.has(item.toLowerCase())) {
        seenOverride.add(item.toLowerCase());
        overrideList.push(item);
      }
    }
    if (overrideList.length > 0) {
      return overrideList;
    }
  }
  const primary = formatSingleSmeName(sme?.name, params.salutation);
  const extraRaw = cleanStr(params.additionalSmes || '');
  if (!extraRaw) {
    return [primary];
  }
  const extraLines = String(params.additionalSmes || '')
    .split(/\r?\n/)
    .map((line) => cleanStr(line))
    .filter(Boolean)
    .map((line) => {
      if (KNOWN_SALUTATION_RE.test(line)) {
        return line;
      }
      const fallbackSal = cleanStr(params.salutation) || 'Shri.';
      return `${fallbackSal} ${line}`.trim();
    });

  const seen = new Set<string>([primary.toLowerCase()]);
  const result = [primary];
  for (const item of extraLines) {
    if (!seen.has(item.toLowerCase())) {
      seen.add(item.toLowerCase());
      result.push(item);
    }
  }
  return result;
}

export function formatStageAReferenceNumber(params: StageADataInput): string {
  const override = String(params.referenceNumberOverride || '').replace(/\s+/g, ' ').trim();
  if (override) {
    return override;
  }
  const rawPrefix = cleanStr(params.refNoPrefix) || 'NIMI/MS/T-11022/MM/';
  const prefix = rawPrefix.endsWith('/') ? rawPrefix : `${rawPrefix}/`;
  const year = cleanStr(params.year) || new Date().getFullYear().toString();
  const suffix = cleanStr(params.refNoSuffix).replace(/^\/+/, '');
  const prefixEndsWithYear = new RegExp(`/${year}/?$`).test(prefix);
  const baseWithYear = prefixEndsWithYear ? (prefix.endsWith('/') ? prefix : `${prefix}/`) : `${prefix}${year}/`;
  return suffix ? `${baseWithYear}${suffix}` : baseWithYear;
}

export function formatRecipientAddressLines(params: StageADataInput, sme?: StageASmeInput | null): string[] {
  const designation = cleanStr(params.recipientDesignation).replace(/,+$/, '') || 'The Principal';
  const inst = cleanStr(params.recipientInst) || cleanStr(sme?.institute);
  const addrRaw = cleanStr(params.recipientLoc) || cleanStr(sme?.address) || cleanStr(sme?.location);

  const lines: string[] = ['To', `${designation},`];
  if (inst) lines.push(inst);
  if (addrRaw && addrRaw.toLowerCase() !== inst.toLowerCase()) {
    lines.push(addrRaw);
  }
  return lines;
}

export interface FormattedStageALetterModel {
  referenceNumber: string;
  letterDateText: string;
  recipientLines: string[];
  subjectPrefix: string;
  subjectRest: string;
  introParagraph: string;
  proposalSegments: TextSegment[];
  smeList: string[];
  scheduleSegments: TextSegment[];
  supportSegments: TextSegment[];
  remunerationSegments: TextSegment[];
  agencies: readonly string[];
  closingParagraph: string;
  regardsText: string;
  signatoryText: string;
}

export function buildFormattedStageALetter(
  params: StageADataInput,
  sme?: StageASmeInput | null,
  entry?: StageAEntryInput | null
): FormattedStageALetterModel {
  const referenceNumber = formatStageAReferenceNumber(params);
  const letterDate = formatDateDot(params.letterDate);
  const recipientLines = formatRecipientAddressLines(params, sme);

  const rawTrade = cleanStr(params.tradeOverride) || cleanStr(entry?.trade) || 'General';
  const tradeForBody = /\btrade$/i.test(rawTrade) ? rawTrade : `${rawTrade} Trade`;
  const tradeForSub = rawTrade.replace(/\s+trade$/i, '').trim() || rawTrade;

  const startDate = formatDateDot(params.startDate);
  const duration = cleanStr(params.duration) || '02 weeks';
  const shootingLocation = cleanStr(params.shootingLocation) || 'NIMI, Chennai';
  const extensionTail =
    params.isExtension
      ? ` (extended due to ${cleanStr(params.reasonForExtension) || 'administrative reasons'} till ${formatDateDot(params.extensionDate) || 'the completion date'} based on confirmation of the SME)`
      : '';

  return {
    referenceNumber,
    letterDateText: letterDate ? `Date:${letterDate}` : 'Date:',
    recipientLines,
    subjectPrefix: 'Sub:',
    subjectRest: `Nomination / Deputation of Subject Matter Expert (SME) for Class room shooting for the PM e vidya channel for the trade ${tradeForSub} - Reg.`,
    introParagraph:
      'The National Instructional Media Institute (NIMI), functioning under the Ministry of Skill Development & Entrepreneurship, Government of India, is the nodal agency for the 06 PM e Vidya channels, engaged in the development of e-Learning content for various trades offered through Industrial Training Institutes (ITIs) and other skill development programmes.',
    proposalSegments: [
      { text: 'In connection with the development of PM e-Vidya digital content, ' },
      { text: 'NIMI proposes to undertake classroom video shoots', bold: true },
      { text: ' for the ' },
      { text: tradeForBody, bold: true },
      {
        text: '. It is kindly requested to Nominate / Depute the below mentioned SME for the Digital content Development for PM eVidya channels at NIMI Chennai.',
      },
    ],
    smeList: formatStageASmeList(params, sme),
    scheduleSegments: [
      { text: 'The video shoot is ' },
      {
        text: `proposed to be held from ${startDate || 'TBD'} for a period of ${duration} at ${shootingLocation}${extensionTail}.`,
        bold: true,
      },
    ],
    supportSegments: [
      {
        text: 'The Subject Matter Expert shall extend academic and technical support for the classroom teaching session, including content delivery, validation of instructional materials, and other activities required for the successful production of the ',
      },
      { text: 'PM e-Vidya programme.', bold: true },
      {
        text: ' The SME is requested to coordinate closely with the concerned PM e-Vidya and NIMI officials regarding the content, presentation methodology, reporting schedule, and other technical requirements for the classroom teaching shoot.',
      },
    ],
    remunerationSegments: [
      { text: 'The remuneration / honorarium', bold: true },
      { text: ' for the assignment, along with reimbursement of ' },
      { text: 'Travelling Allowance (TA) / Accommodation', bold: true },
      { text: ' shall be paid by NIMI as per the prevailing ' },
      { text: 'NCERT norms,', bold: true },
      { text: ' subject to submission of original travel tickets, boarding passes, and other supporting documents. ' },
      { text: 'Reimbursement of travel tickets/bills', bold: true },
      { text: ' will be admissible ' },
      {
        text: 'only if the tickets are booked through any of the following authorised agencies:',
        bold: true,
      },
    ],
    agencies: OFFICIAL_AUTHORISED_TRAVEL_AGENCIES,
    closingParagraph:
      'Your kind cooperation and valuable support towards the development of quality e-content for the Skill Development ecosystem will be highly solicited.',
    regardsText: 'Regards',
    signatoryText: cleanStr(params.signatory) || 'Joint Director',
  };
}

export interface StageAFitTierSpec {
  tier: number;
  label: string;
  refFontPt: number;
  subjFontPt: number;
  bodyFontPt: number;
  lineHeightMm: number;
  lineHeightCss: number;
  refGapMm: number;
  recipGapMm: number;
  subjGapMm: number;
  paraGapMm: number;
  listIndentMm: number;
  listItemGapMm: number;
  listAfterGapMm: number;
  closingGapMm: number;
  signatureDropMm: number;
  wordLineHeight: number;
  wordParaBottomPt: number;
  wordHeadGapPt: number;
  wordSubjGapPt: number;
  wordListIndentPt: number;
  wordSignatureGapPt: number;
  cssFontPx: number;
  cssRefFontPx: number;
  cssParaMarginPx: number;
  cssHeaderGapPx: number;
  cssListIndentPx: number;
  cssSignatureGapPx: number;
}

export type StageALayoutSpec = StageAFitTierSpec;

export const STAGE_A_MIN_BODY_FONT_PT = 8.0;
export const STAGE_A_MAX_BODY_FONT_PT = 10.75;

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Computes a continuous Stage A layout specification for a given body font size [8.0..10.75pt]
 * and optional spacing compaction factor [0..1] (used only at 8.0pt before rejecting overflow).
 * Region A (Header), Region C (Footer), and the 18-20mm handwritten signature space never shrink.
 */
export function computeStageALayoutSpec(bodyFontPt: number, compaction = 0): StageAFitTierSpec {
  const f = Math.max(STAGE_A_MIN_BODY_FONT_PT, Math.min(STAGE_A_MAX_BODY_FONT_PT, round2(bodyFontPt)));
  const c = Math.max(0, Math.min(1, compaction));
  const scaleT = (STAGE_A_MAX_BODY_FONT_PT - f) / (STAGE_A_MAX_BODY_FONT_PT - STAGE_A_MIN_BODY_FONT_PT); // 0 at 10.75pt, 1 at 8.0pt

  const baseLineHeightCss = lerp(1.42, 1.24, scaleT);
  const lineHeightCss = round2(lerp(baseLineHeightCss, 1.13, c));
  const ptToMm = 25.4 / 72; // 0.352778 mm/pt
  const lineHeightMm = round2(f * ptToMm * lineHeightCss);

  const refFontPt = round2(Math.max(8.15, f + (f >= 9.2 ? 0.35 : 0.25) - c * 0.1));
  const subjFontPt = refFontPt;

  const refGapMm = round2(lerp(lerp(6.8, 4.4, scaleT), 3.1, c));
  const recipGapMm = round2(lerp(lerp(4.6, 2.7, scaleT), 1.4, c));
  const subjGapMm = round2(lerp(lerp(3.8, 2.3, scaleT), 1.3, c));
  const paraGapMm = round2(lerp(lerp(3.6, 1.9, scaleT), 0.9, c));
  const listIndentMm = round2(lerp(lerp(12.7, 8.8, scaleT), 6.8, c));
  const listItemGapMm = round2(lerp(lerp(0.6, 0.2, scaleT), 0.0, c));
  const listAfterGapMm = round2(lerp(lerp(3.5, 1.8, scaleT), 0.9, c));
  const closingGapMm = round2(lerp(lerp(4.0, 2.2, scaleT), 1.1, c));
  // Permanently preserve 18-20mm handwritten signature space below Regards
  const signatureDropMm = 21.2;

  const mmToPt = 72 / 25.4;
  const wordLineHeight = round2(Math.max(1.06, lineHeightCss - 0.11));
  const wordParaBottomPt = round2(Math.max(1.2, paraGapMm * mmToPt * 0.65));
  const wordHeadGapPt = round2(Math.max(1.5, recipGapMm * mmToPt * 0.6));
  const wordSubjGapPt = round2(Math.max(1.5, subjGapMm * mmToPt * 0.65));
  const wordListIndentPt = round2(listIndentMm * mmToPt * 0.85);
  const wordSignatureGapPt = 54; // 54pt = 1080 twips = 19.05mm clear signature gap

  const ptToCssPx = 96 / 72; // 1.3333 px/pt
  const cssFontPx = round2(f * ptToCssPx);
  const cssRefFontPx = round2(refFontPt * ptToCssPx);
  const cssParaMarginPx = round2(paraGapMm * 3.3);
  const cssHeaderGapPx = round2(recipGapMm * 3.1);
  const cssListIndentPx = round2(listIndentMm * 3.5);
  const cssSignatureGapPx = 72; // 72px = 19.05mm clear signature gap

  const tierIdx = f >= 10.0 ? 0 : f >= 9.5 ? 1 : f >= 9.0 ? 3 : f >= 8.5 ? 4 : f > 8.05 ? 5 : 6;
  return {
    tier: tierIdx,
    label: c > 0 ? `compacted-${f.toFixed(2)}pt` : `adaptive-${f.toFixed(2)}pt`,
    refFontPt,
    subjFontPt,
    bodyFontPt: f,
    lineHeightMm,
    lineHeightCss,
    refGapMm,
    recipGapMm,
    subjGapMm,
    paraGapMm,
    listIndentMm,
    listItemGapMm,
    listAfterGapMm,
    closingGapMm,
    signatureDropMm,
    wordLineHeight,
    wordParaBottomPt,
    wordHeadGapPt,
    wordSubjGapPt,
    wordListIndentPt,
    wordSignatureGapPt,
    cssFontPx,
    cssRefFontPx,
    cssParaMarginPx,
    cssHeaderGapPx,
    cssListIndentPx,
    cssSignatureGapPx,
  };
}

/**
 * Binary-searches the largest readable body font size in [8.0pt, 10.75pt] whose measured
 * rendered end Y coordinate stays within maxYMm. Only if 8.0pt uncompressed overflows does
 * it binary-search paragraph compaction [0..1] at 8.0pt before rejecting overflow.
 */
export function runStageABinarySearchFit(
  measureEndYMm: (spec: StageAFitTierSpec) => number,
  maxYMm: number
): {
  fits: boolean;
  spec: StageAFitTierSpec;
  finalYMm: number;
  overflowMessage?: string;
} {
  // 1. Fast path: try maximum comfortable font size (10.75pt)
  const maxSpec = computeStageALayoutSpec(STAGE_A_MAX_BODY_FONT_PT, 0);
  const maxEndY = measureEndYMm(maxSpec);
  if (maxEndY <= maxYMm) {
    return { fits: true, spec: maxSpec, finalYMm: maxEndY };
  }

  // 2. Check uncompressed minimum readable font (8.0pt, compaction = 0)
  const minUncompSpec = computeStageALayoutSpec(STAGE_A_MIN_BODY_FONT_PT, 0);
  const minUncompEndY = measureEndYMm(minUncompSpec);

  if (minUncompEndY <= maxYMm) {
    // Binary search bodyFontPt in [8.0, 10.75] (0.05pt steps)
    let lo = STAGE_A_MIN_BODY_FONT_PT;
    let hi = STAGE_A_MAX_BODY_FONT_PT;
    let bestSpec = minUncompSpec;
    let bestEndY = minUncompEndY;

    for (let iter = 0; iter < 12 && hi - lo > 0.04; iter++) {
      const mid = Math.floor(((lo + hi) / 2) * 20) / 20;
      const clampedMid = mid <= lo ? Math.min(hi, round2(lo + 0.05)) : mid;
      const candidate = computeStageALayoutSpec(clampedMid, 0);
      const endY = measureEndYMm(candidate);
      if (endY <= maxYMm) {
        bestSpec = candidate;
        bestEndY = endY;
        lo = candidate.bodyFontPt;
      } else {
        hi = candidate.bodyFontPt;
      }
    }

    return { fits: true, spec: bestSpec, finalYMm: bestEndY };
  }

  // 3. Binary search compaction in [0, 1] at minimum readable 8.0pt font
  const minCompSpec = computeStageALayoutSpec(STAGE_A_MIN_BODY_FONT_PT, 1);
  const minCompEndY = measureEndYMm(minCompSpec);
  if (minCompEndY > maxYMm) {
    return {
      fits: false,
      spec: minCompSpec,
      finalYMm: minCompEndY,
      overflowMessage: STAGE_A_OVERFLOW_MESSAGE,
    };
  }

  let loC = 0;
  let hiC = 1;
  let bestSpec = minCompSpec;
  let bestEndY = minCompEndY;
  for (let iter = 0; iter < 8; iter++) {
    const midC = round2((loC + hiC) / 2);
    const candidate = computeStageALayoutSpec(STAGE_A_MIN_BODY_FONT_PT, midC);
    const endY = measureEndYMm(candidate);
    if (endY <= maxYMm) {
      bestSpec = candidate;
      bestEndY = endY;
      hiC = midC;
    } else {
      loC = midC;
    }
  }

  return { fits: true, spec: bestSpec, finalYMm: bestEndY };
}

export const STAGE_A_OVERFLOW_MESSAGE =
  'Stage A content exceeds the maximum single-page A4 capacity even at the minimum 8pt font size. Please shorten Additional SMEs, Institution Address, or Trade Name so the Approval Letter fits on one A4 page.';

/**
 * Representative fitting tiers backed by computeStageALayoutSpec for legacy consumers & tests.
 */
export const STAGE_A_FIT_TIERS: readonly StageAFitTierSpec[] = [
  computeStageALayoutSpec(10.5, 0),
  computeStageALayoutSpec(9.75, 0),
  computeStageALayoutSpec(9.5, 0),
  computeStageALayoutSpec(9.0, 0),
  computeStageALayoutSpec(8.6, 0),
  computeStageALayoutSpec(8.2, 0),
  computeStageALayoutSpec(8.0, 1),
] as const;

export class StageAValidationError extends Error {
  constructor(message: string = STAGE_A_OVERFLOW_MESSAGE) {
    super(message);
    this.name = 'StageAValidationError';
  }
}

function estimateLinesForWidth(text: string, fontPt: number, maxWidthMm: number): number {
  if (!text) return 0;
  // Slightly conservative Arimo/Arial average glyph advance in mm at fontPt
  const upperCount = (text.match(/[A-Z]/g) || []).length;
  const upperRatio = text.length > 0 ? upperCount / text.length : 0;
  const factor = upperRatio > 0.35 ? 0.21 : 0.188;
  const avgCharMm = fontPt * factor;
  const charsPerLine = Math.max(18, Math.floor(maxWidthMm / avgCharMm));
  const words = text.trim().split(/\s+/).filter(Boolean);
  let lines = 1;
  let col = 0;
  for (const w of words) {
    const add = (col === 0 ? 0 : 1) + w.length;
    if (col > 0 && col + add > charsPerLine) {
      lines += 1;
      col = w.length;
    } else {
      col += add;
    }
  }
  return lines;
}

export function estimateStageALetterHeightMm(
  model: FormattedStageALetterModel,
  tier: StageAFitTierSpec
): number {
  const FULL_W_MM = 179.52;
  const subjText = `${model.subjectPrefix} ${model.subjectRest}`;
  const proposalText = model.proposalSegments.map((s) => s.text).join('');
  const schedText = model.scheduleSegments.map((s) => s.text).join('');
  const supportText = model.supportSegments.map((s) => s.text).join('');
  const remunText = model.remunerationSegments.map((s) => s.text).join('');
  const listW = FULL_W_MM - tier.listIndentMm;
  const headLineMm = round2(tier.refFontPt * (25.4 / 72) * Math.min(1.36, tier.lineHeightCss));

  let h = 0;
  h += tier.refGapMm;
  h += model.recipientLines.reduce((acc, ln) => acc + estimateLinesForWidth(ln, tier.refFontPt, FULL_W_MM) * headLineMm, 0);
  h += tier.recipGapMm;
  h += estimateLinesForWidth(subjText, tier.subjFontPt, FULL_W_MM) * headLineMm + tier.subjGapMm;
  h += estimateLinesForWidth(model.introParagraph, tier.bodyFontPt, FULL_W_MM) * tier.lineHeightMm + tier.paraGapMm;
  h += estimateLinesForWidth(proposalText, tier.bodyFontPt, FULL_W_MM) * tier.lineHeightMm + tier.paraGapMm;
  model.smeList.forEach((smeName, idx) => {
    h +=
      estimateLinesForWidth(`${idx + 1}.  ${smeName}`, tier.bodyFontPt, listW) * tier.lineHeightMm +
      (idx === model.smeList.length - 1 ? tier.listAfterGapMm : tier.listItemGapMm);
  });
  h += estimateLinesForWidth(schedText, tier.bodyFontPt, FULL_W_MM) * tier.lineHeightMm + tier.paraGapMm;
  h += estimateLinesForWidth(supportText, tier.bodyFontPt, FULL_W_MM) * tier.lineHeightMm + tier.paraGapMm;
  h += estimateLinesForWidth(remunText, tier.bodyFontPt, FULL_W_MM) * tier.lineHeightMm + Math.max(1.5, tier.paraGapMm - 0.3);
  model.agencies.forEach((agency, idx) => {
    h +=
      estimateLinesForWidth(`${idx + 1}.  ${agency}`, tier.bodyFontPt, listW) * tier.lineHeightMm +
      (idx === model.agencies.length - 1 ? tier.listAfterGapMm : Math.min(0.4, tier.listItemGapMm));
  });
  h += estimateLinesForWidth(model.closingParagraph, tier.bodyFontPt, FULL_W_MM) * tier.lineHeightMm + tier.closingGapMm;
  h += tier.signatureDropMm + 3.5; // Regards -> 18-20mm signature gap -> Signatory baseline + descender margin
  return h;
}

export function estimateStageAFitResult(
  model: FormattedStageALetterModel,
  maxBudgetMm = 197.5
): {
  fits: boolean;
  tier: StageAFitTierSpec;
  estimatedHeightMm: number;
} {
  const result = runStageABinarySearchFit(
    (spec) => estimateStageALetterHeightMm(model, spec),
    maxBudgetMm
  );
  return {
    fits: result.fits,
    tier: result.spec,
    estimatedHeightMm: result.finalYMm,
  };
}
