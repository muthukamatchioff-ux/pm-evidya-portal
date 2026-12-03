/**
 * @jest-environment jsdom
 */
import React from 'react';
import { describe, it, expect, beforeEach, afterEach } from '@jest/globals';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const mockPush = jest.fn();
const mockRefresh = jest.fn();
const mockPrefetch = jest.fn();

jest.mock('next/navigation', () => ({
  __esModule: true,
  usePathname: jest.fn(() => '/dashboard'),
  useRouter: jest.fn(() => ({ push: mockPush, refresh: mockRefresh, prefetch: mockPrefetch })),
  useSearchParams: jest.fn(() => new URLSearchParams()),
}));

jest.mock('next/link', () => ({
  __esModule: true,
  default: ({ href, prefetch, children, ...props }: any) => (
    <a href={href} data-prefetch={String(prefetch)} {...props}>
      {children}
    </a>
  ),
}));

const mockGenerateReportData = jest.fn();
jest.mock('@/app/reports/actions', () => ({
  __esModule: true,
  generateReportData: (...args: any[]) => mockGenerateReportData(...args),
}));

const mockXlsxWriteFile = jest.fn((..._args: any[]) => undefined);
const mockJsonToSheet = jest.fn((..._args: any[]) => ({}));
const mockBookNew = jest.fn((..._args: any[]) => ({}));
const mockBookAppendSheet = jest.fn((..._args: any[]) => undefined);
jest.mock('xlsx', () => ({
  __esModule: true,
  utils: {
    json_to_sheet: (...args: any[]) => mockJsonToSheet(...args),
    book_new: (...args: any[]) => mockBookNew(...args),
    book_append_sheet: (...args: any[]) => mockBookAppendSheet(...args),
  },
  writeFile: (...args: any[]) => mockXlsxWriteFile(...args),
}));

jest.mock('@/lib/auth', () => ({
  __esModule: true,
  logout: jest.fn(async () => {}),
}));

jest.mock('@/components/LogoutButton', () => ({
  __esModule: true,
  default: () => <button type="button">Logout</button>,
}));

jest.mock('@/app/generator/deputation/actions', () => ({
  __esModule: true,
  saveCommunicationsStage: jest.fn(async () => ({ success: false, error: 'mocked' })),
}));

jest.mock('@/lib/mhtmlDocxExport', () => ({
  __esModule: true,
  getLogoBase64: jest.fn(async () => ''),
  exportMhtmlWordDocument: jest.fn(),
  buildApprovalLetterWordHtml: jest.fn(() => ''),
  buildWorkCompletionWordHtml: jest.fn(() => ''),
  buildRemunerationWordHtml: jest.fn(() => ''),
}));

import SidebarClient from '@/components/SidebarClient';
import SessionWarmer from '@/components/SessionWarmer';
import BudgetHeadsNav from '@/components/BudgetHeadsNav';
import DeputationClient from '@/app/generator/deputation/DeputationClient';
import ReportGenerator from '@/app/reports/ReportGenerator';
import ProductionClient from '@/app/production/ProductionClient';
import ProjectsTable from '@/app/projects/ProjectsTable';

describe('PM e-Vidya STEP 5 — UI Navigation, Warmup & Provenance Regression', () => {
  const originalFetch = global.fetch;
  const originalAlert = window.alert;

  beforeEach(() => {
    jest.clearAllMocks();
    window.sessionStorage.clear();
    window.alert = jest.fn();
  });

  afterEach(() => {
    global.fetch = originalFetch;
    window.alert = originalAlert;
    jest.useRealTimers();
  });

  it('4. ReportGenerator blocks XLSX export when section is unavailable/unimplemented and labels fallback sheets', async () => {
    render(<ReportGenerator />);

    // A) Unavailable DB table -> blocks export, shows alert banner, never calls XLSX.writeFile
    mockGenerateReportData.mockResolvedValueOnce({
      success: false,
      reportId: 'sme_payment',
      data: [],
      dataSource: 'unavailable',
      isFallback: true,
      reason: 'P2021',
      notice: 'Payment database table is unavailable (P2021). No records were fabricated.',
    });

    const excelButtons = screen.getAllByRole('button', { name: /Excel/i });
    fireEvent.click(excelButtons[0]);

    await waitFor(() => {
      expect(screen.getByRole('alert').textContent || '').toContain('P2021');
    });
    expect(mockXlsxWriteFile).not.toHaveBeenCalled();

    // B) LiveStore fallback with rows -> shows warning banner & writes "Fallback Store" sheet
    mockGenerateReportData.mockResolvedValueOnce({
      success: true,
      reportId: 'projects',
      data: [{ id: 'p1', projectCode: 'PM-EVIDYA-001' }],
      dataSource: 'livestore_fallback',
      isFallback: true,
      reason: 'P2021',
      notice: 'LiveStore fallback active for Project (P2021).',
    });

    fireEvent.click(excelButtons[0]);
    await waitFor(() => {
      expect(mockXlsxWriteFile).toHaveBeenCalledTimes(1);
    });
    expect(mockBookAppendSheet).toHaveBeenCalledWith(expect.anything(), expect.anything(), 'Fallback Store');
    expect(screen.getByRole('status').textContent || '').toContain('LiveStore fallback active');
  });

  it('5. SidebarClient uses prefetch=false and deduplicated hover/idle prefetch without a 14-route storm', () => {
    jest.useFakeTimers();
    const { container } = render(<SidebarClient role="ADMIN" email="admin@nimi.org" />);

    const links = Array.from(container.querySelectorAll('a[href]'));
    expect(links.length).toBeGreaterThan(5);
    links.forEach((link) => {
      expect(link.getAttribute('data-prefetch')).toBe('false');
    });

    // Advance 1500ms -> only '/budget' (since current pathname is '/dashboard') is idle-prefetched
    jest.advanceTimersByTime(1600);
    expect(mockPrefetch).toHaveBeenCalledWith('/budget');
    expect(mockPrefetch).not.toHaveBeenCalledWith('/reports');

    // Hovering Reports triggers exactly one deduplicated prefetch
    const reportsLink = links.find((a) => a.getAttribute('href') === '/reports')!;
    fireEvent.mouseEnter(reportsLink);
    fireEvent.mouseEnter(reportsLink);
    expect(mockPrefetch.mock.calls.filter((c) => c[0] === '/reports')).toHaveLength(1);
  });

  it('6. SessionWarmer calls lightweight /api/warmup?phase=db once with zero route prefetch storms', () => {
    jest.useFakeTimers();
    const fetchMock = jest.fn(async (..._args: any[]) => ({ ok: true } as any));
    global.fetch = fetchMock as any;

    render(<SessionWarmer role="ADMIN" />);
    jest.advanceTimersByTime(1100);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith('/api/warmup?phase=db', { cache: 'no-store' });
    expect(mockPrefetch).not.toHaveBeenCalled();
  });

  it('7. BudgetHeadsNav disables eager viewport prefetch and deduplicates hover prefetch', () => {
    render(<BudgetHeadsNav />);
    expect(mockPrefetch).not.toHaveBeenCalled();

    const head1Link = screen.getByText('Head 1: Personnel').closest('a')!;
    expect(head1Link.getAttribute('data-prefetch')).toBe('false');

    fireEvent.mouseEnter(head1Link);
    fireEvent.mouseEnter(head1Link);
    expect(mockPrefetch).toHaveBeenCalledTimes(1);
    expect(mockPrefetch).toHaveBeenCalledWith('/budget/annexure-1');
  });

  it('8. ProductionClient and ProjectsTable show fallback banners when isFallback=true and hide them for verified DB', () => {
    const { rerender } = render(
      <ProductionClient
        records={[]}
        dataSource={{
          source: 'livestore_fallback',
          isFallback: true,
          reason: 'P2021',
          notice: 'LiveStore fallback active: ProductionRecord missing.',
        }}
      />
    );
    expect(screen.getByRole('status').textContent || '').toContain('LiveStore Fallback Active');

    rerender(
      <ProductionClient
        records={[]}
        dataSource={{ source: 'database', isFallback: false }}
      />
    );
    expect(screen.queryByRole('status')).toBeNull();

    const sampleProjects = [
      {
        id: 'p1',
        projectCode: 'PM-001',
        title: 'AI Programming',
        trade: { name: 'AI' },
        language: { name: 'English' },
        status: { name: 'In Progress' },
        _count: { documents: 1, modules: 2 },
        updatedAt: new Date('2026-10-01'),
      },
    ];
    const projRender = render(
      <ProjectsTable
        projects={sampleProjects}
        dataSource={{
          source: 'livestore_fallback',
          isFallback: true,
          reason: 'P2021',
          notice: 'LiveStore fallback active for Project.',
        }}
      />
    );
    expect(projRender.getByRole('status').textContent || '').toContain('LiveStore Fallback Active');
    expect(projRender.getByText('AI Programming')).toBeTruthy();

    projRender.rerender(
      <ProjectsTable
        projects={sampleProjects}
        dataSource={{ source: 'database', isFallback: false }}
      />
    );
    expect(projRender.queryByRole('status')).toBeNull();
  });

  it('DeputationClient renders an explicit fallback provenance banner only when fallback is active', () => {
    const sampleEntries = [
      {
        id: 'we-1',
        epicSequence: 1,
        trade: 'Electrician',
        topic: 'Safety',
        sme: { name: 'Dr. Expert', designation: 'Professor', institute: 'NIMI' },
        payments: [],
        documents: [],
      },
    ];

    const fallbackRender = render(
      <DeputationClient
        initialWorkEntries={sampleEntries}
        userRole="ADMIN"
        isFallback={true}
        dataSourceNotice="Showing read-only fallback SME workflow records."
      />
    );
    expect(fallbackRender.getByRole('status').textContent || '').toContain('Fallback Data Active');
    expect(fallbackRender.getByRole('status').textContent || '').toContain('read-only fallback SME workflow records');

    fallbackRender.rerender(
      <DeputationClient
        initialWorkEntries={sampleEntries}
        userRole="ADMIN"
        isFallback={false}
      />
    );
    expect(fallbackRender.queryByRole('status')).toBeNull();
  });
});
