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
const mockDownloadStageAPdf = jest.fn(async () => {});
const mockDownloadStageBPdf = jest.fn(async () => {});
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
  downloadStageAPdf: () => mockDownloadStageAPdf(),
  downloadStageBPdf: () => mockDownloadStageBPdf(),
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

    // Stage A Print, PDF, DOCX, Save
    fireEvent.click(screen.getByRole('button', { name: /Print/i }));
    expect(window.print).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: /Download PDF/i }));
    await waitFor(() => expect(mockDownloadStageAPdf).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByRole('button', { name: /Download DOCX/i }));
    await waitFor(() => expect(mockExportWord).toHaveBeenCalledTimes(1));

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

    // Switch to Stage C -> does NOT render OfficialHeader or OfficialFooter (strict Stage A/B scope)
    fireEvent.click(screen.getByRole('button', { name: /STAGE C: SME Remuneration/i }));
    expect(screen.queryByTestId('official-letterhead-header')).toBeNull();
    expect(screen.queryByTestId('official-letterhead-footer')).toBeNull();
  });
});
