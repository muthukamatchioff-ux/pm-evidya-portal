/**
 * @jest-environment node
 */
import { describe, it, expect, beforeEach, afterEach } from '@jest/globals';

jest.mock('next/headers', () => ({
  __esModule: true,
  cookies: jest.fn(async () => ({
    get: jest.fn(() => undefined),
    set: jest.fn(),
  })),
}));

jest.mock('@/lib/prisma', () => {
  const resilience = jest.requireActual('../src/lib/dbResilience');
  return {
    __esModule: true,
    prisma: {
      budgetHead: { findMany: jest.fn() },
      humanResource: { findMany: jest.fn() },
      user: { findMany: jest.fn() },
      sMEWorkEntry: { findMany: jest.fn() },
      sME: { findMany: jest.fn() },
      productionRecord: { findMany: jest.fn() },
      auditLog: { findMany: jest.fn() },
      videoLibrary: { findMany: jest.fn() },
      expenditure: { findMany: jest.fn() },
      payment: { findMany: jest.fn() },
      hRSalary: { findMany: jest.fn() },
      project: { findMany: jest.fn() },
    },
    isConnectionDrop: resilience.isConnectionDrop,
    getFallbackMetadata: resilience.getFallbackMetadata,
  };
});

jest.mock('@/lib/auth', () => ({
  __esModule: true,
  checkAuth: jest.fn(async () => ({ success: true, role: 'ADMIN' })),
  requireAuth: jest.fn(async () => ({ success: true })),
  getCurrentUser: jest.fn(async () => ({ id: 'admin-1', name: 'Admin', email: 'admin@nimi.org', role: 'ADMIN' })),
  getEmail: jest.fn(async () => 'admin@nimi.org'),
  getRole: jest.fn(async () => 'ADMIN'),
}));

jest.mock('@/lib/budgetMasterService', () => ({
  __esModule: true,
  getAuthoritativeSanctionedBudgets: jest.fn(async () => ({
    componentBudgetMap: { 1: 10000000, 2: 1000000 },
    totalSanctionedBudget: 11000000,
    components: [],
  })),
}));

jest.mock('@/app/video-production/actions', () => ({
  __esModule: true,
  getTopicProductionRecords: jest.fn(async () => ({ success: true, data: [] })),
}));

import { prisma } from '@/lib/prisma';
import { markFallbackResult } from '@/lib/dbResilience';
import { loadSettingsPageData } from '@/app/settings/settingsData';
import { getComprehensiveReportData, generateReportData } from '@/app/reports/actions';

type AsyncMock = jest.Mock<Promise<any>, any[]>;
const mockPrisma = prisma as any;

describe('PM e-Vidya STEP 4 — Settings, Reports & Legacy Provenance', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
    jest.spyOn(console, 'log').mockImplementation(() => {});
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('1. Settings Page Fallback Provenance (loadSettingsPageData)', () => {
    it('returns clean database provenance with zero notices when all 4 queries return live PostgreSQL rows', async () => {
      (mockPrisma.budgetHead.findMany as AsyncMock).mockResolvedValueOnce([{ id: 'bh-1', name: '1. Digital Content' }]);
      (mockPrisma.humanResource.findMany as AsyncMock).mockResolvedValueOnce([{ id: 'hr-1', name: 'Editor A' }]);
      (mockPrisma.user.findMany as AsyncMock).mockResolvedValueOnce([{ id: 'u-1', email: 'admin@nimi.org', role: 'ADMIN' }]);
      (mockPrisma.sMEWorkEntry.findMany as AsyncMock).mockResolvedValueOnce([{ id: 'we-1', epicSequence: 1, trade: 'Fitter', topic: 'Safety' }]);

      const data = await loadSettingsPageData();
      expect(data.unavailableNotices).toEqual([]);
      expect(data.sectionSources.budgetHeads).toMatchObject({ source: 'database', isFallback: false });
      expect(data.sectionSources.hrs).toMatchObject({ source: 'database', isFallback: false });
      expect(data.sectionSources.users).toMatchObject({ source: 'database', isFallback: false });
      expect(data.sectionSources.epics).toMatchObject({ source: 'database', isFallback: false });
      expect(data.budgetHeads).toHaveLength(1);
      expect(data.hrs).toHaveLength(1);
      expect(data.users).toHaveLength(1);
      expect(data.availableEpics).toHaveLength(1);
    });

    it('detects WeakMap LiveStore fallback even on fulfilled promises across BudgetHead, HumanResource, User, and SMEWorkEntry', async () => {
      const fbHeads = markFallbackResult([{ id: 'bh-fb', name: 'Fallback Head' }], {
        isFallback: true,
        source: 'livestore_fallback',
        model: 'BudgetHead',
        operation: 'findMany',
        reason: 'P1017',
        timestamp: new Date().toISOString(),
      });
      const fbHrs = markFallbackResult([], {
        isFallback: true,
        source: 'livestore_fallback',
        model: 'HumanResource',
        operation: 'findMany',
        reason: 'P2021',
        timestamp: new Date().toISOString(),
      });
      const fbUsers = markFallbackResult([{ id: 'u-fb', email: 'admin@nimi.org' }], {
        isFallback: true,
        source: 'livestore_fallback',
        model: 'User',
        operation: 'findMany',
        reason: 'P1017',
        timestamp: new Date().toISOString(),
      });
      const fbEpics = markFallbackResult([{ id: 'we-fb', epicSequence: 1 }], {
        isFallback: true,
        source: 'livestore_fallback',
        model: 'SMEWorkEntry',
        operation: 'findMany',
        reason: 'kind: Closed',
        timestamp: new Date().toISOString(),
      });

      (mockPrisma.budgetHead.findMany as AsyncMock).mockResolvedValueOnce(fbHeads);
      (mockPrisma.humanResource.findMany as AsyncMock).mockResolvedValueOnce(fbHrs);
      (mockPrisma.user.findMany as AsyncMock).mockResolvedValueOnce(fbUsers);
      (mockPrisma.sMEWorkEntry.findMany as AsyncMock).mockResolvedValueOnce(fbEpics);

      const data = await loadSettingsPageData();
      expect(data.sectionSources.budgetHeads).toMatchObject({ source: 'livestore_fallback', isFallback: true, reason: 'P1017' });
      expect(data.sectionSources.hrs).toMatchObject({ source: 'livestore_fallback', isFallback: true, reason: 'P2021' });
      expect(data.sectionSources.users).toMatchObject({ source: 'livestore_fallback', isFallback: true, reason: 'P1017' });
      expect(data.sectionSources.epics).toMatchObject({ source: 'livestore_fallback', isFallback: true, reason: 'kind: Closed' });
      expect(data.unavailableNotices).toHaveLength(4);
      expect(data.unavailableNotices.join(' ')).toContain('BudgetHead');
      expect(data.unavailableNotices.join(' ')).toContain('HumanResource');
      expect(data.unavailableNotices.join(' ')).toContain('User');
      expect(data.unavailableNotices.join(' ')).toContain('SMEWorkEntry');
    });

    it('isolates rejected table query as unavailable without discarding live sibling sections', async () => {
      (mockPrisma.budgetHead.findMany as AsyncMock).mockResolvedValueOnce([{ id: 'bh-1', name: 'Live Head' }]);
      (mockPrisma.humanResource.findMany as AsyncMock).mockRejectedValueOnce({ code: 'P2021', meta: { table: 'public.HumanResource' }, message: 'missing' });
      (mockPrisma.user.findMany as AsyncMock).mockResolvedValueOnce([{ id: 'u-1', email: 'a@b.c' }]);
      (mockPrisma.sMEWorkEntry.findMany as AsyncMock).mockResolvedValueOnce([{ id: 'we-1', epicSequence: 1 }]);

      const data = await loadSettingsPageData();
      expect(data.budgetHeads).toHaveLength(1);
      expect(data.users).toHaveLength(1);
      expect(data.availableEpics).toHaveLength(1);
      expect(data.hrs).toEqual([]);
      expect(data.sectionSources.hrs).toMatchObject({ source: 'unavailable', isFallback: true, reason: 'P2021' });
      expect(data.sectionSources.budgetHeads.isFallback).toBe(false);
      expect(data.unavailableNotices).toHaveLength(1);
      expect(data.unavailableNotices[0]).toContain('HumanResource');
    });
  });

  describe('2. Comprehensive Reports Provenance (getComprehensiveReportData)', () => {
    it('retains LiveStore fallback metadata per section without discarding or modifying records', async () => {
      const fbSmes = markFallbackResult(
        [
          {
            id: 'sme-fb-1',
            name: 'Priya S',
            workEntries: [{ id: 'we-1', epicSequence: 1, payments: [{ id: 'pay-1', amount: 30745 }], documents: [] }],
          },
        ],
        {
          isFallback: true,
          source: 'livestore_fallback',
          model: 'SME',
          operation: 'findMany',
          reason: 'P1017',
          timestamp: new Date().toISOString(),
        }
      );
      const fbAudit = markFallbackResult([{ id: 'aud-fb-1', action: 'SYNC' }], {
        isFallback: true,
        source: 'livestore_fallback',
        model: 'AuditLog',
        operation: 'findMany',
        reason: 'P1017',
        timestamp: new Date().toISOString(),
      });

      (mockPrisma.sME.findMany as AsyncMock).mockResolvedValueOnce(fbSmes);
      (mockPrisma.productionRecord.findMany as AsyncMock).mockResolvedValueOnce([{ id: 'pr-live-1', status: 'FINALIZED' }]);
      (mockPrisma.auditLog.findMany as AsyncMock).mockResolvedValueOnce(fbAudit);
      (mockPrisma.sMEWorkEntry.findMany as AsyncMock).mockResolvedValueOnce([]);
      (mockPrisma.videoLibrary.findMany as AsyncMock).mockResolvedValueOnce([]);

      const report = await getComprehensiveReportData();
      expect(report.dataStatus).toBe('COMPLETE');
      expect(report.partialErrors).toEqual([]);
      expect(report.fallbackSections.map((s: any) => s.section)).toEqual(['smes', 'auditLogs']);
      expect(report.sectionSources.smes).toMatchObject({ source: 'livestore_fallback', isFallback: true, reason: 'P1017' });
      expect(report.sectionSources.auditLogs).toMatchObject({ source: 'livestore_fallback', isFallback: true, reason: 'P1017' });
      expect(report.sectionSources.production).toMatchObject({ source: 'database', isFallback: false });
      expect(report.smes[0].workEntries[0].payments[0].amount).toBe(30745);
      expect(report.auditLogs).toHaveLength(1);
      expect(report.production).toHaveLength(1);
    });
  });

  describe('3. Legacy Report Generation Provenance (generateReportData)', () => {
    it('returns database provenance for live BudgetHead / Expenditure queries with intact budget figures', async () => {
      (mockPrisma.budgetHead.findMany as AsyncMock).mockResolvedValueOnce([
        { id: 'bh-1', name: '1. Digital Content Development', approvedBudget: 1 },
      ]);

      const res = await generateReportData('financial_overview', '', '');
      expect(res.success).toBe(true);
      expect(res.dataSource).toBe('database');
      expect(res.isFallback).toBe(false);
      // Preserves authoritative Budget Master sanctioned figure (10,000,000)
      expect(res.data[0].approvedBudget).toBe(10000000);
    });

    it('tags LiveStore fallback on legacy report queries instead of presenting fallback data as live DB', async () => {
      const fbProjects = markFallbackResult(
        [{ id: 'proj-fb-1', projectCode: 'PM-EVIDYA-001', title: 'Fallback Project' }],
        {
          isFallback: true,
          source: 'livestore_fallback',
          model: 'Project',
          operation: 'findMany',
          reason: 'P2021',
          timestamp: new Date().toISOString(),
        }
      );
      (mockPrisma.project.findMany as AsyncMock).mockResolvedValueOnce(fbProjects);

      const res = await generateReportData('projects', '', '');
      expect(res.success).toBe(true);
      expect(res.dataSource).toBe('livestore_fallback');
      expect(res.isFallback).toBe(true);
      expect(res.reason).toBe('P2021');
      expect(res.data).toHaveLength(1);
    });

    it('marks missing-table / failed legacy reports as unavailable and rejects unimplemented handlers explicitly', async () => {
      (mockPrisma.payment.findMany as AsyncMock).mockRejectedValueOnce({
        code: 'P2021',
        meta: { table: 'public.Payment' },
        message: 'table does not exist',
      });

      const failedRes = await generateReportData('sme_payment', '2026-01-01', '2026-12-31');
      expect(failedRes.success).toBe(false);
      expect(failedRes.dataSource).toBe('unavailable');
      expect(failedRes.isFallback).toBe(true);
      expect(failedRes.data).toEqual([]);
      expect(failedRes.reason).toBe('P2021');

      const unimplRes = await generateReportData('modules', '', '');
      expect(unimplRes.success).toBe(false);
      expect(unimplRes.dataSource).toBe('unimplemented');
      expect(unimplRes.isFallback).toBe(true);
      expect(unimplRes.data).toEqual([]);
    });
  });
});
