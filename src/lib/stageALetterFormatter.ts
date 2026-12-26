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

  const rawTrade = cleanStr(entry?.trade) || 'General';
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
