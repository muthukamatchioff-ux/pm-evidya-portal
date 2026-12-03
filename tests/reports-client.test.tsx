/**
 * @jest-environment jsdom
 */
import React from 'react';
import { describe, it, expect } from '@jest/globals';
import { render, screen } from '@testing-library/react';

jest.mock('@/app/reports/actions', () => ({
  __esModule: true,
  getEpicCompleteHistory: jest.fn(),
}));

jest.mock('@/app/reports/EpicWorkflowReport', () => ({
  __esModule: true,
  default: () => null,
}));

jest.mock('@/app/reports/VideoProductionTrackerReport', () => ({
  __esModule: true,
  default: () => null,
}));

import ReportsClient from '@/app/reports/ReportsClient';

describe('PM e-Vidya — ReportsClient H1 Status & Provenance Rendering', () => {
  const baseComponents = [
    {
      id: 'comp-1',
      componentNo: 1,
      name: 'Digital Content Development & Production',
      approvedBudget: 10000000,
      expenditureIncurred: 100000,
      unutilizedBalance: 9900000,
      utilizationPercent: '1.00',
    },
  ];

  it('does not render any failure or partial banner on COMPLETE status with database source', () => {
    render(
      <ReportsClient
        components={baseComponents}
        role="ADMIN"
        comprehensiveData={{
          success: true,
          dataStatus: 'COMPLETE',
          partialErrors: [],
          smes: [],
          production: [],
          productionSource: { source: 'database', isFallback: false },
          auditLogs: [],
          epicWorkEntries: [],
          topicProductionRecords: [],
        }}
      />
    );

    expect(screen.queryByText(/Partial Report Data Loaded:/i)).toBeNull();
    expect(screen.queryByText(/Report Data Unavailable \(Complete Failure\):/i)).toBeNull();
    expect(screen.queryByText(/LiveStore Fallback Active for Legacy Production Records:/i)).toBeNull();
  });

  it('renders clear partial-data warning when dataStatus is PARTIAL and lists failed sections', () => {
    render(
      <ReportsClient
        components={baseComponents}
        role="ADMIN"
        comprehensiveData={{
          success: true,
          dataStatus: 'PARTIAL',
          partialErrors: [{ section: 'auditLogs', label: 'Audit Logs', reason: 'AuditLog read timeout' }],
          smes: [{ id: 'sme-1', name: 'Priya S', workEntries: [] }],
          production: [],
          productionSource: { source: 'database', isFallback: false },
          auditLogs: [],
          epicWorkEntries: [],
          topicProductionRecords: [],
        }}
      />
    );

    const statusBanner = screen.getByRole('status');
    expect(statusBanner.textContent || '').toMatch(/Partial Report Data Loaded:/i);
    expect(statusBanner.textContent || '').toMatch(/Audit Logs/i);
    expect(statusBanner.textContent || '').toMatch(/unavailable rather than empty/i);
  });

  it('renders complete failure alert when dataStatus is FAILED', () => {
    render(
      <ReportsClient
        components={baseComponents}
        role="ADMIN"
        comprehensiveData={{
          success: false,
          dataStatus: 'FAILED',
          error: 'SME Master & Payments: SME fail; Audit Logs: Audit fail',
          partialErrors: [
            { section: 'smes', label: 'SME Master & Payments', reason: 'SME fail' },
            { section: 'auditLogs', label: 'Audit Logs', reason: 'Audit fail' },
          ],
          smes: [],
          production: [],
          productionSource: { source: 'unavailable', isFallback: true, reason: 'DB_ERROR' },
          auditLogs: [],
          epicWorkEntries: [],
          topicProductionRecords: [],
        }}
      />
    );

    const alertBanner = screen.getByRole('alert');
    expect(alertBanner.textContent || '').toMatch(/Report Data Unavailable \(Complete Failure\):/i);
    expect(alertBanner.textContent || '').toMatch(/SME Master & Payments/i);
  });

  it('renders LiveStore fallback provenance notice when legacy ProductionRecord uses fallback', () => {
    render(
      <ReportsClient
        components={baseComponents}
        role="ADMIN"
        comprehensiveData={{
          success: true,
          dataStatus: 'COMPLETE',
          partialErrors: [],
          smes: [],
          production: [],
          productionSource: {
            source: 'livestore_fallback',
            isFallback: true,
            reason: 'P2021',
            notice: 'LiveStore fallback active: public.ProductionRecord table does not exist (P2021).',
          },
          auditLogs: [],
          epicWorkEntries: [],
          topicProductionRecords: [],
        }}
      />
    );

    const statusBanner = screen.getByRole('status');
    expect(statusBanner.textContent || '').toMatch(/LiveStore Fallback Active for Legacy Production Records:/i);
    expect(statusBanner.textContent || '').toMatch(/P2021/i);
  });

  it('renders fallback notice naming all non-production sections served by LiveStore fallback', () => {
    render(
      <ReportsClient
        components={baseComponents}
        role="ADMIN"
        comprehensiveData={{
          success: true,
          dataStatus: 'COMPLETE',
          partialErrors: [],
          fallbackSections: [
            { section: 'smes', label: 'SME Master & Payments', reason: 'P1017' },
            { section: 'auditLogs', label: 'Audit Logs', reason: 'P1017' },
          ],
          smes: [],
          production: [],
          productionSource: { source: 'database', isFallback: false },
          auditLogs: [],
          epicWorkEntries: [],
          topicProductionRecords: [],
        }}
      />
    );

    const statusBanner = screen.getByRole('status');
    expect(statusBanner.textContent || '').toMatch(/LiveStore Fallback Active for Report Sections:/i);
    expect(statusBanner.textContent || '').toMatch(/SME Master & Payments \(P1017\)/i);
    expect(statusBanner.textContent || '').toMatch(/Audit Logs \(P1017\)/i);
  });
});
