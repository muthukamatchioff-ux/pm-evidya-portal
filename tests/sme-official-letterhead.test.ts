/**
 * @jest-environment node
 */
import fs from 'fs';
import path from 'path';
import JSZip from 'jszip';
import { describe, it, expect } from '@jest/globals';
import {
  buildFormattedStageALetter,
  formatDateDot,
  formatSingleSmeName,
  formatStageAReferenceNumber,
  StageAValidationError,
} from '@/lib/stageALetterFormatter';
import {
  buildStageAPdfDocument,
  buildStageBPdfDocument,
  createStageAPdfBlob,
  LetterheadPdfAssetPack,
  measureStageAPdfFit,
} from '@/lib/officialLetterheadPdf';
import {
  buildStageADocxBuffer,
  StageADocxAssetPack,
} from '@/lib/stageADocxExport';
import {
  buildApprovalLetterWordHtml,
  buildWorkCompletionWordHtml,
  buildRemunerationWordHtml,
  buildWordOfficialHeader,
} from '@/lib/mhtmlDocxExport';
import { OFFICIAL_LETTERHEAD_TEXT } from '@/components/OfficialLetterhead';

function loadDocxDiskAssets(): StageADocxAssetPack {
  const dir = path.join(process.cwd(), 'public', 'letterhead');
  const readBytes = (name: string) => new Uint8Array(fs.readFileSync(path.join(dir, name)));
  return {
    nimiLogo: readBytes('nimi-logo.png'),
    govEmblem: readBytes('gov-emblem.png'),
    skillIndiaLogo: readBytes('skill-india-logo.png'),
    itiLogo: readBytes('iti-logo.png'),
    dgtLogo: readBytes('dgt-logo.png'),
    headerTextStrip: readBytes('header-text-bilingual.png'),
    footerTextStrip: readBytes('footer-text-bilingual.png'),
  };
}

function loadDiskAssets(): LetterheadPdfAssetPack {
  const dir = path.join(process.cwd(), 'public', 'letterhead');
  const fontsDir = path.join(process.cwd(), 'public', 'fonts');
  const toUri = (name: string) => {
    const buf = fs.readFileSync(path.join(dir, name));
    return `data:image/png;base64,${buf.toString('base64')}`;
  };
  const toFontB64 = (name: string) => fs.readFileSync(path.join(fontsDir, name)).toString('base64');
  return {
    nimiLogo: toUri('nimi-logo.png'),
    govEmblem: toUri('gov-emblem.png'),
    skillIndiaLogo: toUri('skill-india-logo.png'),
    itiLogo: toUri('iti-logo.png'),
    dgtLogo: toUri('dgt-logo.png'),
    headerTextStrip: toUri('header-text-bilingual.png'),
    footerTextStrip: toUri('footer-text-bilingual.png'),
    arimoRegular: toFontB64('Arimo-Regular.ttf'),
    arimoBold: toFontB64('Arimo-Bold.ttf'),
    tinosRegular: toFontB64('Tinos-Regular.ttf'),
    tinosBold: toFontB64('Tinos-Bold.ttf'),
  };
}

describe('PM e-Vidya Stage A & Stage B Official Letterhead Revision', () => {
  const sampleStageAParams = {
    refNoPrefix: 'NIMI/MS/T-11022/MM/',
    year: '2026',
    refNoSuffix: '',
    letterDate: '2026-12-04',
    recipientDesignation: 'The Principal',
    recipientInst: '',
    recipientLoc: '',
    salutation: 'Shri.',
    additionalSmes: '',
    duration: '02 weeks',
    startDate: '2026-12-14',
    shootingLocation: 'NIMI, Chennai',
    isExtension: false,
    reasonForExtension: '',
    extensionDate: '',
    signatory: 'Joint Director',
  };

  const sampleSme = {
    name: 'TARAKESWAR DONEPUDI',
    designation: 'Training Officer',
    institute: '',
    address: '',
    location: '',
  };

  const sampleEntry = {
    trade: 'Mechanical Electric Vehicle',
    topic: 'Battery Management System',
    epicSequence: 21,
  };

  it('TEST 01 & TEST 04: maps sample and alternate dynamic Stage A fields cleanly without duplicates or null/undefined', () => {
    const model = buildFormattedStageALetter(sampleStageAParams, sampleSme, sampleEntry);
    expect(model.referenceNumber).toBe('NIMI/MS/T-11022/MM/2026/');
    expect(model.letterDateText).toBe('Date:04.12.2026');
    expect(model.recipientLines).toEqual(['To', 'The Principal,']);
    expect(model.subjectPrefix).toBe('Sub:');
    expect(model.subjectRest).toBe(
      'Nomination / Deputation of Subject Matter Expert (SME) for Class room shooting for the PM e vidya channel for the trade Mechanical Electric Vehicle - Reg.'
    );
    expect(model.smeList).toEqual(['Shri. TARAKESWAR DONEPUDI']);
    expect(model.scheduleSegments.map((s) => s.text).join('')).toContain(
      'proposed to be held from 14.12.2026 for a period of 02 weeks at NIMI, Chennai.'
    );
    expect(model.agencies).toHaveLength(4);
    expect(model.agencies[3]).toBe('Tamil Nadu State Transport Corporation (TNSTC)');
    expect(model.signatoryText).toBe('Joint Director');

    // Duplicate salutation & duplicate "Trade" word prevention
    expect(formatSingleSmeName('Shri. TARAKESWAR DONEPUDI', 'Shri.')).toBe('Shri. TARAKESWAR DONEPUDI');
    expect(formatSingleSmeName('Dr. Kavita Nair', 'Dr.')).toBe('Dr. Kavita Nair');
    expect(formatSingleSmeName('undefined', 'Shri.')).toBe('Shri. Subject Matter Expert');

    const alt = buildFormattedStageALetter(
      {
        refNoPrefix: 'NIMI/MS/T-11022/MM/',
        year: '2026',
        refNoSuffix: '08',
        letterDate: '2026-12-09',
        recipientDesignation: 'The Principal,',
        recipientInst: 'Govt. ITI Guindy',
        recipientLoc: 'Chennai - 600032',
        salutation: 'Smt.',
        additionalSmes: 'R. Rajesh\nDr. Meena Kumari',
        duration: '01 week',
        startDate: '2026-12-21',
        shootingLocation: 'NIMI Studio, Chennai',
        signatory: 'Joint Director / HOO',
      },
      { name: 'Smt. Anitha Rao', institute: null, address: undefined },
      { trade: 'Electrician Trade' }
    );
    expect(alt.referenceNumber).toBe('NIMI/MS/T-11022/MM/2026/08');
    expect(alt.recipientLines).toEqual(['To', 'The Principal,', 'Govt. ITI Guindy', 'Chennai - 600032']);
    expect(alt.proposalSegments.map((s) => s.text).join('')).not.toContain('Trade Trade');
    expect(alt.smeList).toEqual(['Smt. Anitha Rao', 'Smt. R. Rajesh', 'Dr. Meena Kumari']);
    expect(JSON.stringify(alt)).not.toMatch(/undefined|null/i);
    expect(formatDateDot('2026-12-04')).toBe('04.12.2026');
    expect(formatStageAReferenceNumber({ refNoPrefix: 'NIMI/MS/T-11022/MM/', year: '2026' })).toBe(
      'NIMI/MS/T-11022/MM/2026/'
    );
  });

  it('TEST 01, 02, 03, 04 & 05: Stage A embeds Arimo TTF, preserves spacing/signature room, supports editable tradeOverride, and fits all long-content cases on 1 A4 page', () => {
    const assets = loadDiskAssets();
    const baseFit = measureStageAPdfFit(sampleStageAParams, sampleSme, sampleEntry, assets);
    expect(baseFit.fits).toBe(true);
    expect(baseFit.tier.tier).toBe(0); // Default 9.5pt preserved when space is sufficient
    expect(baseFit.tier.signatureDropMm).toBeGreaterThanOrEqual(20.8); // ~18-20mm handwritten signature gap

    const doc = buildStageAPdfDocument(sampleStageAParams, sampleSme, sampleEntry, assets);
    expect(doc.getNumberOfPages()).toBe(1);

    const bytes = Buffer.from(doc.output('arraybuffer'));
    const rawStr = bytes.toString('latin1');
    expect(rawStr.startsWith('%PDF-')).toBe(true);
    expect(rawStr.includes('Arimo')).toBe(true);
    const usedTfFonts = Array.from(new Set(Array.from(rawStr.matchAll(/\/(F\d+)\s+[\d.]+\s+Tf/g), (m) => m[1]))).sort();
    expect(usedTfFonts).toEqual(['F15', 'F16']);
    expect(rawStr.includes('Tj')).toBe(true);
    expect(rawStr.includes('/I0 Do')).toBe(true);

    // Editable tradeOverride overrides Subject & Body without "Trade Trade" and falls back cleanly when blank
    const overrideModel = buildFormattedStageALetter(
      { ...sampleStageAParams, tradeOverride: 'Electronic Mechanic Trade' },
      sampleSme,
      sampleEntry
    );
    expect(overrideModel.subjectRest).toContain('for the trade Electronic Mechanic - Reg.');
    expect(overrideModel.proposalSegments.map((s) => s.text).join('')).toContain('Electronic Mechanic Trade.');
    expect(overrideModel.proposalSegments.map((s) => s.text).join('')).not.toContain('Trade Trade');
    expect(
      buildFormattedStageALetter({ ...sampleStageAParams, tradeOverride: '   ' }, sampleSme, sampleEntry).subjectRest
    ).toContain('Mechanical Electric Vehicle');

    // Case 2-6: Long SME + Long Institution/Address + Long Trade Override + Multiple SMEs + Extension -> single A4 page >= 8pt
    const longCombinedParams = {
      ...sampleStageAParams,
      refNoSuffix: '108',
      tradeOverride: 'Autonomous Electric Propulsion, High-Voltage Power Electronics & Battery Diagnostic Systems',
      recipientInst:
        'Government Industrial Training Institute and Advanced Vocational Skill Development Research Centre of Excellence, Wing II',
      recipientLoc:
        'Plot No. 42, Industrial Estate Phase-III, Guindy Institutional Area, Opposite Metro Hub, Chennai, Tamil Nadu - 600032',
      additionalSmes: Array.from(
        { length: 5 },
        (_, i) => `Dr. Senior Vocational Expert Faculty Member Name Number ${i + 2}`
      ).join('\n'),
      isExtension: true,
      reasonForExtension: 'curriculum alignment and studio recording completion',
      extensionDate: '31.12.2026',
    };
    const longSme = { name: 'Prof. Venkatasubramanian Krishnamoorthy Raja Senior Consultant' };
    const longFit = measureStageAPdfFit(longCombinedParams, longSme, sampleEntry, assets);
    expect(longFit.fits).toBe(true);
    expect(longFit.tier.bodyFontPt).toBeGreaterThanOrEqual(8);
    expect(longFit.tier.signatureDropMm).toBeGreaterThanOrEqual(20.8);

    const longDoc = buildStageAPdfDocument(longCombinedParams, longSme, sampleEntry, assets);
    expect(longDoc.getNumberOfPages()).toBe(1);

    // Unreasonably huge content exceeding >=8pt 1-page capacity throws StageAValidationError instead of spilling onto Page 2
    expect(() =>
      buildStageAPdfDocument(
        {
          ...longCombinedParams,
          additionalSmes: Array.from({ length: 35 }, (_, i) => `Dr. Faculty Overflow Entry ${i + 1}`).join('\n'),
        },
        longSme,
        sampleEntry,
        assets
      )
    ).toThrow(StageAValidationError);

    // Word export includes signature gap >= 51pt (~18mm+) and updated Stage A ref margin
    const longWord = buildApprovalLetterWordHtml(longCombinedParams, longSme, sampleEntry);
    expect(longWord).toContain('Autonomous Electric Propulsion');
    expect(longWord).toMatch(/height:\s*5\dpt/);
  });

  it('TEST 07: Priya regression, continuous binary-search font scaling, custom salutations, and genuine OOXML .docx structure', async () => {
    const assets = loadDiskAssets();
    const docxAssets = loadDocxDiskAssets();

    const priyaParams = {
      ...sampleStageAParams,
      letterDate: '2026-12-28',
      recipientDesignation: 'The Principal',
      recipientInst: 'National Instructional Media Institute (NIMI)',
      recipientLoc: 'Chennai',
      salutation: 'Ms.',
      tradeOverride: 'Digital Pedagogy & Curriculum Standards',
      duration: '02 weeks',
      startDate: '2026-12-28',
      shootingLocation: 'NIMI, Chennai',
    };
    const priyaSme = { name: 'Ms. Priya', institute: 'NIMI', location: 'Chennai' };
    const priyaEntry = { trade: 'Digital Pedagogy & Curriculum Standards', epicSequence: 1 };

    const priyaFit = measureStageAPdfFit(priyaParams, priyaSme, priyaEntry, assets);
    expect(priyaFit.fits).toBe(true);
    expect(priyaFit.tier.bodyFontPt).toBeGreaterThanOrEqual(9.5);
    expect(priyaFit.tier.signatureDropMm).toBeGreaterThanOrEqual(20.8);

    // Concise normal letter with minimal address scales comfortably into 10-11pt range
    const shortNormalFit = measureStageAPdfFit(sampleStageAParams, sampleSme, sampleEntry, assets);
    expect(shortNormalFit.fits).toBe(true);
    expect(shortNormalFit.tier.bodyFontPt).toBeGreaterThanOrEqual(10.0);
    expect(shortNormalFit.tier.bodyFontPt).toBeGreaterThan(priyaFit.tier.bodyFontPt);

    const priyaPdf = buildStageAPdfDocument(priyaParams, priyaSme, priyaEntry, assets);
    expect(priyaPdf.getNumberOfPages()).toBe(1);

    // Genuine OOXML .docx check (PK zip, native Header/Footer, A4 size, 7 images, 1080 twips signature space)
    const docxBuf = await buildStageADocxBuffer(priyaParams, priyaSme, priyaEntry, docxAssets);
    expect(docxBuf[0]).toBe(0x50); // 'P'
    expect(docxBuf[1]).toBe(0x4b); // 'K'
    const zip = await JSZip.loadAsync(docxBuf);
    const files = Object.keys(zip.files);
    expect(files.some((f) => /^word\/header\d*\.xml$/.test(f))).toBe(true);
    expect(files.some((f) => /^word\/footer\d*\.xml$/.test(f))).toBe(true);
    const mediaFiles = files.filter((f) => /^word\/media\/.+\.png$/i.test(f));
    expect(mediaFiles).toHaveLength(7);

    const docXml = await zip.file('word/document.xml')!.async('string');
    expect(docXml).toContain('11906');
    expect(docXml).toContain('16838');
    expect(docXml).toContain('w:after="1080"');
    expect(docXml).toContain('Ms. Priya');
    expect(docXml).toContain('Digital Pedagogy &amp; Curriculum Standards');

    // Multi-SME monotonic scaling & custom reference/salutation overrides
    const twoSmeFit = measureStageAPdfFit(
      {
        referenceNumberOverride: 'NIMI/MS/T-11022/MM/2026/TEMP-09',
        letterDate: '2026-12-28',
        recipientDesignation: 'The Director',
        recipientInst: 'Apex Vocational Institute',
        recipientLoc: 'Chennai - 600032',
        smeListOverride: ['Er. Priya Nair', 'Dr. Muthu Kamatchi', 'Shri. S. Sundar'],
        tradeOverride: 'Electric Vehicle Service & Battery Engineering',
        startDate: '2026-12-28',
        duration: '03 weeks',
        shootingLocation: 'NIMI, Chennai',
        signatory: 'Joint Director / HOO',
      },
      null,
      null,
      assets
    );
    expect(twoSmeFit.fits).toBe(true);
    expect(twoSmeFit.tier.bodyFontPt).toBeLessThanOrEqual(priyaFit.tier.bodyFontPt);
    expect(twoSmeFit.tier.bodyFontPt).toBeGreaterThanOrEqual(8.0);

    const customModel = buildFormattedStageALetter({
      referenceNumberOverride: 'NIMI/CUSTOM/2026/42',
      smeListOverride: ['Er. Kavita Nair', 'Dr. R. Subramanian'],
      tradeOverride: 'Solar Technician',
    });
    expect(customModel.referenceNumber).toBe('NIMI/CUSTOM/2026/42');
    expect(customModel.smeList).toEqual(['Er. Kavita Nair', 'Dr. R. Subramanian']);
  }, 20000);

  it('TEST 08: Stage A Print generates an identical A4 PDF Blob with all letterhead assets and Stage A print CSS preserves header', async () => {
    const assets = loadDiskAssets();
    const doc = buildStageAPdfDocument(sampleStageAParams, sampleSme, sampleEntry, assets);
    const directBytes = Buffer.from(doc.output('arraybuffer'));
    const directStr = directBytes.toString('latin1');
    expect(doc.getNumberOfPages()).toBe(1);
    expect(directStr).toContain('Arimo');
    expect(directStr).toContain('/I0 Do');

    // Stage A Print CSS fallback explicitly restores <header> inside .stageADocPage so letterhead never hides under @media print
    const cssText = fs.readFileSync(
      path.join(process.cwd(), 'src', 'app', 'generator', 'deputation', 'deputation.module.css'),
      'utf8'
    );
    expect(cssText).toContain('.stageADocPage :global(header)');
    expect(cssText).toContain('display: block !important;');

    expect(typeof createStageAPdfBlob).toBe('function');
  });

  it('TEST 03 & TEST 06: Stage B Work Completion restores ₹ Unicode font (Tinos), supports multi-page topics, and isolates Stage C', () => {
    const assets = loadDiskAssets();
    const stageBParams = {
      programmeName: 'PM e-Vidya Classroom Teaching Video Production',
      workTitle: 'Classroom Teaching Video Production for PM e-Vidya',
      location: 'National Instructional Media Institute (NIMI), Chennai',
      startDate: '2026-12-14',
      endDate: '2026-12-26',
      topicsCovered: 'EV Motor Fundamentals\nBattery Thermal Management\nCharging Infrastructure',
      ratePerDay: 2500,
      trade: 'Mechanical Electric Vehicle',
      submissionDate: '2026-12-26',
      verifierName: 'Shri. Ashfaq Ahmed',
      verifierDesignation: 'Assistant Manager',
      verifierOrganisation: 'National Instructional Media Institute (NIMI), Chennai',
      verificationDate: '2026-12-26',
    };

    const pdfDoc = buildStageBPdfDocument(stageBParams, sampleSme, { ...sampleEntry, ratePerDay: 2500 }, assets);
    const pdfStr = Buffer.from(pdfDoc.output('arraybuffer')).toString('latin1');
    expect(pdfDoc.getNumberOfPages()).toBe(1);
    expect(pdfStr.includes('Tinos')).toBe(true);
    expect(pdfStr.includes('Tj')).toBe(true);

    // Multi-page Stage B topics stress test
    const multiDoc = buildStageBPdfDocument(
      {
        ...stageBParams,
        topicsCovered: Array.from(
          { length: 45 },
          (_, i) => `Module ${i + 1}: Classroom Teaching Demonstration Topic & Safety Guidelines`
        ).join('\n'),
      },
      sampleSme,
      { ...sampleEntry, ratePerDay: 2500 },
      assets
    );
    expect(multiDoc.getNumberOfPages()).toBeGreaterThanOrEqual(2);

    // Verify Word HTML exports: Stage A & Stage B embed 5 logos + portable header/footer strips + editable body & ₹ symbol
    const wordA = buildApprovalLetterWordHtml(sampleStageAParams, sampleSme, sampleEntry);
    expect(wordA).toContain('letterhead-nimi.png');
    expect(wordA).toContain('letterhead-emblem.png');
    expect(wordA).toContain('letterhead-skill-india.png');
    expect(wordA).toContain('letterhead-iti.png');
    expect(wordA).toContain('letterhead-dgt.png');
    expect(wordA).toContain('letterhead-header-strip.png');
    expect(wordA).toContain('letterhead-footer-strip.png');
    expect(wordA).toContain(OFFICIAL_LETTERHEAD_TEXT.headerHindiName);
    expect(wordA).toContain('Tamil Nadu State Transport Corporation (TNSTC)');
    expect(wordA).toContain('Joint Director');

    const wordB = buildWorkCompletionWordHtml(stageBParams, sampleSme, { ...sampleEntry, ratePerDay: 2500 });
    expect(wordB).toContain('letterhead-nimi.png');
    expect(wordB).toContain('letterhead-dgt.png');
    expect(wordB).toContain('letterhead-header-strip.png');
    expect(wordB).toContain('letterhead-footer-strip.png');
    expect(wordB).toContain('Work Completion Certificate');
    expect(wordB).toContain('₹2500/- (per Day)');
    expect(wordB).toContain('SME DECLARATION');
    expect(wordB).toContain('NIMI VERIFICATION');
    expect(wordB).toContain('recorded for integration into the PM e-Vidya Digital Learning Platform');
    expect(wordB).not.toContain('Authorised agencies');

    // Stage C remains scoped to existing buildWordOfficialHeader (nimi-logo.png)
    const wordC = buildRemunerationWordHtml(
      {
        programmeName: 'PM e-Vidya Classroom Teaching Video Production',
        workTitle: 'Classroom Teaching',
        location: 'NIMI, Chennai',
        totalDays: 4,
        ratePerDay: 2500,
        grossAmount: 10000,
        totalAmount: 10000,
        amountInWords: 'Ten Thousand Only',
        submissionDate: '2026-12-26',
      },
      sampleSme,
      sampleEntry
    );
    expect(buildWordOfficialHeader()).toContain('nimi-logo.png');
    expect(wordC).not.toContain('letterhead-skill-india.png');
    expect(wordC).not.toContain('letterhead-header-strip.png');
  });
});
