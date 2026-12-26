import {
  buildFormattedStageALetter,
  estimateStageAFitResult,
  STAGE_A_FIT_TIERS,
  STAGE_A_OVERFLOW_MESSAGE,
  StageAValidationError,
  TextSegment,
} from '@/lib/stageALetterFormatter';

/**
 * MHTML Document Export Utility for Microsoft Word (.doc)
 * Generates Word-compatible documents with embedded MIME base64 images (NIMI logo),
 * table-based column layouts (matching flexbox previews), and A4 1-page formatting.
 */

export interface MhtmlEmbeddedImage {
  contentLocation: string;
  base64: string;
  contentType?: string;
}

async function fetchBase64Asset(url: string): Promise<string> {
  try {
    const res = await fetch(url);
    if (!res.ok) return '';
    const blob = await res.blob();
    return await new Promise((resolve) => {
      const reader = new FileReader();
      reader.onloadend = () => {
        const result = reader.result as string;
        resolve(result.replace(/^data:image\/[^;]+;base64,/, ''));
      };
      reader.onerror = () => resolve('');
      reader.readAsDataURL(blob);
    });
  } catch {
    return '';
  }
}

export async function getLogoBase64(): Promise<string> {
  return fetchBase64Asset('/nimi-logo.png');
}

export async function getOfficialLetterheadImagesBase64(): Promise<MhtmlEmbeddedImage[]> {
  const specs = [
    { url: '/letterhead/nimi-logo.png', loc: 'letterhead-nimi.png' },
    { url: '/letterhead/gov-emblem.png', loc: 'letterhead-emblem.png' },
    { url: '/letterhead/skill-india-logo.png', loc: 'letterhead-skill-india.png' },
    { url: '/letterhead/iti-logo.png', loc: 'letterhead-iti.png' },
    { url: '/letterhead/dgt-logo.png', loc: 'letterhead-dgt.png' },
    { url: '/letterhead/header-text-bilingual.png', loc: 'letterhead-header-strip.png' },
    { url: '/letterhead/footer-text-bilingual.png', loc: 'letterhead-footer-strip.png' },
  ];
  const encoded = await Promise.all(specs.map((s) => fetchBase64Asset(s.url)));
  return specs
    .map((s, idx) => ({
      contentLocation: s.loc,
      base64: encoded[idx],
      contentType: 'image/png',
    }))
    .filter((img) => Boolean(img.base64));
}

export function exportMhtmlWordDocument(
  htmlBody: string,
  filename: string,
  logoBase64?: string,
  additionalImages?: MhtmlEmbeddedImage[]
) {
  const boundary = '----=_Part_PM_EVIDYA_NIMI';
  const cleanFilename = filename.endsWith('.doc') ? filename : `${filename}.doc`;

  const mhtml: string[] = [
    'MIME-Version: 1.0',
    `Content-Type: multipart/related; type="text/html"; boundary="${boundary}"`,
    '',
    `--${boundary}`,
    'Content-Type: text/html; charset="utf-8"',
    'Content-Transfer-Encoding: 8bit',
    '',
    '<!DOCTYPE html>',
    '<html xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40">',
    '<head>',
    '<meta charset="utf-8">',
    `<title>${cleanFilename.replace(/\.doc$/, '')}</title>`,
    '<!--[if gte mso 9]>',
    '<xml>',
    '  <w:WordDocument>',
    '    <w:View>Print</w:View>',
    '    <w:Zoom>100</w:Zoom>',
    '    <w:DoNotOptimizeForBrowser/>',
    '  </w:WordDocument>',
    '</xml>',
    '<![endif]-->',
    '<style>',
    '  @page WordSection1 {',
    '    size: 210mm 297mm;',
    '    margin: 5.5mm 14mm 4.5mm 14mm;',
    '    mso-header-margin: 4mm;',
    '    mso-footer-margin: 4mm;',
    '    mso-paper-source: 0;',
    '  }',
    '  div.WordSection1 {',
    '    page: WordSection1;',
    '    font-family: "Times New Roman", Times, serif;',
    '    font-size: 10pt;',
    '    color: #000000;',
    '    line-height: 1.35;',
    '  }',
    '  body {',
    '    font-family: "Times New Roman", Times, serif;',
    '    font-size: 10pt;',
    '    color: #000000;',
    '    line-height: 1.35;',
    '    margin: 0;',
    '    padding: 0;',
    '  }',
    '  p {',
    '    margin: 0 0 6pt 0;',
    '    text-align: justify;',
    '  }',
    '  table {',
    '    border-collapse: collapse;',
    '    width: 100%;',
    '    mso-table-lspace: 0pt;',
    '    mso-table-rspace: 0pt;',
    '  }',
    '  th, td {',
    '    vertical-align: top;',
    '    font-family: "Times New Roman", Times, serif;',
    '  }',
    '  .official-header-tbl {',
    '    width: 100%;',
    '    border: none;',
    '    border-bottom: 2pt solid #000080;',
    '    margin-bottom: 10pt;',
    '    padding-bottom: 6pt;',
    '  }',
    '  .official-footer {',
    '    border-top: 1pt dashed #000000;',
    '    padding-top: 6pt;',
    '    margin-top: 12pt;',
    '    text-align: center;',
    '    font-size: 7.5pt;',
    '    line-height: 1.25;',
    '    color: #333333;',
    '  }',
    '</style>',
    '</head>',
    '<body>',
    '<div class="WordSection1">',
    htmlBody,
    '</div>',
    '</body>',
    '</html>',
    ''
  ];

  if (logoBase64) {
    mhtml.push(
      `--${boundary}`,
      'Content-Type: image/png',
      'Content-Transfer-Encoding: base64',
      'Content-Location: nimi-logo.png',
      '',
      logoBase64,
      ''
    );
  }

  if (additionalImages && additionalImages.length > 0) {
    for (const img of additionalImages) {
      if (!img.base64) continue;
      mhtml.push(
        `--${boundary}`,
        `Content-Type: ${img.contentType || 'image/png'}`,
        'Content-Transfer-Encoding: base64',
        `Content-Location: ${img.contentLocation}`,
        '',
        img.base64,
        ''
      );
    }
  }

  mhtml.push(`--${boundary}--`);

  const fullMhtmlText = mhtml.join('\r\n');
  const blob = new Blob([fullMhtmlText], { type: 'application/msword;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = cleanFilename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

/**
 * Builds the official NIMI header HTML for Word documents.
 */
export function buildWordOfficialHeader(): string {
  return `
    <table class="official-header-tbl" style="width: 100%; border-collapse: collapse; border-bottom: 2pt solid #000080; margin-bottom: 10pt; padding-bottom: 6pt;">
      <tr>
        <td style="width: 82%; text-align: center; vertical-align: middle; border: none;">
          <div style="font-family: 'Times New Roman', serif; font-size: 15pt; font-weight: bold; color: #000080; margin: 0; letter-spacing: 0.5pt;">NATIONAL INSTRUCTIONAL MEDIA INSTITUTE</div>
          <div style="font-family: 'Times New Roman', serif; font-size: 10.5pt; font-weight: bold; color: #000080; margin: 2pt 0;">(AN AUTONOMOUS INSTITUTION)</div>
          <div style="font-family: 'Times New Roman', serif; font-size: 9.5pt; color: #000080; margin: 1pt 0;">Ministry of Skill Development &amp; Entrepreneurship, Government of India</div>
          <div style="font-family: 'Times New Roman', serif; font-size: 8pt; color: #000080; margin: 1pt 0;">Post Box No.3142, CTI Campus, Guindy Industrial Estate, Guindy, Chennai - 600 032.</div>
          <div style="font-family: 'Times New Roman', serif; font-size: 8pt; color: #000080; font-weight: bold; margin: 1pt 0;">Office: 044-2250 0657, 044-2250 0248 | Director: 044-2250 0256 | E-mail: chennai-nimi@nic.in</div>
        </td>
        <td style="width: 18%; text-align: right; vertical-align: middle; border: none;">
          <img src="nimi-logo.png" width="115" height="48" style="width: 115px; height: auto;" alt="NIMI Logo" />
        </td>
      </tr>
    </table>
  `;
}

/**
 * Builds the official NIMI bilingual footer HTML for Word documents.
 */
export function buildWordOfficialFooter(): string {
  return `
    <div class="official-footer">
      <div>पो. बा. संख्या 3142, सीटीआई कैम्पस, गिंडी इंडस्ट्रियल एस्टेट, गिंडी, चेन्नई-600032./Post Box No. 3142, CTI Campus,</div>
      <div>Guindy Industrial Estate, Guindy, Chennai – 600032. <strong>कार्यालय/Office:</strong> 044-2250 0657, 044-22500248,</div>
      <div><strong>निदेशक /Director-</strong> 044-2250 0256. <strong>ई-मेल/E-mail :</strong> <u>chennai-nimi@nic.in</u></div>
    </div>
  `;
}

/**
 * Scoped exclusively to Stage A (Approval Letter) & Stage B (Work Completion Certificate):
 * Revised Government of India NIMI official letterhead & bilingual footer matching reference PDF.
 * Embeds portable high-resolution bilingual Hindi/English letterhead strips alongside all 5 logos
 * so Word rendering is identical across systems regardless of installed Devanagari fonts, while the
 * document body remains 100% editable Word HTML text.
 */
export function buildOfficialLetterheadWordHeader(): string {
  return `
    <table style="width: 100%; border-collapse: collapse; border: none; border-bottom: 1.5pt solid #28277E; margin-bottom: 6pt; padding-bottom: 3pt;">
      <tr>
        <td style="width: 24%; text-align: left; vertical-align: bottom; border: none; padding: 0 2pt 1pt 0;">
          <img src="letterhead-nimi.png" width="114" height="43" style="width: 114px; height: 43px;" alt="NIMI Logo" />
        </td>
        <td style="width: 52%; text-align: center; vertical-align: top; border: none; padding: 0;">
          <img src="letterhead-emblem.png" width="44" height="54" style="width: 44px; height: 54px;" alt="Government of India National Emblem" />
        </td>
        <td style="width: 24%; text-align: right; vertical-align: middle; border: none; padding: 0 0 1pt 2pt;">
          <img src="letterhead-skill-india.png" width="88" height="70" style="width: 88px; height: 70px;" alt="Skill India Logo" />
        </td>
      </tr>
      <tr>
        <td colspan="3" style="text-align: center; vertical-align: top; border: none; padding: 1pt 0 3pt 0;">
          <img src="letterhead-header-strip.png" width="636" height="105" style="width: 636px; height: 105px;" alt="राष्ट्रीय अनुदेशात्मक माध्यम संस्थान / NATIONAL INSTRUCTIONAL MEDIA INSTITUTE / एक स्वायत्त संस्थान (An Autonomous Institution) / कौशल विकास एवं उद्यमिता मंत्रालय / Ministry of Skill Development and Entrepreneurship / भारत सरकार / Government of India" />
        </td>
      </tr>
    </table>
  `;
}

export function buildOfficialLetterheadWordFooter(): string {
  return `
    <table style="width: 100%; border-collapse: collapse; border: none; border-top: 1.5pt solid #28277E; margin-top: 5pt; padding-top: 3pt;">
      <tr>
        <td style="width: 16%; text-align: left; vertical-align: middle; border: none; padding: 3pt 2pt 0 0;">
          <img src="letterhead-iti.png" width="88" height="46" style="width: 88px; height: 46px;" alt="Industrial Training Institute Logo" />
        </td>
        <td style="width: 68%; text-align: center; vertical-align: middle; border: none; padding: 3pt 4pt 0 4pt;">
          <img src="letterhead-footer-strip.png" width="440" height="57" style="width: 440px; height: 57px;" alt="सीटीआई कैंपस, गिंडी, चेन्नई - 600 032 / Post Box No. 3142, CTI Campus, Guindy, Chennai - 600 032 / कार्यालय/Office : 044 - 2250 0657, 044 - 2250 0248 / निदेशक/Director : 044 - 2250 0256. ई-मेल/E-mail : chennai-nimi@nic.in" />
        </td>
        <td style="width: 16%; text-align: right; vertical-align: middle; border: none; padding: 3pt 0 0 2pt;">
          <img src="letterhead-dgt.png" width="86" height="64" style="width: 86px; height: 64px;" alt="Directorate General of Training Logo" />
        </td>
      </tr>
    </table>
    <div style="font-size: 1pt; line-height: 1pt; margin: 0; padding: 0;">&nbsp;</div>
  `;
}

function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderSegmentsHtml(segments: TextSegment[]): string {
  return segments
    .map((seg) => {
      const escaped = escapeHtml(seg.text);
      return seg.bold ? `<strong>${escaped}</strong>` : escaped;
    })
    .join('');
}

/**
 * Builds Word HTML for Stage A: Approval Letter (Revised Official Reference Layout)
 */
export function buildApprovalLetterWordHtml(
  params: any,
  sme: any,
  entry: any,
  explicitFitTier?: number
): string {
  const model = buildFormattedStageALetter(params || {}, sme, entry);
  // Word's 2-row letterhead & footer tables use slightly more height (~182mm budget for body)
  const est = estimateStageAFitResult(model, 182.0);
  if (explicitFitTier === undefined && !est.fits) {
    throw new StageAValidationError(STAGE_A_OVERFLOW_MESSAGE);
  }
  const tierIndex =
    explicitFitTier !== undefined
      ? Math.min(Math.max(explicitFitTier, est.tier.tier), STAGE_A_FIT_TIERS.length - 1)
      : est.tier.tier;
  const tier = STAGE_A_FIT_TIERS[tierIndex];

  const refPt = `${tier.refFontPt}pt`;
  const bodyPt = `${tier.bodyFontPt}pt`;
  const lh = String(tier.wordLineHeight);
  const pBot = `${tier.wordParaBottomPt}pt`;
  const headGap = `${tier.wordHeadGapPt}pt`;
  const subjGap = `${tier.wordSubjGapPt}pt`;
  const listIndent = `${tier.wordListIndentPt}pt`;
  const sigGap = `${tier.wordSignatureGapPt}pt`;

  return `
    ${buildOfficialLetterheadWordHeader()}

    <div style="margin-top: -3pt;">
      <table style="width: 100%; border: none; margin-bottom: ${headGap}; font-family: Arial, sans-serif; font-size: ${refPt}; font-weight: bold; color: #000000;">
        <tr>
          <td align="left" style="border: none;">${escapeHtml(model.referenceNumber)}</td>
          <td align="right" style="border: none;">${escapeHtml(model.letterDateText)}</td>
        </tr>
      </table>

      <div style="margin-bottom: ${headGap}; line-height: ${lh}; font-family: Arial, sans-serif; font-size: ${refPt}; font-weight: bold; color: #000000;">
        ${model.recipientLines.map((line) => `<div>${escapeHtml(line)}</div>`).join('')}
      </div>

      <p style="margin-bottom: ${subjGap}; line-height: ${lh}; font-family: Arial, sans-serif; font-size: ${refPt}; text-align: left; color: #000000;">
        <strong>${escapeHtml(model.subjectPrefix)}</strong> ${escapeHtml(model.subjectRest)}
      </p>

      <p style="margin-bottom: ${pBot}; line-height: ${lh}; font-family: Arial, sans-serif; font-size: ${bodyPt}; text-align: justify; color: #000000;">
        ${escapeHtml(model.introParagraph)}
      </p>

      <p style="margin-bottom: ${pBot}; line-height: ${lh}; font-family: Arial, sans-serif; font-size: ${bodyPt}; text-align: justify; color: #000000;">
        ${renderSegmentsHtml(model.proposalSegments)}
      </p>

      <div style="margin: 3pt 0 ${pBot} ${listIndent}; line-height: ${lh}; font-family: Arial, sans-serif; font-size: ${bodyPt}; font-weight: bold; color: #000000;">
        ${model.smeList.map((name, idx) => `<div>${idx + 1}.&nbsp;&nbsp;${escapeHtml(name)}</div>`).join('')}
      </div>

      <p style="margin-bottom: ${pBot}; line-height: ${lh}; font-family: Arial, sans-serif; font-size: ${bodyPt}; text-align: justify; color: #000000;">
        ${renderSegmentsHtml(model.scheduleSegments)}
      </p>

      <p style="margin-bottom: ${pBot}; line-height: ${lh}; font-family: Arial, sans-serif; font-size: ${bodyPt}; text-align: justify; color: #000000;">
        ${renderSegmentsHtml(model.supportSegments)}
      </p>

      <p style="margin-bottom: ${Math.max(1, tier.wordParaBottomPt - 1)}pt; line-height: ${lh}; font-family: Arial, sans-serif; font-size: ${bodyPt}; text-align: justify; color: #000000;">
        ${renderSegmentsHtml(model.remunerationSegments)}
      </p>

      <div style="margin: 2pt 0 ${pBot} ${listIndent}; line-height: ${lh}; font-family: Arial, sans-serif; font-size: ${bodyPt}; color: #000000;">
        ${model.agencies.map((agency, idx) => `<div>${idx + 1}.&nbsp;&nbsp;${escapeHtml(agency)}</div>`).join('')}
      </div>

      <p style="margin-bottom: ${headGap}; line-height: ${lh}; font-family: Arial, sans-serif; font-size: ${bodyPt}; text-align: justify; color: #000000;">
        ${escapeHtml(model.closingParagraph)}
      </p>

      <table style="width: 100%; border: none; margin-top: 3pt; margin-bottom: 1pt; font-family: Arial, sans-serif; color: #000000;">
        <tr>
          <td style="width: 55%; border: none;"></td>
          <td style="width: 45%; text-align: right; border: none; font-size: ${bodyPt}; font-weight: bold; line-height: 1.28;">
            <div>${escapeHtml(model.regardsText)}</div>
            <div style="height: ${sigGap}; line-height: ${sigGap}; font-size: ${sigGap};">&nbsp;</div>
            <div>${escapeHtml(model.signatoryText)}</div>
          </td>
        </tr>
      </table>
    </div>

    ${buildOfficialLetterheadWordFooter()}
  `;
}

/**
 * Builds Word HTML for Stage B: Work Completion Certificate
 */
export function buildWorkCompletionWordHtml(params: any, sme: any, entry: any): string {
  const formatDateDot = (dateStr: string) => {
    if (!dateStr) return '';
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return dateStr;
    return `${d.getDate().toString().padStart(2, '0')}.${(d.getMonth() + 1).toString().padStart(2, '0')}.${d.getFullYear()}`;
  };

  const bTrade = (params.trade || entry?.trade || 'General').trim();
  const isMultiple = /[,/&;]|\band\b/i.test(bTrade);

  const rawTopics = (params.topicsCovered || entry?.topic || 'E-Content Video Production Topics').trim();
  const topicLines = rawTopics.split(/\r?\n/).map((l: string) => l.trim()).filter(Boolean);

  let topicsHtml = '';
  if (topicLines.length > 8) {
    // 3-column table for dense topics
    const oneThird = Math.ceil(topicLines.length / 3);
    const col1 = topicLines.slice(0, oneThird);
    const col2 = topicLines.slice(oneThird, oneThird * 2);
    const col3 = topicLines.slice(oneThird * 2);

    topicsHtml = `
      <table style="width: 100%; border: 1pt solid #cbd5e1; background-color: #f8fafc; margin: 4pt 0 6pt 0; padding: 4pt 6pt; font-size: 8pt;">
        <tr>
          <td style="width: 33.3%; border: none; vertical-align: top; padding: 1pt 4pt;">
            ${col1.map((t: string) => `<div style="margin: 1pt 0;">&bull; ${t}</div>`).join('')}
          </td>
          <td style="width: 33.3%; border: none; vertical-align: top; padding: 1pt 4pt;">
            ${col2.map((t: string) => `<div style="margin: 1pt 0;">&bull; ${t}</div>`).join('')}
          </td>
          <td style="width: 33.3%; border: none; vertical-align: top; padding: 1pt 4pt;">
            ${col3.map((t: string) => `<div style="margin: 1pt 0;">&bull; ${t}</div>`).join('')}
          </td>
        </tr>
      </table>
    `;
  } else if (topicLines.length > 2) {
    // 2-column table for topics
    const half = Math.ceil(topicLines.length / 2);
    const col1 = topicLines.slice(0, half);
    const col2 = topicLines.slice(half);

    topicsHtml = `
      <table style="width: 100%; border: 1pt solid #cbd5e1; background-color: #f8fafc; margin: 5pt 0 8pt 0; padding: 5pt 8pt; font-size: 8.5pt;">
        <tr>
          <td style="width: 50%; border: none; vertical-align: top; padding: 2pt 6pt;">
            ${col1.map((t: string) => `<div style="margin: 1.5pt 0;">&bull; ${t}</div>`).join('')}
          </td>
          <td style="width: 50%; border: none; vertical-align: top; padding: 2pt 6pt;">
            ${col2.map((t: string) => `<div style="margin: 1.5pt 0;">&bull; ${t}</div>`).join('')}
          </td>
        </tr>
      </table>
    `;
  } else {
    topicsHtml = `
      <div style="background-color: #f8fafc; border: 1pt solid #cbd5e1; padding: 6pt 10pt; margin: 6pt 0 10pt 0; font-size: 9pt;">
        ${topicLines.map((t: string) => `<div style="margin: 2pt 0;">&bull; ${t}</div>`).join('')}
      </div>
    `;
  }

  return `
    ${buildOfficialLetterheadWordHeader()}

    <h2 style="text-align: center; text-decoration: underline; font-size: 12pt; margin: 8pt 0 6pt 0; text-transform: uppercase; letter-spacing: 0.5pt;">
      Work Completion Certificate
    </h2>

    <p style="line-height: 1.3; font-size: 9pt; margin-bottom: 5pt;">
      This is to certify that <strong>${sme?.name || 'Subject Matter Expert'}</strong>, <strong>Guest Expert / Subject Matter Expert (SME)</strong>, has successfully completed the <strong>${params.programmeName || 'PM e-Vidya Classroom Teaching Video Production'}</strong> for the <strong>${bTrade}</strong> ${isMultiple ? 'trades' : 'trade'} at the <strong>${params.location || 'NIMI, Chennai'}</strong>, during the period from <strong>${formatDateDot(params.startDate)}</strong> to <strong>${formatDateDot(params.endDate)}</strong>.
    </p>

    <p style="line-height: 1.3; font-size: 9pt; margin-bottom: 5pt;">
      As the <strong>Guest Expert / Subject Matter Expert (SME)</strong>, <strong>${sme?.name || 'the SME'}</strong> effectively delivered the assigned classroom sessions in accordance with the approved curriculum, ensuring technical accuracy, instructional quality, and compliance with the applicable standards for PM e-Vidya digital learning content.
    </p>

    <p style="line-height: 1.3; font-size: 9pt; margin-bottom: 3pt;">
      The following topics were successfully delivered and recorded for integration into the PM e-Vidya Digital Learning Platform:
    </p>

    ${topicsHtml}

    <p style="line-height: 1.3; font-size: 9pt; margin-top: 5pt; margin-bottom: 6pt;">
      The recorded classroom sessions have been completed satisfactorily and are certified for further processing as per the applicable NIMI norms.
    </p>

    <table style="width: 100%; border-collapse: collapse; margin: 5pt 0 8pt 0; font-size: 8.5pt;">
      <thead>
        <tr style="background-color: #f1f5f9;">
          <th style="border: 1pt solid #000; padding: 4pt 6pt; text-align: left;">Trade(s)</th>
          <th style="border: 1pt solid #000; padding: 4pt 6pt; text-align: left;">Guest Expert (SME)</th>
          <th style="border: 1pt solid #000; padding: 4pt 6pt; text-align: left;">Work Completed</th>
          <th style="border: 1pt solid #000; padding: 4pt 6pt; text-align: left;">Date</th>
          <th style="border: 1pt solid #000; padding: 4pt 6pt; text-align: left;">Amount (Rs.)</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td style="border: 1pt solid #000; padding: 4pt 6pt;"><strong>${bTrade}</strong></td>
          <td style="border: 1pt solid #000; padding: 4pt 6pt;">
            <strong>${sme?.name || 'Subject Matter Expert'}</strong><br>
            ${sme?.designation || 'Designation'}, ${sme?.institute || 'Institute'}, ${sme?.location || 'Location'}
          </td>
          <td style="border: 1pt solid #000; padding: 4pt 6pt;">${params.workTitle || 'Classroom Teaching Video Production'}</td>
          <td style="border: 1pt solid #000; padding: 4pt 6pt;">${formatDateDot(params.startDate)} &ndash; ${formatDateDot(params.endDate)}</td>
          <td style="border: 1pt solid #000; padding: 4pt 6pt;">₹${params?.ratePerDay || entry?.ratePerDay || 1500}/- (per Day)</td>
        </tr>
      </tbody>
    </table>

    <!-- Dual Declaration in 2-column table for Word -->
    <table style="width: 100%; border: none; margin-top: 8pt; font-size: 8pt; line-height: 1.25;">
      <tr>
        <td style="width: 50%; vertical-align: top; padding-right: 10pt; border: none;">
          <div style="font-weight: bold; text-decoration: underline; margin-bottom: 3pt;">SME DECLARATION</div>
          <div>I, <strong>${sme?.name || 'Subject Matter Expert'}</strong>, hereby declare that I have successfully completed the <strong>${params.programmeName || 'PM e-Vidya Programme'}</strong> for the <strong>${bTrade}</strong> ${isMultiple ? 'trades' : 'trade'} during the period from <strong>${formatDateDot(params.startDate)}</strong> to <strong>${formatDateDot(params.endDate)}</strong>.</div>
          <div style="margin-top: 3pt;">I certify that the assigned topics were delivered as per the approved curriculum and that the work has been completed satisfactorily for processing of honorarium as per applicable NIMI norms.</div>
          <br><br><br>
          Signature of Guest Expert:<br>
          Designation: ${sme?.designation || 'Designation'}, ${sme?.institute || 'Institute'}<br>
          Date: ${formatDateDot(params.submissionDate)}
        </td>
        <td style="width: 50%; vertical-align: top; padding-left: 10pt; border: none; border-left: 1pt dashed #94a3b8;">
          <div style="font-weight: bold; text-decoration: underline; margin-bottom: 3pt;">NIMI VERIFICATION</div>
          <div>Certified that the above work has been completed satisfactorily and verified as per the requirements of the National Instructional Media Institute (NIMI).</div>
          <br><br><br><br>
          Signature<br>
          Name: <strong>${params.verifierName || 'Shri. Ashfaq Ahmed'}</strong><br>
          Designation: ${params.verifierDesignation || 'Assistant Manager'}<br>
          Organisation: ${params.verifierOrganisation || 'National Instructional Media Institute (NIMI), Chennai'}<br>
          Date: ${formatDateDot(params.verificationDate)}
        </td>
      </tr>
    </table>

    ${buildOfficialLetterheadWordFooter()}
  `;
}

/**
 * Builds Word HTML for Stage C: SME Remuneration / Sanction Note
 */
export function buildRemunerationWordHtml(params: any, sme: any, entry: any): string {
  const formatDateDot = (dateStr: string) => {
    if (!dateStr) return '';
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return dateStr;
    return `${d.getDate().toString().padStart(2, '0')}.${(d.getMonth() + 1).toString().padStart(2, '0')}.${d.getFullYear()}`;
  };

  const calculateSlotDays = (start: string, end: string): number => {
    if (!start || !end) return 0;
    const d1 = new Date(start);
    const d2 = new Date(end);
    if (isNaN(d1.getTime()) || isNaN(d2.getTime())) return 0;
    const diffTime = d2.getTime() - d1.getTime();
    const diffDays = Math.round(diffTime / (1000 * 60 * 60 * 24)) + 1;
    return diffDays > 0 ? diffDays : 0;
  };

  const currentTrade = (params.trade || entry?.trade || 'General').trim();
  const rawSlots = params.attendanceSlots && params.attendanceSlots.length > 0
    ? params.attendanceSlots
    : [{ id: 'slot-default', startDate: entry?.attendanceFrom ? new Date(entry.attendanceFrom).toISOString().split('T')[0] : new Date().toISOString().split('T')[0], endDate: entry?.attendanceTo ? new Date(entry.attendanceTo).toISOString().split('T')[0] : new Date().toISOString().split('T')[0], trade: currentTrade }];

  const distinctTrades = Array.from(new Set(
    rawSlots.map((s: any) => (s.trade || currentTrade || 'General').trim()).filter(Boolean)
  ));
  const displayedTrades = distinctTrades.length > 0 ? distinctTrades.join(', ') : currentTrade;
  const isMultiple = distinctTrades.length > 1;

  // Helper to identify a person for dynamic row grouping
  const getSlotPerson = (s: any) => {
    const name = (s.smeName || s.name || sme?.name || 'Subject Matter Expert').trim();
    const designation = (s.designation || sme?.designation || 'Designation').trim();
    const institute = (s.institute || sme?.institute || '').trim();
    const location = (s.location || sme?.location || '').trim();
    const id = (s.smeId || s.personId || (sme?.id ? String(sme.id) : '') || name).trim();
    const personKey = id ? `${id}__${name.toLowerCase()}` : name.toLowerCase();
    return { id, name, designation, institute, location, personKey };
  };

  // Check if slots are already contiguous by person
  const isAlreadyContiguous = (() => {
    const seenPersons = new Set<string>();
    let lastPerson = '';
    for (const s of rawSlots) {
      const pk = getSlotPerson(s).personKey;
      if (pk !== lastPerson) {
        if (seenPersons.has(pk)) return false;
        seenPersons.add(pk);
        lastPerson = pk;
      }
    }
    return true;
  })();

  // Group related rows together for the same person if ordering requires minimal adjustment
  const orderedSlots = isAlreadyContiguous
    ? rawSlots
    : (() => {
        const groups = new Map<string, any[]>();
        for (const s of rawSlots) {
          const pk = getSlotPerson(s).personKey;
          if (!groups.has(pk)) groups.set(pk, []);
          groups.get(pk)!.push(s);
        }
        const flattened: any[] = [];
        for (const group of groups.values()) {
          flattened.push(...group);
        }
        return flattened;
      })();

  // Build grouped row metadata with vertical cell merge span for Person and Trade
  const groupedRows: Array<{
    slot: any;
    sNo: number;
    isFirstOfPerson: boolean;
    personRowSpan: number;
    personName: string;
    personDesignation: string;
    personInstitute: string;
    personLocation: string;
    isFirstOfTrade: boolean;
    tradeRowSpan: number;
    daysVal: number;
    slotTrade: string;
    slotAmount: number;
  }> = [];

  let slotIdx = 0;
  while (slotIdx < orderedSlots.length) {
    const currentSlot = orderedSlots[slotIdx];
    const person = getSlotPerson(currentSlot);

    let span = 1;
    while (slotIdx + span < orderedSlots.length) {
      const nextPerson = getSlotPerson(orderedSlots[slotIdx + span]);
      if (nextPerson.personKey === person.personKey) {
        span++;
      } else {
        break;
      }
    }

    // Within this person's rows, count consecutive rows for the same trade
    let tradeRelIdx = 0;
    while (tradeRelIdx < span) {
      const tradeSlot = orderedSlots[slotIdx + tradeRelIdx];
      const tradeName = (tradeSlot.trade || currentTrade || 'General').trim();

      let tradeSpan = 1;
      while (tradeRelIdx + tradeSpan < span) {
        const nextTradeSlot = orderedSlots[slotIdx + tradeRelIdx + tradeSpan];
        const nextTradeName = (nextTradeSlot.trade || currentTrade || 'General').trim();
        if (nextTradeName.toLowerCase() === tradeName.toLowerCase()) {
          tradeSpan++;
        } else {
          break;
        }
      }

      for (let t = 0; t < tradeSpan; t++) {
        const s = tradeRelIdx + t;
        const slot = orderedSlots[slotIdx + s];
        const slotDays = calculateSlotDays(slot.startDate, slot.endDate);
        const daysVal = slotDays > 0 ? slotDays : 1;
        const slotTrade = tradeName;
        const slotAmount = daysVal * (params.ratePerDay || 1500);

        groupedRows.push({
          slot,
          sNo: slotIdx + s + 1,
          isFirstOfPerson: s === 0,
          personRowSpan: span,
          personName: person.name,
          personDesignation: person.designation,
          personInstitute: person.institute,
          personLocation: person.location,
          isFirstOfTrade: t === 0,
          tradeRowSpan: tradeSpan,
          daysVal,
          slotTrade,
          slotAmount
        });
      }

      tradeRelIdx += tradeSpan;
    }

    slotIdx += span;
  }

  const slotRowsHtml = groupedRows.map((row) => {
    return `
      <tr>
        <td style="border: 1pt solid #000; padding: 4pt 6pt; text-align: center;">${row.sNo}</td>
        ${row.isFirstOfPerson ? `
        <td rowspan="${row.personRowSpan}" style="border: 1pt solid #000; padding: 4pt 6pt; vertical-align: middle;">
          <strong>${row.personName}</strong><br>
          <span>${row.personDesignation}</span>
          ${(row.personInstitute || row.personLocation) ? `<div style="font-size: 8.5pt; color: #475569; margin-top: 1pt;">${row.personInstitute}${row.personLocation ? `, ${row.personLocation}` : ''}</div>` : ''}
        </td>` : ''}
        ${row.isFirstOfTrade ? `
        <td rowspan="${row.tradeRowSpan}" style="border: 1pt solid #000; padding: 4pt 6pt; vertical-align: middle;">
          <strong>${row.slotTrade}</strong>
        </td>` : ''}
        <td style="border: 1pt solid #000; padding: 4pt 6pt; text-align: center; white-space: nowrap;">${formatDateDot(row.slot.startDate)} to ${formatDateDot(row.slot.endDate)}</td>
        <td style="border: 1pt solid #000; padding: 4pt 6pt; text-align: center; font-weight: bold;">${row.daysVal} ${row.daysVal === 1 ? 'Day' : 'Days'}</td>
        <td style="border: 1pt solid #000; padding: 4pt 6pt; text-align: right; white-space: nowrap;">Rs. ${params.ratePerDay || 1500}/-</td>
        <td style="border: 1pt solid #000; padding: 4pt 6pt; text-align: right; font-weight: bold; white-space: nowrap;">Rs. ${row.slotAmount.toLocaleString('en-IN')}/-</td>
      </tr>
    `;
  }).join('');

  return `
    <h2 style="text-align: center; text-decoration: underline; font-size: 13pt; margin: 12pt 0 8pt 0;">
      SME REMUNERATION / SANCTION NOTE
    </h2>

    <table style="width: 100%; border: none; margin-bottom: 8pt; font-family: 'Times New Roman', serif; font-size: 10pt; font-weight: bold;">
      <tr>
        <td align="left" style="border: none;">Submitted</td>
        <td align="right" style="border: none;">${formatDateDot(params.submissionDate)}</td>
      </tr>
    </table>

    <p style="line-height: 1.45; font-size: 10pt; margin-bottom: 8pt; text-align: justify;">
      Sanction may kindly be accorded for a sum of <strong>Rs. ${(params.totalAmount || 0).toLocaleString('en-IN')}/- (Rupees ${params.amountInWords || ''})</strong> towards the remuneration of <strong>${sme?.name || 'Subject Matter Expert'}</strong>, <strong>${sme?.designation || 'Designation'}</strong>, <strong>${sme?.institute || 'Institution'}, ${sme?.location || 'Location'}</strong>, who served as the <strong>Guest Expert / Subject Matter Expert (SME)</strong> for the <strong>${params.programmeName || 'PM e-Vidya Classroom Teaching Video Production'}</strong> for the <strong>${displayedTrades}</strong> ${isMultiple ? 'trades' : 'trade'}. The <strong>${params.workTitle || 'Classroom Teaching Video Production for PM e-Vidya'}</strong> was successfully conducted and completed at the <strong>${params.location || 'National Instructional Media Institute (NIMI), Chennai'}</strong>.
    </p>

    <table style="width: 100%; border-collapse: collapse; margin: 8pt 0; font-size: 9.5pt;">
      <thead>
        <tr style="background-color: #f1f5f9;">
          <th style="border: 1pt solid #000; padding: 5pt 6pt; text-align: center; width: 6%;">S. No.</th>
          <th style="border: 1pt solid #000; padding: 5pt 6pt; text-align: left; width: 24%;">Name &amp; Designation</th>
          <th style="border: 1pt solid #000; padding: 5pt 6pt; text-align: left; width: 20%;">Trade</th>
          <th style="border: 1pt solid #000; padding: 5pt 6pt; text-align: center; width: 21%;">Attendance Date</th>
          <th style="border: 1pt solid #000; padding: 5pt 6pt; text-align: center; width: 11%;">Total No. of Days</th>
          <th style="border: 1pt solid #000; padding: 4pt 5pt; text-align: right; width: 9%;">Remuneration per Day</th>
          <th style="border: 1pt solid #000; padding: 4pt 5pt; text-align: right; width: 9%;">Total Amount</th>
        </tr>
      </thead>
      <tbody>
        ${slotRowsHtml}
      </tbody>
      <tfoot>
        <tr>
          <td colspan="4" style="border: 1pt solid #000; padding: 4pt 5pt; text-align: right; font-weight: bold;">Subtotal (Remuneration):</td>
          <td style="border: 1pt solid #000; padding: 4pt 5pt; text-align: center; font-weight: bold;">${params.totalDays || 0} Days</td>
          <td style="border: 1pt solid #000; padding: 4pt 5pt;"></td>
          <td style="border: 1pt solid #000; padding: 4pt 5pt; text-align: right; font-weight: bold; white-space: nowrap;">Rs. ${(params.grossAmount || 0).toLocaleString('en-IN')}/-</td>
        </tr>
        <tr>
          <td colspan="6" style="border: 1pt solid #000; padding: 4pt 5pt; text-align: right; font-weight: bold;">Grand Total:</td>
          <td style="border: 1pt solid #000; padding: 4pt 5pt; text-align: right; font-weight: bold; white-space: nowrap;">Rs. ${(params.totalAmount || 0).toLocaleString('en-IN')}/-</td>
        </tr>
      </tfoot>
    </table>

    <p style="line-height: 1.35; font-size: 9pt; margin-top: 6pt; margin-bottom: 5pt;">
      If approved, payment of <strong>Rs. ${(params.totalAmount || 0).toLocaleString('en-IN')}/- (Rupees ${params.amountInWords || ''})</strong> may be released to the above Subject Matter Expert from the PM e-Vidya Funds as per the prevailing NCERT norms. The SME engagement approval letter, Work Completion Certificate, and other supporting documents are enclosed separately for kind perusal.
    </p>

    <p style="line-height: 1.35; font-size: 9pt; margin-bottom: 12pt;">
      Submitted for kind approval, please.
    </p>
  `;
}
