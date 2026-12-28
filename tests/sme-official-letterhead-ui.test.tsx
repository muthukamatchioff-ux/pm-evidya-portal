/**
 * @jest-environment jsdom
 */
import React from 'react';
import { TextEncoder, TextDecoder } from 'util';
Object.assign(globalThis, { TextEncoder, TextDecoder });

import { describe, it, expect, beforeEach } from '@jest/globals';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const mockPush = jest.fn();
const mockRefresh = jest.fn();
const mockSaveCommunicationsStage = jest.fn();
const mockDownloadStageAPdf = jest.fn(async (...args: unknown[]) => { void args; });
const mockPrintStageAPdf = jest.fn(async (...args: unknown[]) => { void args; });
const mockDownloadStageBPdf = jest.fn(async (...args: unknown[]) => { void args; });
const mockDownloadStageADocx = jest.fn(async (...args: unknown[]) => { void args; });
const mockExportWord = jest.fn();
const mockGetOfficialImages = jest.fn(async () => [
  { contentLocation: 'letterhead-nimi.png', base64: 'AAA' },
]);

jest.mock('next/navigation', () => ({
  __esModule: true,
  useRouter: () => ({ push: mockPush, refresh: mockRefresh }),
}));

jest.mock('next/link', () => ({
  __esModule: true,
  default: ({ href, children, ...props }: { href: string; children?: React.ReactNode }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

jest.mock('@/app/generator/deputation/actions', () => ({
  __esModule: true,
  saveCommunicationsStage: (...args: unknown[]) => mockSaveCommunicationsStage(...args),
}));

jest.mock('@/lib/officialLetterheadPdf', () => ({
  __esModule: true,
  downloadStageAPdf: (...args: unknown[]) => mockDownloadStageAPdf(...args),
  printStageAPdf: (...args: unknown[]) => mockPrintStageAPdf(...args),
  downloadStageBPdf: (...args: unknown[]) => mockDownloadStageBPdf(...args),
}));

jest.mock('@/lib/stageADocxExport', () => ({
  __esModule: true,
  downloadStageADocx: (...args: unknown[]) => mockDownloadStageADocx(...args),
}));

jest.mock('@/lib/mhtmlDocxExport', () => {
  const actual = jest.requireActual('@/lib/mhtmlDocxExport') as Record<string, unknown>;
  return {
    __esModule: true,
    ...actual,
    getLogoBase64: jest.fn(async () => 'BBB'),
    getOfficialLetterheadImagesBase64: () => mockGetOfficialImages(),
    exportMhtmlWordDocument: (...args: unknown[]) => mockExportWord(...args),
  };
});

import DeputationClient from '@/app/generator/deputation/DeputationClient';
import { OfficialHeader, OfficialFooter } from '@/components/OfficialLetterhead';

describe('PM e-Vidya Stage A & Stage B UI Preview, Download, Print & Save Integration', () => {
  const sampleEntries = [
    {
      id: 'we-sample-1',
      epicSequence: 21,
      trade: 'Mechanical Electric Vehicle',
      topic: 'EV Drive System\nBattery Safety',
      attendanceFrom: '2026-12-14T00:00:00.000Z',
      attendanceTo: '2026-12-26T00:00:00.000Z',
      days: 10,
      ratePerDay: 2500,
      sme: {
        name: 'TARAKESWAR DONEPUDI',
        designation: 'Training Officer',
        institute: 'NSTI Hyderabad',
        location: 'Hyderabad',
        address: 'NSTI Campus, Ramanthapur, Hyderabad',
      },
      payments: [{ totalAmount: 25000 }],
      documents: [],
    },
  ];

  beforeEach(() => {
    jest.clearAllMocks();
    window.localStorage.clear();
    mockSaveCommunicationsStage.mockResolvedValue({
      success: true,
      document: {
        id: 'doc-1',
        type: 'STAGE_A_APPROVAL_LETTER',
        updatedAt: '2026-12-26T00:00:00.000Z',
        filePath: '{}',
      },
    } as never);
    Object.defineProperty(window, 'print', {
      writable: true,
      value: jest.fn(),
    });
  });

  it('TEST 03: renders all 5 extracted official logos and Hindi/English text in OfficialHeader and OfficialFooter', () => {
    const view = render(
      <div>
        <OfficialHeader />
        <OfficialFooter />
      </div>
    );
    expect(view.getByAltText('NIMI Logo').getAttribute('src')).toBe('/letterhead/nimi-logo.png');
    expect(view.getByAltText('Government of India National Emblem').getAttribute('src')).toBe(
      '/letterhead/gov-emblem.png'
    );
    expect(view.getByAltText('Skill India Logo').getAttribute('src')).toBe('/letterhead/skill-india-logo.png');
    expect(view.getByAltText('Industrial Training Institute Logo').getAttribute('src')).toBe(
      '/letterhead/iti-logo.png'
    );
    expect(view.getByAltText('Directorate General of Training Logo').getAttribute('src')).toBe(
      '/letterhead/dgt-logo.png'
    );

    const txt = view.container.textContent || '';
    expect(txt).toContain('राष्ट्रीय अनुदेशात्मक माध्यम संस्थान');
    expect(txt).toContain('NATIONAL INSTRUCTIONAL MEDIA INSTITUTE');
    expect(txt).toContain('कौशल विकास एवं उद्यमिता मंत्रालय/Ministry of Skill Development and Entrepreneurship');
    expect(txt).toContain('सीटीआई कैंपस, गिंडी, चेन्नई - 600 032');
    expect(txt).toContain('chennai-nimi@nic.in');
  });

  it('TEST 06, 07 & 08: supports Stage A & Stage B Preview, PDF, DOCX, Print, and Save while leaving Stage C letterhead untouched', async () => {
    render(<DeputationClient initialWorkEntries={sampleEntries} userRole="ADMIN" />);

    // Stage A active by default with new header, footer, and PDF content
    expect(screen.getAllByTestId('official-letterhead-header').length).toBe(1);
    expect(screen.getAllByTestId('official-letterhead-footer').length).toBe(1);
    expect(document.body.textContent || '').toContain(
      'Tamil Nadu State Transport Corporation (TNSTC)'
    );
    expect(document.body.textContent || '').toContain('Shri. TARAKESWAR DONEPUDI');

    // Editable Trade Name pre-populates existing trade, updates preview live, and saves via tradeOverride without mutating Stage B/C
    const tradeInput = screen.getByLabelText('Trade Name') as HTMLInputElement;
    expect(tradeInput.placeholder).toBe('Enter Trade Name');
    expect(tradeInput.value).toBe('Mechanical Electric Vehicle');
    fireEvent.change(tradeInput, { target: { value: 'Solar Technician Electrical' } });
    expect(document.body.textContent || '').toContain('Solar Technician Electrical Trade');
    expect(document.body.textContent || '').toContain('for the trade Solar Technician Electrical - Reg.');

    // Stage A Print reuses printStageAPdf (no auto-download), PDF, OOXML DOCX, Save
    expect(screen.queryByRole('button', { name: /\+ Generate Temporary Approval Letter/i })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Print/i }));
    await waitFor(() =>
      expect(mockPrintStageAPdf).toHaveBeenCalledWith(
        expect.objectContaining({
          refNoPrefix: 'NIMI/MS/T-11022/MM/',
          tradeOverride: 'Solar Technician Electrical',
        }),
        expect.anything(),
        expect.anything()
      )
    );
    expect(mockDownloadStageAPdf).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: /Download PDF/i }));
    await waitFor(() => expect(mockDownloadStageAPdf).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByRole('button', { name: /Download DOCX/i }));
    await waitFor(() => expect(mockDownloadStageADocx).toHaveBeenCalledTimes(1));
    expect(mockExportWord).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: /Save Parameters/i }));
    await waitFor(() =>
      expect(mockSaveCommunicationsStage).toHaveBeenCalledWith(
        'we-sample-1',
        'STAGE_A',
        expect.objectContaining({
          refNoPrefix: 'NIMI/MS/T-11022/MM/',
          tradeOverride: 'Solar Technician Electrical',
        })
      )
    );

    // Switch to Stage B -> original entry trade ('Mechanical Electric Vehicle') & Work Completion body preserved
    fireEvent.click(screen.getByRole('button', { name: /STAGE B: Work Completion/i }));
    expect(screen.getAllByTestId('official-letterhead-header').length).toBe(1);
    expect(screen.getAllByTestId('official-letterhead-footer').length).toBe(1);
    const stageBText = document.body.textContent || '';
    expect(stageBText).toContain('Mechanical Electric Vehicle');
    expect(stageBText).not.toContain('Solar Technician Electrical');
    expect(stageBText).toContain('Work Completion Certificate');
    expect(stageBText).toContain('SME DECLARATION');
    expect(stageBText).toContain('NIMI VERIFICATION');
    expect(stageBText).not.toContain('Authorised agencies');

    fireEvent.click(screen.getByRole('button', { name: /Download PDF/i }));
    await waitFor(() => expect(mockDownloadStageBPdf).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole('button', { name: /Print/i }));
    expect(window.print).toHaveBeenCalledTimes(1);

    // Switch to Stage C -> does NOT render OfficialHeader or OfficialFooter (strict Stage A/B scope)
    fireEvent.click(screen.getByRole('button', { name: /STAGE C: SME Remuneration/i }));
    expect(screen.queryByTestId('official-letterhead-header')).toBeNull();
    expect(screen.queryByTestId('official-letterhead-footer')).toBeNull();
  });

  it('TEST 09: Viewer can use Temporary Approval Letter purely in-memory (multi-SME, custom salutation, PDF/DOCX filenames, zero DB/storage writes)', async () => {
    const setItemSpy = jest.spyOn(Storage.prototype, 'setItem');
    render(<DeputationClient initialWorkEntries={[]} userRole="VIEWER" />);

    const triggerBtn = screen.getByRole('button', { name: /\+ Generate Temporary Approval Letter/i });
    fireEvent.click(triggerBtn);

    expect(screen.getByTestId('viewer-temp-mode-banner')).toBeTruthy();

    fireEvent.change(screen.getByLabelText('Reference Number'), {
      target: { value: 'NIMI/MS/T-11022/MM/2026/TEMP-01' },
    });
    fireEvent.change(screen.getByLabelText('Letter Date'), {
      target: { value: '2026-12-28' },
    });
    fireEvent.change(screen.getByLabelText('Institution Name'), {
      target: { value: 'Govt ITI Guindy' },
    });
    fireEvent.change(screen.getByLabelText('Institution Address'), {
      target: { value: 'Chennai - 600032' },
    });
    fireEvent.change(screen.getByLabelText('SME 1 Salutation'), {
      target: { value: 'Ms.' },
    });
    fireEvent.change(screen.getByLabelText('SME 1 Full Name'), {
      target: { value: 'Priya' },
    });

    // Add second SME with custom 'Other' salutation
    fireEvent.click(screen.getByRole('button', { name: /\+ Add SME/i }));
    fireEvent.change(screen.getByLabelText('SME 2 Salutation'), {
      target: { value: 'Other' },
    });
    fireEvent.change(screen.getByLabelText('SME 2 Custom Salutation'), {
      target: { value: 'Er.' },
    });
    fireEvent.change(screen.getByLabelText('SME 2 Full Name'), {
      target: { value: 'Muthu Kamatchi' },
    });

    fireEvent.change(screen.getByLabelText('Trade Name'), {
      target: { value: 'Digital Pedagogy & Curriculum Standards' },
    });
    fireEvent.change(screen.getByLabelText('Signatory Designation'), {
      target: { value: 'Joint Director / HOO' },
    });

    // Verify live preview updates immediately
    const bodyText = document.body.textContent || '';
    expect(bodyText).toContain('NIMI/MS/T-11022/MM/2026/TEMP-01');
    expect(bodyText).toContain('Ms. Priya');
    expect(bodyText).toContain('Er. Muthu Kamatchi');
    expect(bodyText).toContain('Govt ITI Guindy');
    expect(bodyText).toContain('Digital Pedagogy & Curriculum Standards');
    expect(bodyText).toContain('Joint Director / HOO');

    // Preview, Print (reuses printStageAPdf cleanly), Download PDF & Word (.docx) with Approval_Letter_<SME_Name>_<Date>.* filenames
    fireEvent.click(screen.getByRole('button', { name: /Preview Approval Letter/i }));
    fireEvent.click(screen.getByRole('button', { name: /Print/i }));
    await waitFor(() =>
      expect(mockPrintStageAPdf).toHaveBeenCalledWith(
        expect.objectContaining({
          referenceNumberOverride: 'NIMI/MS/T-11022/MM/2026/TEMP-01',
          tradeOverride: 'Digital Pedagogy & Curriculum Standards',
        }),
        expect.anything(),
        expect.anything()
      )
    );
    expect(mockDownloadStageAPdf).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /Download PDF/i }));
    await waitFor(() =>
      expect(mockDownloadStageAPdf).toHaveBeenCalledWith(
        expect.objectContaining({ tradeOverride: 'Digital Pedagogy & Curriculum Standards' }),
        expect.anything(),
        expect.anything(),
        'Approval_Letter_Priya_28.12.2026.pdf'
      )
    );

    fireEvent.click(screen.getByRole('button', { name: /Download Word \(\.docx\)/i }));
    await waitFor(() =>
      expect(mockDownloadStageADocx).toHaveBeenCalledWith(
        expect.objectContaining({ referenceNumberOverride: 'NIMI/MS/T-11022/MM/2026/TEMP-01' }),
        expect.anything(),
        expect.anything(),
        'Approval_Letter_Priya_28.12.2026.docx',
        expect.anything()
      )
    );

    // Zero database saves & zero browser storage writes
    expect(mockSaveCommunicationsStage).not.toHaveBeenCalled();
    expect(setItemSpy).not.toHaveBeenCalled();

    // Clear Form & Cancel reset cleanly
    fireEvent.click(screen.getByRole('button', { name: /Clear Form/i }));
    expect((screen.getByLabelText('SME 1 Full Name') as HTMLInputElement).value).toBe('');
    fireEvent.click(screen.getByRole('button', { name: /Cancel/i }));
    expect(screen.queryByTestId('viewer-temp-mode-banner')).toBeNull();
    setItemSpy.mockRestore();
  });
});
