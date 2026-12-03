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

jest.mock('next/cache', () => ({
  __esModule: true,
  revalidatePath: jest.fn(),
  revalidateTag: jest.fn(),
  updateTag: jest.fn(),
  unstable_cache: jest.fn((fn: any) => fn),
}));

jest.mock('@/lib/prisma', () => {
  const resilience = jest.requireActual('../src/lib/dbResilience');
  return {
    __esModule: true,
    prisma: {
      $queryRaw: jest.fn(),
      sMEWorkEntry: { findUnique: jest.fn(), findMany: jest.fn() },
      videoLibrary: { findMany: jest.fn() },
      auditLog: { findMany: jest.fn() },
      budgetComponent: { findMany: jest.fn() },
      budgetHead: { findMany: jest.fn() },
      humanResource: { findMany: jest.fn() },
      user: { findMany: jest.fn() },
      legacyRecord: { findMany: jest.fn() },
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

jest.mock('@/app/video-production/actions', () => ({
  __esModule: true,
  getTopicProductionRecords: jest.fn(async () => ({ success: true, data: [] })),
}));

jest.mock('@/app/settings/SettingsClient', () => ({
  __esModule: true,
  default: () => null,
}));

import { renderToStaticMarkup } from 'react-dom/server';
import { prisma } from '@/lib/prisma';
import { markFallbackResult } from '@/lib/dbResilience';
import { getAuthoritativeSanctionedBudgets, getAuthoritativeBudgetSummary } from '@/lib/budgetMasterService';
import { getEpicCompleteHistory } from '@/app/reports/actions';
import { GET as healthGet } from '@/app/api/health/route';
import SettingsPage from '@/app/settings/page';
import LegacyDataPage from '@/app/legacy/page';

type AsyncMock = jest.Mock<Promise<any>, any[]>;
const mockPrisma = prisma as any;

describe('PM e-Vidya STEP 5 — Gap Closure Verification (Server & SSR)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
    jest.spyOn(console, 'log').mockImplementation(() => {});
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('1. getEpicCompleteHistory retains fallback provenance and distinguishes unavailable table from 404', async () => {
    const sampleEntry = {
      id: 'epic-1',
      epicSequence: 1,
      trade: 'Fitter',
      topic: 'Safety',
      status: 'COMPLETED',
      smeId: 'sme-1',
      sme: { id: 'sme-1', name: 'Priya S' },
      documents: [],
      payments: [],
      videoLibraries: [],
      videoEditorRecords: [],
      shootingSchedules: [],
    };

    // A) Genuine live DB response
    (mockPrisma.sMEWorkEntry.findUnique as AsyncMock).mockResolvedValueOnce(sampleEntry);
    (mockPrisma.videoLibrary.findMany as AsyncMock).mockResolvedValueOnce([]);
    (mockPrisma.auditLog.findMany as AsyncMock).mockResolvedValueOnce([{ id: 'log-1', action: 'UPDATE' }]);

    const liveHistory = await getEpicCompleteHistory('epic-1');
    expect(liveHistory.success).toBe(true);
    expect(liveHistory.isFallback).toBe(false);
    expect(liveHistory.dataSource).toBe('database');
    expect(liveHistory.data?.auditLogs).toHaveLength(1);

    // B) AuditLog served from LiveStore fallback
    const fbAudit = markFallbackResult([{ id: 'log-fb', action: 'SYNC' }], {
      isFallback: true,
      source: 'livestore_fallback',
      model: 'AuditLog',
      operation: 'findMany',
      reason: 'P1017',
      timestamp: new Date().toISOString(),
    });
    (mockPrisma.sMEWorkEntry.findUnique as AsyncMock).mockResolvedValueOnce(sampleEntry);
    (mockPrisma.videoLibrary.findMany as AsyncMock).mockResolvedValueOnce([]);
    (mockPrisma.auditLog.findMany as AsyncMock).mockResolvedValueOnce(fbAudit);

    const fallbackHistory = await getEpicCompleteHistory('epic-1');
    expect(fallbackHistory.success).toBe(true);
    expect(fallbackHistory.isFallback).toBe(true);
    expect(fallbackHistory.dataSource).toBe('livestore_fallback');
    expect(fallbackHistory.data?.fallbackSections).toEqual(['AuditLog']);

    // C) SMEWorkEntry table missing -> unavailable (not 404 not found)
    (mockPrisma.sMEWorkEntry.findUnique as AsyncMock).mockRejectedValueOnce({
      code: 'P2021',
      meta: { table: 'public.SMEWorkEntry' },
      message: 'missing',
    });
    (mockPrisma.videoLibrary.findMany as AsyncMock).mockResolvedValueOnce([]);

    const unavailHistory = await getEpicCompleteHistory('epic-1');
    expect(unavailHistory.success).toBe(false);
    expect(unavailHistory.dataSource).toBe('unavailable');
    expect(unavailHistory.error).toContain('SMEWorkEntry');
  });

  it('2. getAuthoritativeSanctionedBudgets and Summary propagate fallback provenance without changing totals', async () => {
    const fbBudgetComps = markFallbackResult(
      [
        { id: 'c1', componentNo: 1, name: '1. Digital Content', approvedBudget: 10000000 },
        { id: 'c2', componentNo: 2, name: '2. Capacity Building', approvedBudget: 1000000 },
        { id: 'c3', componentNo: 3, name: '3. HR', approvedBudget: 7044000 },
        { id: 'c4', componentNo: 4, name: '4. Archive', approvedBudget: 194520 },
        { id: 'c5', componentNo: 5, name: '5. Telecast', approvedBudget: 600000 },
        { id: 'c6', componentNo: 6, name: '6. Advocacy', approvedBudget: 600000 },
      ],
      {
        isFallback: true,
        source: 'livestore_fallback',
        model: 'BudgetComponent',
        operation: 'findMany',
        reason: 'P1017',
        timestamp: new Date().toISOString(),
      }
    );

    (mockPrisma.budgetComponent.findMany as AsyncMock).mockResolvedValueOnce(fbBudgetComps);

    const { REAL_PM_EVIDYA_BUDGET_COMPONENTS } = await import('@/lib/fallbackData');
    const canonicalTotal = REAL_PM_EVIDYA_BUDGET_COMPONENTS.filter((c: any) => c.componentNo <= 6).reduce(
      (sum: number, c: any) => sum + (Number(c.approvedBudget) || 0),
      0
    );

    const masterRes = await getAuthoritativeSanctionedBudgets();
    expect(masterRes.isFallback).toBe(true);
    expect(masterRes.dataSource).toBe('fallback');
    expect(masterRes.fallbackReason).toBe('P1017');
    expect(masterRes.totalSanctionedBudget).toBe(canonicalTotal);

    // Next call recovers with live DB rows -> returns verified database provenance
    const liveBudgetComps = [
      { id: 'c1', componentNo: 1, name: '1. Digital Content', approvedBudget: 10000000, annexureI: [{ id: 'a1', totalExpenditure: 30000 }] },
      { id: 'c2', componentNo: 2, name: '2. Capacity Building', approvedBudget: 1000000, annexureII: [] },
      { id: 'c3', componentNo: 3, name: '3. HR', approvedBudget: 7044000, annexureIII: [] },
      { id: 'c4', componentNo: 4, name: '4. Archive', approvedBudget: 194520, annexureIV: [{ id: 'a4', totalExpenditure: 5000 }] },
      { id: 'c5', componentNo: 5, name: '5. Telecast', approvedBudget: 600000, annexureV: [] },
      { id: 'c6', componentNo: 6, name: '6. Advocacy', approvedBudget: 600000, annexureVI: [] },
    ];
    (mockPrisma.budgetComponent.findMany as AsyncMock).mockResolvedValue(liveBudgetComps);

    const liveSummary = await getAuthoritativeBudgetSummary();
    expect(liveSummary.isFallback).toBe(false);
    expect(liveSummary.dataSource).toBe('database');
    expect(liveSummary.totalSanctionedBudget).toBe(19438520);
    expect(liveSummary.totalExpenditure).toBe(35000);
  });

  it('3 & 9. SettingsPage and LegacyDataPage render fallback/unavailable notices accurately without faking live DB empty', async () => {
    // SettingsPage with BudgetHead LiveStore fallback and HumanResource P2021
    const fbBudgetHeads = markFallbackResult([], {
      isFallback: true,
      source: 'livestore_fallback',
      model: 'BudgetHead',
      operation: 'findMany',
      reason: 'P1017',
      timestamp: new Date().toISOString(),
    });
    (mockPrisma.budgetHead.findMany as AsyncMock).mockResolvedValueOnce(fbBudgetHeads);
    (mockPrisma.humanResource.findMany as AsyncMock).mockRejectedValueOnce({ code: 'P2021', meta: { table: 'public.HumanResource' }, message: 'missing' });
    (mockPrisma.user.findMany as AsyncMock).mockResolvedValueOnce([]);
    (mockPrisma.sMEWorkEntry.findMany as AsyncMock).mockResolvedValueOnce([]);

    const settingsEl = await SettingsPage();
    const settingsHtml = renderToStaticMarkup(settingsEl);
    expect(settingsHtml).toContain('Fallback / Partial Settings Notice:');
    expect(settingsHtml).toContain('BudgetHead');
    expect(settingsHtml).toContain('HumanResource');

    // LegacyDataPage with P2021 LiveStore fallback
    const fbLegacy = markFallbackResult([], {
      isFallback: true,
      source: 'livestore_fallback',
      model: 'LegacyRecord',
      operation: 'findMany',
      reason: 'P2021',
      timestamp: new Date().toISOString(),
    });
    (mockPrisma.legacyRecord.findMany as AsyncMock).mockResolvedValueOnce(fbLegacy);
    const legacyEl = await LegacyDataPage();
    const legacyHtml = renderToStaticMarkup(legacyEl);
    expect(legacyHtml).toContain('LiveStore Fallback Active:');
    expect(legacyHtml).toContain('LegacyRecord');

    // LegacyDataPage with verified live DB rows -> no fallback banner
    (mockPrisma.legacyRecord.findMany as AsyncMock).mockResolvedValueOnce([]);
    const cleanLegacyEl = await LegacyDataPage();
    const cleanLegacyHtml = renderToStaticMarkup(cleanLegacyEl);
    expect(cleanLegacyHtml).not.toContain('LiveStore Fallback Active:');
    expect(cleanLegacyHtml).not.toContain('Legacy Table Unavailable:');
  });

  it('9. /api/health retries transient P1017 / kind: Closed on ?db=true and reports connected on recovery', async () => {
    jest.spyOn(global, 'setTimeout').mockImplementation(((cb: any) => {
      cb();
      return 0 as any;
    }) as any);

    (mockPrisma.$queryRaw as AsyncMock)
      .mockRejectedValueOnce({ code: 'P1017', message: 'Error { kind: Closed, cause: None }' })
      .mockResolvedValueOnce([{ '?column?': 1 }]);

    const res = await healthGet(new Request('http://localhost/api/health?db=true'));
    const json = await res.json();
    expect(res.status).toBe(200);
    expect(mockPrisma.$queryRaw).toHaveBeenCalledTimes(2);
    expect(json.database).toBe('connected');
  });
});
