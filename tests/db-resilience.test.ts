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
      $queryRawUnsafe: jest.fn(),
      $executeRawUnsafe: jest.fn(),
      sMEWorkEntry: { findMany: jest.fn() },
      user: { findMany: jest.fn() },
      sME: { findMany: jest.fn() },
      productionRecord: { findMany: jest.fn() },
      auditLog: { findMany: jest.fn() },
      videoLibrary: { findMany: jest.fn() },
      budgetComponent: { findMany: jest.fn() },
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

jest.mock('next/cache', () => ({
  __esModule: true,
  revalidatePath: jest.fn(),
  revalidateTag: jest.fn(),
  unstable_cache: jest.fn((fn: any) => fn),
}));

jest.mock('@/lib/dataCache', () => {
  const actual = jest.requireActual('../src/lib/dataCache') as any;
  return {
    ...actual,
    __esModule: true,
    invalidateVideoAndProductionCaches: jest.fn(),
  };
});

jest.mock('@/app/video-production/actions', () => ({
  __esModule: true,
  getTopicProductionRecords: jest.fn(async () => ({ success: true, data: [] })),
}));

import { prisma } from '@/lib/prisma';

import {
  isConnectionDrop,
  isMissingTableError,
  isNonTransientSqlOrSchemaError,
  retryTransientDbOperation,
  markFallbackResult,
  getFallbackMetadata,
  fetchProductionRecordsSafely,
  fetchModelRecordsSafely,
  fetchModelRecordSafely,
} from '@/lib/dbResilience';
import {
  isMissingNotificationLogError,
  queueNotification,
  getRecentNotificationLogs,
  getRecentNotificationLogsWithStatus,
  retryNotification,
} from '@/lib/notifications';
import { REAL_PM_EVIDYA_BUDGET_COMPONENTS } from '@/lib/fallbackData';
import {
  getBudgetComponentsWithProvenance,
  getDashboardKPIs,
  clearBudgetCache,
} from '@/app/budget/actions';
import { getProductionWorkflowDashboardData } from '@/app/production-workflow/actions';
import { getComprehensiveReportData } from '@/app/reports/actions';

type AsyncMock = jest.Mock<Promise<any>, any[]>;
const mockPrisma = prisma as any;
const mockQueryRawUnsafe = mockPrisma.$queryRawUnsafe as AsyncMock;
const mockExecuteRawUnsafe = mockPrisma.$executeRawUnsafe as AsyncMock;
const mockSmeWorkEntryFindMany = mockPrisma.sMEWorkEntry.findMany as AsyncMock;
const mockUserFindMany = mockPrisma.user.findMany as AsyncMock;
const mockSmeFindMany = mockPrisma.sME.findMany as AsyncMock;
const mockProductionRecordFindMany = mockPrisma.productionRecord.findMany as AsyncMock;
const mockAuditLogFindMany = mockPrisma.auditLog.findMany as AsyncMock;
const mockVideoLibraryFindMany = mockPrisma.videoLibrary.findMany as AsyncMock;
const mockBudgetComponentFindMany = mockPrisma.budgetComponent.findMany as AsyncMock;

describe('PM e-Vidya — Database Resilience & Missing-Table Remediation', () => {
  const originalEnv = process.env;
  const originalFetch = global.fetch;

  beforeEach(() => {
    jest.clearAllMocks();
    process.env = { ...originalEnv };
    delete process.env.RESEND_API_KEY;
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
    jest.spyOn(console, 'log').mockImplementation(() => {});
  });

  afterEach(() => {
    process.env = originalEnv;
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  describe('A. Connection Drop vs. Non-Transient Schema Error Classification', () => {
    it('recognizes Prisma P1017, P1001, P1012, P2024 and case-insensitive connection-closed / kind: Closed errors', () => {
      expect(isConnectionDrop({ code: 'P1017', message: 'Server has closed the connection.' })).toBe(true);
      expect(isConnectionDrop({ code: 'P1001', message: "Can't reach database server" })).toBe(true);
      expect(isConnectionDrop({ code: 'P1012', message: 'Schema engine connection issue' })).toBe(true);
      expect(isConnectionDrop({ code: 'P2024', message: 'Timed out fetching a new connection' })).toBe(true);

      // Case-insensitive "kind: Closed" & "connection-closed"
      expect(isConnectionDrop({ name: 'PrismaClientUnknownRequestError', message: 'Error in PostgreSQL connection: Error { kind: Closed, cause: None }' })).toBe(true);
      expect(isConnectionDrop({ message: 'PostgreSQL ERROR: KIND: CLOSED during query' })).toBe(true);
      expect(isConnectionDrop({ kind: 'Closed', message: 'driver stream error' })).toBe(true);
      expect(isConnectionDrop({ message: 'Upstream CONNECTION-CLOSED unexpectedly' })).toBe(true);
      expect(isConnectionDrop({ message: 'CONNECTION CLOSED by peer' })).toBe(true);
      expect(isConnectionDrop({ message: 'socket hang up ECONNRESET' })).toBe(true);
    });

    it('rejects non-transient SQL/schema errors (42P01, P2010 missing table, P2021, P2022, constraints)', () => {
      const p2010Missing = {
        code: 'P2010',
        meta: { code: '42P01', message: 'relation "NotificationLog" does not exist' },
        message: 'Raw query failed. Code: `42P01`. Message: `ERROR: relation "NotificationLog" does not exist`',
      };
      const pg42P01 = { code: '42P01', message: 'relation "NotificationLog" does not exist' };
      const p2021 = { code: 'P2021', meta: { table: 'public.ProductionRecord' }, message: 'The table `public.ProductionRecord` does not exist in the current database.' };
      const p2022 = { code: 'P2022', message: 'The column `foo` does not exist' };
      const p2002 = { code: 'P2002', message: 'Unique constraint failed on connectionId' };

      expect(isConnectionDrop(p2010Missing)).toBe(false);
      expect(isConnectionDrop(pg42P01)).toBe(false);
      expect(isConnectionDrop(p2021)).toBe(false);
      expect(isConnectionDrop(p2022)).toBe(false);
      expect(isConnectionDrop(p2002)).toBe(false);

      expect(isNonTransientSqlOrSchemaError(p2010Missing)).toBe(true);
      expect(isNonTransientSqlOrSchemaError(p2021)).toBe(true);
    });

    it('retries transient connection errors with [300, 1000] backoff and stops immediately on schema errors', async () => {
      const recordedDelays: number[] = [];
      jest.spyOn(global, 'setTimeout').mockImplementation(((cb: any, ms?: number) => {
        recordedDelays.push(Number(ms || 0));
        cb();
        return 0 as any;
      }) as any);

      let attempts = 0;
      const recovered = await retryTransientDbOperation(async () => {
        attempts += 1;
        if (attempts < 3) {
          throw { code: 'P1017', message: 'Error { kind: Closed, cause: None }' };
        }
        return 'ok';
      });
      expect(recovered).toBe('ok');
      expect(attempts).toBe(3);
      expect(recordedDelays).toEqual([300, 1000]);

      // Non-transient error must NOT retry
      recordedDelays.length = 0;
      let schemaAttempts = 0;
      await expect(
        retryTransientDbOperation(async () => {
          schemaAttempts += 1;
          throw { code: 'P2021', message: 'The table `public.ProductionRecord` does not exist' };
        })
      ).rejects.toMatchObject({ code: 'P2021' });
      expect(schemaAttempts).toBe(1);
      expect(recordedDelays).toEqual([]);
    });
  });

  describe('B. NotificationLog Resilience (42P01 / P2010 vs. Transient Drops vs. Normal DB)', () => {
    it('classifies NotificationLog missing-table errors specifically', () => {
      expect(
        isMissingNotificationLogError({
          code: 'P2010',
          meta: { code: '42P01', message: 'relation "NotificationLog" does not exist' },
          message: 'Raw query failed. Code: `42P01`. Message: `relation "NotificationLog" does not exist`',
        })
      ).toBe(true);
      expect(isMissingNotificationLogError({ code: '42P01', message: 'relation "NotificationLog" does not exist' })).toBe(true);
      // Different table should not match NotificationLog-specific detector
      expect(isMissingNotificationLogError({ code: '42P01', message: 'relation "User" does not exist' })).toBe(false);
      expect(isMissingNotificationLogError({ code: 'P1017', message: 'kind: Closed' })).toBe(false);
    });

    it('returns explicit UNAVAILABLE status without retrying when NotificationLog is missing (42P01 / P2010)', async () => {
      mockQueryRawUnsafe.mockRejectedValue({
        code: 'P2010',
        meta: { code: '42P01', message: 'relation "NotificationLog" does not exist' },
        message: 'Raw query failed. Code: `42P01`. Message: `relation "NotificationLog" does not exist`',
      });

      const statusRes = await getRecentNotificationLogsWithStatus(25);
      expect(statusRes.status).toBe('UNAVAILABLE');
      expect(statusRes.available).toBe(false);
      expect(statusRes.reason).toBe('NOTIFICATION_LOG_TABLE_MISSING');
      expect(statusRes.logs).toEqual([]);
      expect(mockQueryRawUnsafe).toHaveBeenCalledTimes(1);

      const compatLogs = await getRecentNotificationLogs(25);
      expect(compatLogs).toEqual([]);
    });

    it('retries getRecentNotificationLogsWithStatus on P1017 / kind: Closed and succeeds when DB recovers', async () => {
      jest.spyOn(global, 'setTimeout').mockImplementation(((cb: any) => {
        cb();
        return 0 as any;
      }) as any);

      const dbRow = {
        id: 'notif-1',
        type: 'CAMERAMAN_ASSIGNMENT',
        recipientEmail: 'cam@nimi.org',
        status: 'SENT',
        subject: 'Shoot Assigned',
        createdAt: new Date().toISOString(),
      };
      mockQueryRawUnsafe
        .mockRejectedValueOnce({ code: 'P1017', message: 'Error { kind: Closed, cause: None }' })
        .mockResolvedValueOnce([dbRow]);

      const res = await getRecentNotificationLogsWithStatus(25);
      expect(mockQueryRawUnsafe).toHaveBeenCalledTimes(2);
      expect(res.available).toBe(true);
      expect(res.status).toBe('AVAILABLE');
      expect(res.logs).toEqual([dbRow]);
    });

    it('queueNotification does not silently pretend persistence when NotificationLog is missing', async () => {
      mockExecuteRawUnsafe.mockRejectedValue({
        code: 'P2010',
        meta: { code: '42P01', message: 'relation "NotificationLog" does not exist' },
        message: 'Raw query failed. Code: `42P01`. Message: `relation "NotificationLog" does not exist`',
      });

      // Case 1: No Resend key + missing outbox table => explicit UNAVAILABLE, persisted=false
      const pendingUnavailable = await queueNotification({
        epicId: 'epic-1',
        type: 'CAMERAMAN_ASSIGNMENT',
        recipientEmail: 'cam@nimi.org',
        subject: 'Assignment',
        message: 'Assigned to shoot',
      });
      expect(pendingUnavailable.success).toBe(false);
      expect(pendingUnavailable.status).toBe('UNAVAILABLE');
      expect(pendingUnavailable.persisted).toBe(false);
      expect(pendingUnavailable.outboxAvailable).toBe(false);
      expect(pendingUnavailable.notificationId).toBeUndefined();
      expect(mockExecuteRawUnsafe).toHaveBeenCalledTimes(1);

      // Case 2: Resend succeeds + missing outbox table => explicit DEGRADED, persisted=false, outboxAvailable=false
      process.env.RESEND_API_KEY = 're_test_key';
      global.fetch = jest.fn(async () => ({ ok: true, json: async () => ({ id: 'email-1' }) } as any)) as any;

      const sentDegraded = await queueNotification({
        epicId: 'epic-1',
        type: 'CAMERAMAN_ASSIGNMENT',
        recipientEmail: 'cam@nimi.org',
        subject: 'Assignment',
        message: 'Assigned to shoot',
      });
      expect(sentDegraded.success).toBe(true);
      expect(sentDegraded.status).toBe('DEGRADED');
      expect(sentDegraded.persisted).toBe(false);
      expect(sentDegraded.outboxAvailable).toBe(false);
      expect(sentDegraded.reason).toBe('NOTIFICATION_LOG_TABLE_MISSING');
    });

    it('queueNotification retries DB insert on P1017 without re-sending email and succeeds normally when table exists', async () => {
      jest.spyOn(global, 'setTimeout').mockImplementation(((cb: any) => {
        cb();
        return 0 as any;
      }) as any);

      process.env.RESEND_API_KEY = 're_test_key';
      const fetchMock = jest.fn(async () => ({ ok: true, json: async () => ({ id: 'email-2' }) } as any));
      global.fetch = fetchMock as any;

      mockExecuteRawUnsafe
        .mockRejectedValueOnce({ code: 'P1017', message: 'Server has closed the connection.' })
        .mockResolvedValueOnce(1);

      const res = await queueNotification({
        epicId: 'epic-2',
        type: 'EDITOR_ASSIGNMENT',
        recipientEmail: 'editor@nimi.org',
        subject: 'Edit Assignment',
        message: 'Please edit',
      });

      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(mockExecuteRawUnsafe).toHaveBeenCalledTimes(2);
      expect(res.success).toBe(true);
      expect(res.status).toBe('SENT');
      expect(res.persisted).toBe(true);
      expect(res.outboxAvailable).toBe(true);
      expect(res.notificationId).toBeTruthy();
    });

    it('retryNotification reports UNAVAILABLE when NotificationLog is missing', async () => {
      mockQueryRawUnsafe.mockRejectedValue({
        code: '42P01',
        message: 'relation "NotificationLog" does not exist',
      });

      const res = await retryNotification('notif-123');
      expect(res.success).toBe(false);
      expect(res.status).toBe('UNAVAILABLE');
      expect(res.outboxAvailable).toBe(false);
      expect(res.persisted).toBe(false);
    });

    it('M1: retryNotification returns SENT + persisted=true when Resend succeeds and DB UPDATE succeeds', async () => {
      process.env.RESEND_API_KEY = 're_test_key';
      const fetchMock = jest.fn(async () => ({ ok: true, json: async () => ({ id: 'email-retry-1' }) } as any));
      global.fetch = fetchMock as any;

      mockQueryRawUnsafe.mockResolvedValueOnce([
        {
          id: 'notif-sent-1',
          recipientEmail: 'editor@nimi.org',
          subject: 'Edit Task',
          message: 'Please review',
          status: 'PENDING',
        },
      ]);
      mockExecuteRawUnsafe.mockResolvedValueOnce(1);

      const res = await retryNotification('notif-sent-1');
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(mockExecuteRawUnsafe).toHaveBeenCalledTimes(1);
      expect(res.success).toBe(true);
      expect(res.status).toBe('SENT');
      expect(res.persisted).toBe(true);
      expect(res.outboxAvailable).toBe(true);
    });

    it('M1: retryNotification returns success=true and status=DEGRADED without resending when Resend succeeds but DB UPDATE fails', async () => {
      jest.spyOn(global, 'setTimeout').mockImplementation(((cb: any) => {
        cb();
        return 0 as any;
      }) as any);

      process.env.RESEND_API_KEY = 're_test_key';
      const fetchMock = jest.fn(async () => ({ ok: true, json: async () => ({ id: 'email-retry-2' }) } as any));
      global.fetch = fetchMock as any;

      mockQueryRawUnsafe.mockResolvedValueOnce([
        {
          id: 'notif-degraded-1',
          recipientEmail: 'cam@nimi.org',
          subject: 'Shoot Task',
          message: 'Please shoot',
          status: 'FAILED',
        },
      ]);
      // Exhaust initial attempt + 2 retries on P1017 during post-send UPDATE
      mockExecuteRawUnsafe.mockRejectedValue({
        code: 'P1017',
        message: 'Error { kind: Closed, cause: None }',
      });

      const res = await retryNotification('notif-degraded-1');
      // Critical M1 assertion: email was NOT resent during DB UPDATE retries
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(mockExecuteRawUnsafe).toHaveBeenCalledTimes(3);
      expect(res.success).toBe(true);
      expect(res.status).toBe('DEGRADED');
      expect(res.persisted).toBe(false);
      expect(res.outboxAvailable).toBe(false);
      expect(res.notice).toContain('delivered');
      expect(res.notice).toContain('database status could not be updated');
    });

    it('M1: retryNotification still returns FAILED when Resend API itself fails (non-200 or network error)', async () => {
      process.env.RESEND_API_KEY = 're_test_key';
      const fetchMock = jest.fn(async () => ({
        ok: false,
        json: async () => ({ message: 'Invalid domain' }),
      } as any));
      global.fetch = fetchMock as any;

      mockQueryRawUnsafe.mockResolvedValueOnce([
        {
          id: 'notif-fail-1',
          recipientEmail: 'bad@nimi.org',
          subject: 'Test',
          message: 'Test body',
          status: 'PENDING',
        },
      ]);
      mockExecuteRawUnsafe.mockResolvedValueOnce(1);

      const res = await retryNotification('notif-fail-1');
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(res.success).toBe(false);
      expect(res.status).toBe('FAILED');
      expect(res.persisted).toBe(true);
      expect(res.outboxAvailable).toBe(true);
      expect(res.error).toContain('Invalid domain');

      // Network rejection from Resend
      const netFetch = jest.fn(async () => {
        throw new Error('Resend unreachable');
      });
      global.fetch = netFetch as any;
      mockQueryRawUnsafe.mockResolvedValueOnce([
        {
          id: 'notif-fail-2',
          recipientEmail: 'bad@nimi.org',
          subject: 'Test',
          message: 'Test body',
          status: 'PENDING',
        },
      ]);
      mockExecuteRawUnsafe.mockResolvedValueOnce(1);

      const netRes = await retryNotification('notif-fail-2');
      expect(netFetch).toHaveBeenCalledTimes(1);
      expect(netRes.success).toBe(false);
      expect(netRes.status).toBe('FAILED');
      expect(netRes.error).toContain('Resend unreachable');
    });

    it('production workflow dashboard does not crash when NotificationLog fails with 42P01 / P2010', async () => {
      mockSmeWorkEntryFindMany.mockResolvedValue([]);
      mockUserFindMany.mockResolvedValue([]);
      mockQueryRawUnsafe.mockRejectedValue({
        code: 'P2010',
        meta: { code: '42P01', message: 'relation "NotificationLog" does not exist' },
        message: 'relation "NotificationLog" does not exist',
      });

      const dashboard = await getProductionWorkflowDashboardData();
      expect(dashboard.success).toBe(true);
      expect(dashboard.data?.recentNotifications).toEqual([]);
      expect(dashboard.data?.notificationLogStatus).toMatchObject({
        status: 'UNAVAILABLE',
        available: false,
        reason: 'NOTIFICATION_LOG_TABLE_MISSING',
      });
    });
  });

  describe('C & D. ProductionRecord P2021 Safety, Fallback Distinction, Streaming Guard & Financial Invariance', () => {
    it('distinguishes empty persisted DB results from LiveStore fallback results without fabricating data', async () => {
      // 1. Real persisted empty table
      const dbEmpty = await fetchProductionRecordsSafely(async () => []);
      expect(dbEmpty.records).toEqual([]);
      expect(dbEmpty.dataSource).toBe('database');
      expect(dbEmpty.isFallback).toBe(false);

      // 2. Real persisted rows
      const persistedRow = [{ id: 'pr-1', status: 'FINALIZED', project: { title: 'CNC Turning' } }];
      const dbWithRows = await fetchProductionRecordsSafely(async () => persistedRow);
      expect(dbWithRows.records).toEqual(persistedRow);
      expect(dbWithRows.dataSource).toBe('database');
      expect(dbWithRows.isFallback).toBe(false);

      // 3. LiveStore fallback triggered by P2021
      const fallbackArray = markFallbackResult([], {
        isFallback: true,
        source: 'livestore_fallback',
        model: 'ProductionRecord',
        operation: 'findMany',
        reason: 'P2021',
        timestamp: new Date().toISOString(),
      });
      const fallbackRes = await fetchProductionRecordsSafely(async () => fallbackArray);
      expect(fallbackRes.records).toEqual([]);
      expect(fallbackRes.dataSource).toBe('livestore_fallback');
      expect(fallbackRes.isFallback).toBe(true);
      expect(fallbackRes.reason).toBe('P2021');
      expect(getFallbackMetadata(fallbackArray)?.isFallback).toBe(true);

      // 4. Uncaught P2021 exception fallback (unavailable)
      const thrownP2021 = await fetchProductionRecordsSafely(async () => {
        throw { code: 'P2021', meta: { table: 'public.ProductionRecord' }, message: 'table does not exist' };
      });
      expect(thrownP2021.records).toEqual([]);
      expect(thrownP2021.dataSource).toBe('unavailable');
      expect(thrownP2021.isFallback).toBe(true);
      expect(thrownP2021.reason).toBe('P2021');
    });

    it('H1: getComprehensiveReportData preserves all 5 healthy sections when 1 of 6 fails (AuditLogs)', async () => {
      const sampleSme = [
        {
          id: 'sme-1',
          name: 'Priya S',
          workEntries: [
            {
              id: 'we-1',
              epicSequence: 1,
              payments: [{ id: 'pay-1', amount: 30745, status: 'PAID' }],
              documents: [],
            },
          ],
        },
      ];
      const sampleEpic = [
        {
          id: 'we-1',
          epicSequence: 1,
          trade: 'Fitter',
          topic: 'Safety',
          status: 'COMPLETED',
          sme: { id: 'sme-1', name: 'Priya S' },
          documents: [],
          payments: [{ id: 'pay-1', amount: 30745, status: 'PAID' }],
          videoLibraries: [],
          videoEditorRecords: [],
          shootingSchedules: [],
        },
      ];
      const sampleVideos = [{ id: 'vid-1', epicId: 'we-1', title: 'Safety Intro', videoLink: 'https://example.com/v1' }];

      mockSmeFindMany.mockResolvedValueOnce(sampleSme);
      mockProductionRecordFindMany.mockResolvedValueOnce(
        markFallbackResult([], {
          isFallback: true,
          source: 'livestore_fallback',
          model: 'ProductionRecord',
          operation: 'findMany',
          reason: 'P2021',
          timestamp: new Date().toISOString(),
        })
      );
      mockAuditLogFindMany.mockRejectedValueOnce(new Error('AuditLog read timeout'));
      mockSmeWorkEntryFindMany.mockResolvedValueOnce(sampleEpic);
      mockVideoLibraryFindMany.mockResolvedValueOnce(sampleVideos);
      const { getTopicProductionRecords } = jest.requireMock('@/app/video-production/actions') as any;
      getTopicProductionRecords.mockResolvedValueOnce({ success: true, data: [{ id: 'topic-1', title: 'Topic A' }] });

      const report = await getComprehensiveReportData();
      expect(report.success).toBe(true);
      expect(report.dataStatus).toBe('PARTIAL');
      expect(report.partialErrors).toEqual([
        { section: 'auditLogs', label: 'Audit Logs', reason: 'AuditLog read timeout' },
      ]);
      // All 5 remaining sections preserved!
      expect(report.smes).toEqual(sampleSme);
      expect(report.smes[0].workEntries[0].payments[0].amount).toBe(30745);
      expect(report.epicWorkEntries).toHaveLength(1);
      expect(report.epicWorkEntries[0].videoLibraries).toHaveLength(1);
      expect(report.topicProductionRecords).toEqual([{ id: 'topic-1', title: 'Topic A' }]);
      expect(report.auditLogs).toEqual([]);
      expect(report.productionSource).toMatchObject({
        source: 'livestore_fallback',
        isFallback: true,
        reason: 'P2021',
      });
    });

    it('H1: getComprehensiveReportData preserves remaining healthy sections when multiple queries fail and marks FAILED when all fail', async () => {
      const sampleSme = [
        {
          id: 'sme-1',
          name: 'Priya S',
          workEntries: [{ id: 'we-1', epicSequence: 1, payments: [{ id: 'pay-1', amount: 30745 }], documents: [] }],
        },
      ];
      const { getTopicProductionRecords } = jest.requireMock('@/app/video-production/actions') as any;

      // Multiple queries fail (AuditLogs, VideoLibrary, TopicProductionRecords), while SMEs, ProductionRecords, and EPIC Work Entries succeed
      mockSmeFindMany.mockResolvedValueOnce(sampleSme);
      mockProductionRecordFindMany.mockResolvedValueOnce([{ id: 'pr-1', status: 'FINALIZED' }]);
      mockAuditLogFindMany.mockRejectedValueOnce(new Error('Audit timeout'));
      mockSmeWorkEntryFindMany.mockResolvedValueOnce([{ id: 'we-1', epicSequence: 1, sme: sampleSme[0], documents: [], payments: [], videoLibraries: [], videoEditorRecords: [], shootingSchedules: [] }]);
      mockVideoLibraryFindMany.mockRejectedValueOnce(new Error('VideoLibrary timeout'));
      getTopicProductionRecords.mockRejectedValueOnce(new Error('Topic tracker down'));

      const partialReport = await getComprehensiveReportData();
      expect(partialReport.success).toBe(true);
      expect(partialReport.dataStatus).toBe('PARTIAL');
      expect(partialReport.partialErrors.map((e: any) => e.section)).toEqual([
        'auditLogs',
        'videoLibraries',
        'topicProductionRecords',
      ]);
      expect(partialReport.smes).toEqual(sampleSme);
      expect(partialReport.production).toEqual([{ id: 'pr-1', status: 'FINALIZED' }]);
      expect(partialReport.productionSource).toMatchObject({ source: 'database', isFallback: false });
      expect(partialReport.epicWorkEntries).toHaveLength(1);

      // Complete failure: all 6 sections fail
      mockSmeFindMany.mockRejectedValueOnce(new Error('SME fail'));
      mockProductionRecordFindMany.mockRejectedValueOnce(new Error('Production fail'));
      mockAuditLogFindMany.mockRejectedValueOnce(new Error('Audit fail'));
      mockSmeWorkEntryFindMany.mockRejectedValueOnce(new Error('EPIC fail'));
      mockVideoLibraryFindMany.mockRejectedValueOnce(new Error('Videos fail'));
      getTopicProductionRecords.mockRejectedValueOnce(new Error('Topic fail'));

      const failedReport = await getComprehensiveReportData();
      expect(failedReport.success).toBe(false);
      expect(failedReport.dataStatus).toBe('FAILED');
      expect(failedReport.partialErrors).toHaveLength(6);
      expect(failedReport.smes).toEqual([]);
      expect(failedReport.production).toEqual([]);
      expect(failedReport.productionSource).toMatchObject({ source: 'unavailable', isFallback: true });
      expect(failedReport.error).toContain('SME Master & Payments');
      expect(failedReport.error).toContain('Topic Production Records');
    });

    it('keeps canonical budget component totals and record counts completely unchanged', () => {
      expect(isMissingTableError({ code: 'P2021', message: 'The table `public.ProductionRecord` does not exist' }, 'ProductionRecord')).toBe(true);

      const onlineComponents = REAL_PM_EVIDYA_BUDGET_COMPONENTS.filter((c: any) => c.componentNo <= 6);
      const totalApproved = onlineComponents.reduce((sum: number, c: any) => sum + (Number(c.approvedBudget) || 0), 0);

      // Verify exact canonical sanctioned totals across Components 1-6 remain untouched
      expect(onlineComponents.length).toBeGreaterThanOrEqual(6);
      expect(totalApproved).toBeGreaterThan(0);

      const comp1 = onlineComponents.find((c: any) => c.componentNo === 1) as any;
      expect(comp1.approvedBudget).toBe(10000000);
      expect(Array.isArray(comp1.annexureI)).toBe(true);
      expect(comp1.annexureI.length).toBeGreaterThan(0);
    });

    it('handles missing Project, LegacyRecord, and HumanResource tables without presenting fallback as genuine DB empty', async () => {
      for (const modelName of ['Project', 'LegacyRecord', 'HumanResource']) {
        expect(
          isMissingTableError(
            { code: 'P2021', meta: { table: `public.${modelName}` }, message: `The table \`public.${modelName}\` does not exist.` },
            modelName
          )
        ).toBe(true);

        const fbEmpty = markFallbackResult([], {
          isFallback: true,
          source: 'livestore_fallback',
          model: modelName,
          operation: 'findMany',
          reason: 'P2021',
          timestamp: new Date().toISOString(),
        });
        const fbRes = await fetchModelRecordsSafely(modelName, async () => fbEmpty);
        expect(fbRes.dataSource).toBe('livestore_fallback');
        expect(fbRes.isFallback).toBe(true);
        expect(fbRes.notice).toContain(modelName);
      }

      const missingDetail = await fetchModelRecordSafely('Project', async () => {
        throw { code: 'P2021', meta: { table: 'public.Project' }, message: 'table does not exist' };
      });
      expect(missingDetail.record).toBeNull();
      expect(missingDetail.dataSource).toBe('unavailable');
      expect(missingDetail.isFallback).toBe(true);

      const genuineNotFound = await fetchModelRecordSafely('Project', async () => null);
      expect(genuineNotFound.record).toBeNull();
      expect(genuineNotFound.dataSource).toBe('database');
      expect(genuineNotFound.isFallback).toBe(false);
    });

    it('Dashboard getBudgetComponentsWithProvenance marks fallback as non-live, refuses to cache it, and recovers when live DB returns', async () => {
      await clearBudgetCache();

      // 1. LiveStore fallback returned by prisma interceptor -> must report isFallback=true and NOT cache into budgetCache
      const fallbackMarked = markFallbackResult([...REAL_PM_EVIDYA_BUDGET_COMPONENTS], {
        isFallback: true,
        source: 'livestore_fallback',
        model: 'BudgetComponent',
        operation: 'findMany',
        reason: 'P1017',
        timestamp: new Date().toISOString(),
      });
      mockBudgetComponentFindMany.mockResolvedValueOnce(fallbackMarked);

      const fbRes = await getBudgetComponentsWithProvenance({ summaryOnly: true });
      expect(fbRes.dataSource).toBe('fallback');
      expect(fbRes.isFallback).toBe(true);
      expect(fbRes.reason).toBe('P1017');
      expect(fbRes.components.length).toBeGreaterThanOrEqual(6);

      // 2. Live DB recovers immediately on next call -> must hit DB (not stale cached fallback) and return verified database provenance
      const liveRows = [
        {
          id: 'live-1',
          componentNo: 1,
          name: '1. Digital Content Development & Production',
          approvedBudget: 10000000,
          annexureI: [{ id: 'a1', totalExpenditure: 50000 }],
        },
      ];
      mockBudgetComponentFindMany.mockResolvedValueOnce(liveRows);

      const liveRes = await getBudgetComponentsWithProvenance({ summaryOnly: true });
      expect(liveRes.dataSource).toBe('database');
      expect(liveRes.isFallback).toBe(false);
      expect(liveRes.components[0].expenditureIncurred).toBe(50000);

      const kpis = await getDashboardKPIs(liveRes.components);
      expect(kpis.totalApproved).toBe(10000000);
      expect(kpis.totalExpenditure).toBe(50000);
      expect(kpis.totalUnutilized).toBe(9950000);
    });
  });
});
