export interface TextSegment {
  text: string;
  bold?: boolean;
}

export interface StageADataInput {
  refNoPrefix?: string;
  year?: string;
  refNoSuffix?: string;
  letterDate?: string;
  recipientDesignation?: string;
  recipientInst?: string;
  recipientLoc?: string;
  salutation?: string;
  additionalSmes?: string;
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

export const STAGE_A_OVERFLOW_MESSAGE =
  'Stage A content exceeds the maximum single-page A4 capacity even at the minimum 8pt font size. Please shorten Additional SMEs, Institution Address, or Trade Name so the Approval Letter fits on one A4 page.';

/**
 * Progressive single-page fitting tiers ordered per release spec:
 * 0: Default reference typography & spacing (used whenever content fits comfortably)
 * 1: Reduce paragraph & section gaps (default font size preserved)
 * 2: Optimise line spacing & numbered-list indentation/spacing (default font size preserved)
 * 3-6: Gradually reduce body font size (9.0pt -> 8.6pt -> 8.2pt -> 8.0pt minimum)
 * Reserved handwritten signature space (~18-20mm) is never collapsed.
 */
export const STAGE_A_FIT_TIERS: readonly StageAFitTierSpec[] = [
  {
    tier: 0,
    label: 'default-9.5pt',
    refFontPt: 10.0,
    subjFontPt: 10.0,
    bodyFontPt: 9.5,
    lineHeightMm: 4.35,
    lineHeightCss: 1.4,
    refGapMm: 7.2,
    recipGapMm: 4.8,
    subjGapMm: 4.0,
    paraGapMm: 3.4,
    listIndentMm: 12.7,
    listItemGapMm: 0.6,
    listAfterGapMm: 3.6,
    closingGapMm: 4.2,
    signatureDropMm: 21.5,
    wordLineHeight: 1.24,
    wordParaBottomPt: 4.0,
    wordHeadGapPt: 4.5,
    wordSubjGapPt: 4.5,
    wordListIndentPt: 30,
    wordSignatureGapPt: 52,
    cssFontPx: 12.6,
    cssRefFontPx: 13.3,
    cssParaMarginPx: 11,
    cssHeaderGapPx: 14,
    cssListIndentPx: 46,
    cssSignatureGapPx: 72,
  },
  {
    tier: 1,
    label: 'compact-gaps-9.5pt',
    refFontPt: 9.8,
    subjFontPt: 9.8,
    bodyFontPt: 9.5,
    lineHeightMm: 4.2,
    lineHeightCss: 1.34,
    refGapMm: 5.6,
    recipGapMm: 3.6,
    subjGapMm: 3.0,
    paraGapMm: 2.5,
    listIndentMm: 11.5,
    listItemGapMm: 0.35,
    listAfterGapMm: 2.7,
    closingGapMm: 3.0,
    signatureDropMm: 21.2,
    wordLineHeight: 1.19,
    wordParaBottomPt: 3.0,
    wordHeadGapPt: 3.5,
    wordSubjGapPt: 3.5,
    wordListIndentPt: 26,
    wordSignatureGapPt: 52,
    cssFontPx: 12.5,
    cssRefFontPx: 13.0,
    cssParaMarginPx: 8,
    cssHeaderGapPx: 10,
    cssListIndentPx: 40,
    cssSignatureGapPx: 71,
  },
  {
    tier: 2,
    label: 'tight-lines-lists-9.5pt',
    refFontPt: 9.6,
    subjFontPt: 9.6,
    bodyFontPt: 9.5,
    lineHeightMm: 3.95,
    lineHeightCss: 1.27,
    refGapMm: 4.8,
    recipGapMm: 2.8,
    subjGapMm: 2.4,
    paraGapMm: 2.0,
    listIndentMm: 9.0,
    listItemGapMm: 0.2,
    listAfterGapMm: 2.0,
    closingGapMm: 2.2,
    signatureDropMm: 21.0,
    wordLineHeight: 1.15,
    wordParaBottomPt: 2.2,
    wordHeadGapPt: 2.8,
    wordSubjGapPt: 2.8,
    wordListIndentPt: 22,
    wordSignatureGapPt: 51,
    cssFontPx: 12.4,
    cssRefFontPx: 12.8,
    cssParaMarginPx: 6,
    cssHeaderGapPx: 8,
    cssListIndentPx: 32,
    cssSignatureGapPx: 70,
  },
  {
    tier: 3,
    label: 'scaled-9.0pt',
    refFontPt: 9.2,
    subjFontPt: 9.2,
    bodyFontPt: 9.0,
    lineHeightMm: 3.72,
    lineHeightCss: 1.23,
    refGapMm: 4.4,
    recipGapMm: 2.4,
    subjGapMm: 2.1,
    paraGapMm: 1.7,
    listIndentMm: 8.5,
    listItemGapMm: 0.15,
    listAfterGapMm: 1.7,
    closingGapMm: 1.9,
    signatureDropMm: 21.0,
    wordLineHeight: 1.16,
    wordParaBottomPt: 2.5,
    wordHeadGapPt: 3.0,
    wordSubjGapPt: 3.0,
    wordListIndentPt: 20,
    wordSignatureGapPt: 52,
    cssFontPx: 12.0,
    cssRefFontPx: 12.2,
    cssParaMarginPx: 5,
    cssHeaderGapPx: 7,
    cssListIndentPx: 30,
    cssSignatureGapPx: 70,
  },
  {
    tier: 4,
    label: 'scaled-8.6pt',
    refFontPt: 8.8,
    subjFontPt: 8.8,
    bodyFontPt: 8.6,
    lineHeightMm: 3.52,
    lineHeightCss: 1.2,
    refGapMm: 4.0,
    recipGapMm: 2.0,
    subjGapMm: 1.8,
    paraGapMm: 1.4,
    listIndentMm: 8.0,
    listItemGapMm: 0.1,
    listAfterGapMm: 1.4,
    closingGapMm: 1.6,
    signatureDropMm: 21.0,
    wordLineHeight: 1.13,
    wordParaBottomPt: 2.0,
    wordHeadGapPt: 2.5,
    wordSubjGapPt: 2.5,
    wordListIndentPt: 18,
    wordSignatureGapPt: 52,
    cssFontPx: 11.4,
    cssRefFontPx: 11.7,
    cssParaMarginPx: 4,
    cssHeaderGapPx: 6,
    cssListIndentPx: 28,
    cssSignatureGapPx: 69,
  },
  {
    tier: 5,
    label: 'scaled-8.2pt',
    refFontPt: 8.4,
    subjFontPt: 8.4,
    bodyFontPt: 8.2,
    lineHeightMm: 3.35,
    lineHeightCss: 1.17,
    refGapMm: 3.6,
    recipGapMm: 1.8,
    subjGapMm: 1.6,
    paraGapMm: 1.2,
    listIndentMm: 7.5,
    listItemGapMm: 0.05,
    listAfterGapMm: 1.2,
    closingGapMm: 1.4,
    signatureDropMm: 21.0,
    wordLineHeight: 1.1,
    wordParaBottomPt: 1.5,
    wordHeadGapPt: 2.0,
    wordSubjGapPt: 2.0,
    wordListIndentPt: 16,
    wordSignatureGapPt: 52,
    cssFontPx: 10.9,
    cssRefFontPx: 11.2,
    cssParaMarginPx: 3,
    cssHeaderGapPx: 5,
    cssListIndentPx: 26,
    cssSignatureGapPx: 69,
  },
  {
    tier: 6,
    label: 'minimum-8.0pt',
    refFontPt: 8.2,
    subjFontPt: 8.2,
    bodyFontPt: 8.0,
    lineHeightMm: 3.18,
    lineHeightCss: 1.14,
    refGapMm: 3.3,
    recipGapMm: 1.5,
    subjGapMm: 1.4,
    paraGapMm: 1.0,
    listIndentMm: 7.0,
    listItemGapMm: 0.0,
    listAfterGapMm: 1.0,
    closingGapMm: 1.2,
    signatureDropMm: 20.8,
    wordLineHeight: 1.07,
    wordParaBottomPt: 1.0,
    wordHeadGapPt: 1.5,
    wordSubjGapPt: 1.5,
    wordListIndentPt: 15,
    wordSignatureGapPt: 51,
    cssFontPx: 10.67,
    cssRefFontPx: 10.9,
    cssParaMarginPx: 2.5,
    cssHeaderGapPx: 4,
    cssListIndentPx: 24,
    cssSignatureGapPx: 68,
  },
] as const;

export class StageAValidationError extends Error {
  constructor(message: string = STAGE_A_OVERFLOW_MESSAGE) {
    super(message);
    this.name = 'StageAValidationError';
  }
}

function estimateLinesForWidth(text: string, fontPt: number, maxWidthMm: number): number {
  if (!text) return 0;
  // Conservative Arimo average glyph advance in mm at fontPt
  const avgCharMm = fontPt * 0.185;
  const charsPerLine = Math.max(20, Math.floor(maxWidthMm / avgCharMm));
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

export function estimateStageAFitResult(
  model: FormattedStageALetterModel,
  maxBudgetMm = 199.8
): {
  fits: boolean;
  tier: StageAFitTierSpec;
  estimatedHeightMm: number;
} {
  // Printable vertical budget below Stage A top ref down to footer buffer
  const MAX_BUDGET_MM = maxBudgetMm;
  const FULL_W_MM = 179.52;

  for (const tier of STAGE_A_FIT_TIERS) {
    const subjText = `${model.subjectPrefix} ${model.subjectRest}`;
    const proposalText = model.proposalSegments.map((s) => s.text).join('');
    const schedText = model.scheduleSegments.map((s) => s.text).join('');
    const supportText = model.supportSegments.map((s) => s.text).join('');
    const remunText = model.remunerationSegments.map((s) => s.text).join('');
    const listW = FULL_W_MM - tier.listIndentMm;

    let h = 0;
    h += tier.refGapMm;
    h += model.recipientLines.reduce((acc, ln) => acc + estimateLinesForWidth(ln, tier.refFontPt, FULL_W_MM) * 4.6, 0);
    h += tier.recipGapMm;
    h += estimateLinesForWidth(subjText, tier.subjFontPt, FULL_W_MM) * 4.6 + tier.subjGapMm;
    h += estimateLinesForWidth(model.introParagraph, tier.bodyFontPt, FULL_W_MM) * tier.lineHeightMm + tier.paraGapMm;
    h += estimateLinesForWidth(proposalText, tier.bodyFontPt, FULL_W_MM) * tier.lineHeightMm + tier.paraGapMm;
    model.smeList.forEach((smeName, idx) => {
      h +=
        estimateLinesForWidth(`${idx + 1}.  ${smeName}`, tier.bodyFontPt, listW) * tier.lineHeightMm +
        (idx === model.smeList.length - 1 ? tier.listAfterGapMm : tier.listItemGapMm);
    });
    h += estimateLinesForWidth(schedText, tier.bodyFontPt, FULL_W_MM) * tier.lineHeightMm + tier.paraGapMm;
    h += estimateLinesForWidth(supportText, tier.bodyFontPt, FULL_W_MM) * tier.lineHeightMm + tier.paraGapMm;
    h += estimateLinesForWidth(remunText, tier.bodyFontPt, FULL_W_MM) * tier.lineHeightMm + Math.max(2.0, tier.paraGapMm - 0.4);
    model.agencies.forEach((agency, idx) => {
      h +=
        estimateLinesForWidth(`${idx + 1}.  ${agency}`, tier.bodyFontPt, listW) * tier.lineHeightMm +
        (idx === model.agencies.length - 1 ? tier.listAfterGapMm : Math.min(0.4, tier.listItemGapMm));
    });
    h += estimateLinesForWidth(model.closingParagraph, tier.bodyFontPt, FULL_W_MM) * tier.lineHeightMm + tier.closingGapMm;
    h += tier.signatureDropMm + 3.0; // Regards -> 18-20mm signature gap -> Signatory baseline + descender margin

    if (h <= MAX_BUDGET_MM) {
      return { fits: true, tier, estimatedHeightMm: h };
    }
  }

  return {
    fits: false,
    tier: STAGE_A_FIT_TIERS[STAGE_A_FIT_TIERS.length - 1],
    estimatedHeightMm: MAX_BUDGET_MM + 1,
  };
}
