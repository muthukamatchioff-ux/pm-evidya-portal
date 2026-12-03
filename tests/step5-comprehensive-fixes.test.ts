/**
 * @jest-environment node
 */
import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';

describe('PM e-Vidya — Step 5 End-to-End Cache, Mutation & Provenance Regression Suite', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    jest.resetModules();
    jest.dontMock('@/lib/prisma');
    jest.dontMock('@/lib/auth');
    jest.dontMock('@/lib/audit');
    jest.dontMock('@/lib/dataCache');
    jest.dontMock('next/cache');
    jest.dontMock('bcryptjs');
    jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
    process.env = {
      ...originalEnv,
      NODE_ENV: 'test',
    };
  });

  afterEach(() => {
    process.env = originalEnv;
    jest.restoreAllMocks();
  });

  it('videoCatalogService excludes LiveStore fallback from unstable_cache and inMemoryVideoCache', async () => {
    const { markFallbackResult, getFallbackMetadata } = await import('@/lib/dbResilience');
    const cachedStore = new Map<string, unknown>();

    jest.doMock('@/lib/dataCache', () => ({
      CACHE_TAGS: {
        VIDEOS: 'videos',
        PRODUCTION: 'production',
        REPORTS: 'reports',
      },
      expireTags: jest.fn(),
      cachedQuery: <TArgs extends unknown[], TResult>(
        fn: (...args: TArgs) => Promise<TResult>,
        keyParts: string[]
      ) => {
        const key = keyParts.join(':');
        return async (...args: TArgs): Promise<TResult> => {
          if (cachedStore.has(key)) {
            return cachedStore.get(key) as TResult;
          }
          const result = await fn(...args);
          cachedStore.set(key, result);
          return result;
        };
      },
    }));

    const fallbackVideos = markFallbackResult(
      [
        {
          id: 'VID-001',
          title: 'Fallback Video',
          videoLink: 'https://example.com/fb',
          duration: '0:10:00',
          smeName: 'SME',
          epic: null,
        },
      ],
      {
        isFallback: true,
        source: 'livestore_fallback',
        model: 'VideoLibrary',
        operation: 'findMany',
        reason: 'P1017',
        timestamp: '2026-12-02T00:00:00.000Z',
      }
    );

    const liveVideos = [
      {
        id: 'VID-001',
        title: 'Live DB Video',
        videoLink: 'https://example.com/live',
        duration: '0:12:34',
        smeName: 'Verified Expert',
        trade: 'Electrician',
        epic: { epicSequence: 1, trade: 'Electrician', sme: { name: 'Verified Expert' } },
      },
    ];

    const findVideos = jest
      .fn<() => Promise<unknown[]>>()
      .mockResolvedValueOnce(fallbackVideos)
      .mockResolvedValueOnce(liveVideos);

    jest.doMock('@/lib/prisma', () => ({
      prisma: {
        videoLibrary: { findMany: findVideos },
        videoEditorRecord: { findMany: jest.fn(async () => []) },
        shootingSchedule: { findMany: jest.fn(async () => []) },
      },
    }));

    const { getAuthoritativeVideoLibrary } = await import('@/lib/videoCatalogService');

    const first = await getAuthoritativeVideoLibrary();
    expect(getFallbackMetadata(first)).toMatchObject({
      isFallback: true,
      source: 'livestore_fallback',
      reason: 'P1017',
    });
    expect(cachedStore.size).toBe(0);

    const second = await getAuthoritativeVideoLibrary();
    expect(getFallbackMetadata(second)).toBeNull();
    expect(findVideos).toHaveBeenCalledTimes(2);
    expect(cachedStore.size).toBe(1);
  });

  it('portalCacheWarmers never caches fallback results for components, accounts, or SMEs', async () => {
    const { markFallbackResult, getFallbackMetadata } = await import('@/lib/dbResilience');
    const cachedStore = new Map<string, unknown>();

    jest.doMock('@/lib/dataCache', () => ({
      CACHE_TAGS: {
        BUDGET_MASTER: 'bm',
        ANNEXURES: 'ann',
        ANNEXURE_1: 'a1',
        ANNEXURE_2: 'a2',
        ANNEXURE_3: 'a3',
        ANNEXURE_4: 'a4',
        ANNEXURE_5: 'a5',
        ANNEXURE_6: 'a6',
        REPORTS: 'rep',
        DOCUMENTS: 'doc',
        SMES: 'sme',
      },
      cachedQuery: <TArgs extends unknown[], TResult>(
        fn: (...args: TArgs) => Promise<TResult>,
        keyParts: string[]
      ) => {
        const key = keyParts.join(':');
        return async (...args: TArgs): Promise<TResult> => {
          const fullKey = `${key}:${JSON.stringify(args)}`;
          if (cachedStore.has(fullKey)) {
            return cachedStore.get(fullKey) as TResult;
          }
          const result = await fn(...args);
          cachedStore.set(fullKey, result);
          return result;
        };
      },
    }));

    const fbAccounts = markFallbackResult([], {
      isFallback: true,
      source: 'livestore_fallback',
      model: 'SMEWorkEntry',
      operation: 'findMany',
      reason: 'P1017',
      timestamp: '2026-12-02T00:00:00.000Z',
    });

    const findAccounts = jest
      .fn<() => Promise<unknown[]>>()
      .mockResolvedValueOnce(fbAccounts)
      .mockResolvedValueOnce([{ id: 'live-we-1', sme: { name: 'Live SME' } }]);

    jest.doMock('@/lib/prisma', () => ({
      getFallbackMetadata,
      prisma: {
        budgetComponent: {
          findUnique: jest.fn(async () => null),
          findMany: jest.fn(async () => []),
        },
        sMEWorkEntry: {
          findMany: findAccounts,
        },
        sME: {
          findMany: jest.fn(async () => []),
        },
        document: {
          findMany: jest.fn(async () => []),
        },
      },
    }));

    const warmers = await import('@/lib/portalCacheWarmers');

    const comp1 = await warmers.getCachedComponentByNo(1);
    expect(getFallbackMetadata(comp1)?.isFallback).toBe(true);
    expect(cachedStore.size).toBe(0);

    const acctFb = await warmers.getCachedAccountsWorkEntries();
    expect(getFallbackMetadata(acctFb)?.isFallback).toBe(true);
    expect(cachedStore.size).toBe(0);

    const acctLive = await warmers.getCachedAccountsWorkEntries();
    expect(getFallbackMetadata(acctLive)).toBeNull();
    expect(acctLive).toHaveLength(1);
    expect(cachedStore.size).toBe(1);
  });

  it('rejects fallback/unpersisted mutations in register, users API, accounts, and budget actions', async () => {
    const { markFallbackResult, getFallbackMetadata } = await import('@/lib/dbResilience');

    const fbUser = markFallbackResult(
      { id: 'fb-user-1', email: 'newuser@nimi.org', role: 'VIEWER', status: 'ACTIVE' },
      {
        isFallback: true,
        source: 'livestore_fallback',
        model: 'User',
        operation: 'create',
        reason: 'P1017',
        timestamp: '2026-12-02T00:00:00.000Z',
      }
    );

    const mockPrisma = {
      user: {
        findUnique: jest.fn(async () => null),
        create: jest.fn(async () => fbUser),
        update: jest.fn(async () => fbUser),
        delete: jest.fn(async () => null),
        findFirst: jest.fn(async () => null),
        count: jest.fn(async () => 2),
      },
      payment: {
        findUnique: jest.fn(async () => ({ id: 'pay-1', paymentDate: null })),
        update: jest.fn(async () => null),
      },
      annexureI: {
        create: jest.fn(async () => null),
      },
      annexureV: {
        delete: jest.fn(async () => {
          throw new Error('P1017 closed');
        }),
      },
    };

    jest.doMock('@/lib/prisma', () => ({
      prisma: mockPrisma,
      getFallbackMetadata,
    }));
    jest.doMock('@/lib/audit', () => ({
      logAudit: jest.fn(async () => null),
    }));
    jest.doMock('@/lib/dataCache', () => ({
      CACHE_TAGS: { BUDGET_MASTER: 'bm' },
      cachedQuery: <TArgs extends unknown[], TResult>(fn: (...args: TArgs) => Promise<TResult>) => fn,
      invalidateFinancialCaches: jest.fn(),
      invalidateSmeAndDocumentCaches: jest.fn(),
    }));
    jest.doMock('next/cache', () => ({
      revalidatePath: jest.fn(),
    }));

    const authMod = await import('@/lib/auth');
    const regRes = await authMod.register('someone@nimi.org', 'Secret123!');
    expect(regRes.success).toBe(false);

    jest.doMock('@/lib/auth', () => ({
      checkAuth: jest.fn(async () => ({ success: true, role: 'ADMIN' })),
      requireAuth: jest.fn(async () => {}),
      getEmail: jest.fn(async () => 'admin@nimi.org'),
      getRole: jest.fn(async () => 'ADMIN'),
    }));

    const usersRoute = await import('@/app/api/settings/users/route');
    const postRes = await usersRoute.POST(
      new Request('http://localhost/api/settings/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'newuser@nimi.org', password: 'Password123!' }),
      })
    );
    expect(postRes.status).toBe(503);

    const accountsActions = await import('@/app/accounts/actions');
    const payRes = await accountsActions.updatePaymentStatus('pay-1', 'PAID');
    expect(payRes.success).toBe(false);

    const budgetActions = await import('@/app/budget/actions');
    const addA1 = await budgetActions.addAnnexureIEntry({
      budgetComponentId: 'comp-1',
      honorarium: 1000,
      travelAllowance: 500,
    });
    expect(addA1.success).toBe(false);

    const delA5 = await budgetActions.deleteAnnexureVEntry('ann5-1');
    expect(delA5.success).toBe(false);
  });

  it('getCommunicationsWorkEntries attaches explicit livestore_fallback provenance on DB errors', async () => {
    const { getFallbackMetadata } = await import('@/lib/dbResilience');

    jest.doMock('@/lib/prisma', () => ({
      getFallbackMetadata,
      prisma: {
        sMEWorkEntry: {
          findMany: jest.fn(async () => {
            throw new Error('kind: Closed');
          }),
        },
      },
    }));
    jest.doMock('@/lib/auth', () => ({
      checkAuth: jest.fn(async () => ({ success: true, role: 'ADMIN' })),
      getEmail: jest.fn(async () => 'admin@nimi.org'),
    }));
    jest.doMock('@/lib/audit', () => ({
      logAudit: jest.fn(async () => null),
    }));
    jest.doMock('next/cache', () => ({
      revalidatePath: jest.fn(),
    }));

    const { getCommunicationsWorkEntries } = await import(
      '@/app/generator/deputation/actions'
    );
    const res = await getCommunicationsWorkEntries();
    expect(res.success).toBe(true);
    expect(res.dataSource).toBe('livestore_fallback');
    expect(res.isFallback).toBe(true);
    expect(Array.isArray(res.entries)).toBe(true);

    const { markFallbackResult } = await import('@/lib/dbResilience');
    const fbDoc = markFallbackResult(
      { id: 'fb-doc-1', name: 'Approval Letter', type: 'STAGE_A_APPROVAL_LETTER', status: 'SAVED' },
      {
        isFallback: true,
        source: 'livestore_fallback',
        model: 'Document',
        operation: 'create',
        reason: 'P1017',
        timestamp: '2026-12-02T00:00:00.000Z',
      }
    );
    jest.resetModules();
    jest.doMock('@/lib/prisma', () => ({
      getFallbackMetadata,
      prisma: {
        sMEWorkEntry: {
          findUnique: jest.fn(async () => ({ id: 'we-1', epicSequence: 1, sme: { name: 'Expert' } })),
        },
        document: {
          findFirst: jest.fn(async () => null),
          create: jest.fn(async () => fbDoc),
        },
      },
    }));
    jest.doMock('@/lib/auth', () => ({
      checkAuth: jest.fn(async () => ({ success: true, role: 'ADMIN' })),
      getEmail: jest.fn(async () => 'admin@nimi.org'),
    }));
    jest.doMock('@/lib/audit', () => ({ logAudit: jest.fn(async () => null) }));
    jest.doMock('next/cache', () => ({ revalidatePath: jest.fn() }));
    const deputationReloaded = await import('@/app/generator/deputation/actions');
    const stageRes = await deputationReloaded.saveCommunicationsStage('we-1', 'STAGE_A', { refNoPrefix: 'NIMI' });
    expect(stageRes.success).toBe(false);
  });

  it('content actions reject unpersisted LiveStore fallback writes in addVideo and updateVideo', async () => {
    const { markFallbackResult, getFallbackMetadata } = await import('@/lib/dbResilience');
    const fbVideo = markFallbackResult(
      { id: 'vid-fb-1', title: 'Test' },
      {
        isFallback: true,
        source: 'livestore_fallback',
        model: 'VideoLibrary',
        operation: 'create',
        reason: 'P1017',
        timestamp: '2026-12-02T00:00:00.000Z',
      }
    );

    jest.doMock('@/lib/prisma', () => ({
      prisma: {
        videoLibrary: {
          create: jest.fn(async () => fbVideo),
          update: jest.fn(async () => fbVideo),
        },
      },
    }));
    jest.doMock('@/lib/auth', () => ({
      checkAuth: jest.fn(async () => ({ success: true, role: 'ADMIN' })),
    }));
    jest.doMock('next/cache', () => ({ revalidatePath: jest.fn() }));
    jest.doMock('@/lib/videoCatalogService', () => ({
      getAuthoritativeVideoLibrary: jest.fn(async () => []),
      invalidateVideoCatalogCache: jest.fn(),
    }));
    jest.doMock('@/lib/videoDurationDetector', () => ({
      probeVideoDuration: jest.fn(async () => ({ success: true, seconds: 60 })),
    }));

    expect(getFallbackMetadata(fbVideo)?.isFallback).toBe(true);
    const { addVideo, updateVideo } = await import('@/app/content/actions');

    const addRes = await addVideo({
      smeName: 'Expert',
      trade: 'Electrician',
      title: 'Test Video',
      videoLink: 'https://example.com/v',
      duration: '0:01:00',
    });
    expect(addRes.success).toBe(false);

    const updRes = await updateVideo('vid-1', {
      smeName: 'Expert',
      trade: 'Electrician',
      title: 'Test Video',
      videoLink: 'https://example.com/v',
      duration: '0:01:00',
    });
    expect(updRes.success).toBe(false);
  });

  it('production-workflow mutations reject LiveStore fallback writes without queueing notifications', async () => {
    const { markFallbackResult } = await import('@/lib/dbResilience');
    const fbMeta = (model: string, operation: string) => ({
      isFallback: true as const,
      source: 'livestore_fallback' as const,
      model,
      operation,
      reason: 'P1017',
      timestamp: '2026-12-02T00:00:00.000Z',
    });

    const liveEntry = {
      id: 'epic-1',
      epicSequence: 12,
      trade: 'Electrician',
      topic: 'Safety Rules',
      isPublished: false,
      cameramanId: null,
      editorId: null,
      sme: { name: 'Expert' },
      cameraman: { id: 'cam-1', name: 'Cam' },
      editor: { id: 'ed-1', name: 'Editor' },
      shootingSchedules: [{ id: 'shoot-1', videoTitle: 'Safety Rules', status: 'Completed' }],
      videoEditorRecords: [
        {
          id: 'ver-1',
          assignedVideo: 'Safety Rules',
          status: 'Completed',
          finalVideoFile: 'https://example.com/final.mp4',
          reviewComments: '{}',
        },
      ],
      videoLibraries: [{ id: 'vl-1', title: 'Safety Rules', videoLink: 'https://example.com/final.mp4' }],
      finalVideoRecords: [],
    };

    const fbUpdateResult = markFallbackResult({ id: 'epic-1' }, fbMeta('SMEWorkEntry', 'update'));
    const queueNotificationMock = jest.fn(async () => ({
      delivered: false,
      notice: 'queued',
    }));
    const invalidateMock = jest.fn();

    jest.doMock('@/lib/prisma', () => ({
      prisma: {
        sMEWorkEntry: {
          findUnique: jest.fn(async () => liveEntry),
        },
        user: {
          findUnique: jest.fn(async ({ where }: { where: { id: string } }) =>
            where.id === 'cam-1'
              ? { id: 'cam-1', name: 'Cam', email: 'cam@nimi.org', role: 'CAMERAMAN', status: 'ACTIVE', department: null }
              : { id: 'ed-1', name: 'Editor', email: 'ed@nimi.org', role: 'EDITOR', status: 'ACTIVE', department: null }
          ),
        },
        videoEditorRecord: {
          update: jest.fn(async () => fbUpdateResult),
        },
        auditLog: {
          create: jest.fn(async () => fbUpdateResult),
        },
        $transaction: jest.fn(async (cb: (tx: unknown) => Promise<unknown>) =>
          cb({
            sMEWorkEntry: { update: jest.fn(async () => fbUpdateResult) },
            shootingSchedule: {
              update: jest.fn(async () => fbUpdateResult),
              create: jest.fn(async () => fbUpdateResult),
              updateMany: jest.fn(async () => ({ count: 1 })),
            },
            videoEditorRecord: {
              update: jest.fn(async () => fbUpdateResult),
              create: jest.fn(async () => fbUpdateResult),
              updateMany: jest.fn(async () => ({ count: 1 })),
            },
            videoLibrary: {
              update: jest.fn(async () => fbUpdateResult),
              create: jest.fn(async () => fbUpdateResult),
            },
            finalVideoRecord: {
              upsert: jest.fn(async () => fbUpdateResult),
            },
            user: {
              update: jest.fn(async () => fbUpdateResult),
            },
            auditLog: {
              create: jest.fn(async () => fbUpdateResult),
            },
          })
        ),
      },
    }));
    jest.doMock('@/lib/auth', () => ({
      checkAuth: jest.fn(async () => ({ success: true, role: 'ADMIN' })),
      getEmail: jest.fn(async () => 'admin@nimi.org'),
      getRole: jest.fn(async () => 'ADMIN'),
    }));
    jest.doMock('@/lib/dataCache', () => ({
      invalidateVideoAndProductionCaches: invalidateMock,
    }));
    jest.doMock('@/lib/notifications', () => ({
      queueNotification: queueNotificationMock,
      getRecentNotificationLogsWithStatus: jest.fn(async () => ({ logs: [], degraded: false })),
      retryNotification: jest.fn(async () => ({ success: false })),
    }));
    jest.doMock('next/cache', () => ({ revalidatePath: jest.fn() }));

    const workflow = await import('@/app/production-workflow/actions');

    const r1 = await workflow.assignCameramanToEpic({ epicId: 'epic-1', cameramanUserId: 'cam-1' });
    const r2 = await workflow.assignEditorToEpic({ epicId: 'epic-1', editorUserId: 'ed-1' });
    const r3 = await workflow.publishEpicToLibrary({ epicId: 'epic-1' });
    const r4 = await workflow.reviewEditorSubmission({
      workEntryId: 'epic-1',
      videoId: 'ver-1',
      action: 'APPROVE',
    });
    const r5 = await workflow.assignCameramanToVideo({
      workEntryId: 'epic-1',
      videoId: 'vl-1',
      cameramanUserId: 'cam-1',
    });
    const r6 = await workflow.assignEditorToVideo({
      workEntryId: 'epic-1',
      videoId: 'vl-1',
      editorUserId: 'ed-1',
    });

    for (const res of [r1, r2, r3, r4, r5, r6]) {
      expect(res.success).toBe(false);
      expect(res.error).toMatch(/Database unavailable/i);
    }
    expect(queueNotificationMock).not.toHaveBeenCalled();
    expect(invalidateMock).not.toHaveBeenCalled();
  });

  it('sync API routes require ADMIN auth, block unconfigured DDL, parameterize queries, and reject fallback mutations', async () => {
    const { markFallbackResult } = await import('@/lib/dbResilience');
    const fbSmes = markFallbackResult([], {
      isFallback: true as const,
      source: 'livestore_fallback' as const,
      model: 'SME',
      operation: 'findMany',
      reason: 'P1017',
      timestamp: '2026-12-03T00:00:00.000Z',
    });

    const queryRawMock = jest.fn(async () => [{ column_name: 'id', data_type: 'text', is_nullable: 'NO' }]);
    const queryRawUnsafeMock = jest.fn(async () => []);
    const executeRawUnsafeMock = jest.fn(async () => 0);

    const checkAuthMock = jest.fn(async () => ({ success: false, error: 'Forbidden' }));

    jest.doMock('@/lib/auth', () => ({
      checkAuth: checkAuthMock,
      getEmail: jest.fn(async () => 'viewer@nimi.org'),
    }));
    jest.doMock('@/lib/prisma', () => ({
      prisma: {
        sME: { findMany: jest.fn(async () => fbSmes), count: jest.fn(async () => 0) },
        auditLog: { findMany: jest.fn(async () => []), create: jest.fn(async () => null) },
        budgetComponent: {
          update: jest.fn(async () =>
            markFallbackResult(
              { componentNo: 1, approvedBudget: 10000000 },
              {
                isFallback: true as const,
                source: 'livestore_fallback' as const,
                model: 'BudgetComponent',
                operation: 'update',
                reason: 'P1017',
                timestamp: '2026-12-03T00:00:00.000Z',
              }
            )
          ),
          findMany: jest.fn(async () => []),
        },
        $queryRaw: queryRawMock,
        $queryRawUnsafe: queryRawUnsafeMock,
        $executeRawUnsafe: executeRawUnsafeMock,
      },
    }));
    jest.doMock('@/lib/syncAnnexures', () => ({ syncAnnexuresIfNeeded: jest.fn(async () => ({ success: true })) }));
    jest.doMock('@/lib/syncTracker', () => ({ syncTrackerIfNeeded: jest.fn(async () => ({ success: true })) }));
    jest.doMock('@/lib/syncVercelData', () => ({
      getDatabaseStats: jest.fn(async () => ({})),
      backupDatabaseSnapshot: jest.fn(async () => ({})),
      executeVercelDataSync: jest.fn(async () => ({ success: true })),
    }));
    jest.doMock('@/lib/budgetMasterService', () => ({
      getCachedBudgetComponentsWithAnnexures: jest.fn(async () => []),
    }));
    jest.doMock('@/lib/dataCache', () => ({ invalidateFinancialCaches: jest.fn() }));
    jest.doMock('@/lib/audit', () => ({ logAudit: jest.fn(async () => null) }));

    const syncAnnexures = await import('@/app/api/sync-annexures/route');
    const syncTracker = await import('@/app/api/sync-tracker/route');
    const syncVercel = await import('@/app/api/sync-vercel-data/route');
    const genActions = await import('@/app/generator/actions');

    const { NextRequest } = await import('next/server');

    // 1. Unauthenticated / non-Admin requests return 403
    expect((await syncAnnexures.GET(new Request('http://localhost/api/sync-annexures?cleanup_orphans=true'))).status).toBe(403);
    expect((await syncAnnexures.POST(new Request('http://localhost/api/sync-annexures', { method: 'POST' }))).status).toBe(403);
    expect((await syncTracker.GET(new Request('http://localhost/api/sync-tracker?rollback_part1=true'))).status).toBe(403);
    expect((await syncTracker.POST(new Request('http://localhost/api/sync-tracker', { method: 'POST' }))).status).toBe(403);
    expect((await syncVercel.GET(new NextRequest('http://localhost/api/sync-vercel-data?delete_muthu=true'))).status).toBe(403);
    expect((await syncVercel.POST(new NextRequest('http://localhost/api/sync-vercel-data', { method: 'POST' }))).status).toBe(403);
    expect((await genActions.logDocumentGeneration('APPROVAL_LETTER', 's1', 'e1')).success).toBe(false);

    // 2. ADMIN checks: DDL blocked unless RUN_SYNC_DB=true, columns parameterized, fallback writes rejected with 503
    checkAuthMock.mockResolvedValue({ success: true, error: '' });
    process.env.RUN_SYNC_DB = 'false';

    expect((await syncTracker.GET(new Request('http://localhost/api/sync-tracker?rollback_part1=true'))).status).toBe(403);
    expect((await syncTracker.GET(new Request('http://localhost/api/sync-tracker?part1_schema_migration=true'))).status).toBe(403);
    expect(executeRawUnsafeMock).not.toHaveBeenCalled();

    const colsRes = await syncVercel.GET(new NextRequest('http://localhost/api/sync-vercel-data?columns=User'));
    expect(colsRes.status).toBe(200);
    expect(queryRawMock).toHaveBeenCalledTimes(1);
    expect(queryRawUnsafeMock).not.toHaveBeenCalled();

    expect((await syncVercel.GET(new NextRequest('http://localhost/api/sync-vercel-data?delete_muthu=true'))).status).toBe(503);
    expect((await syncAnnexures.GET(new Request('http://localhost/api/sync-annexures?cleanup_orphans=true'))).status).toBe(503);
    expect((await syncAnnexures.GET(new Request('http://localhost/api/sync-annexures?update_budgets=true'))).status).toBe(503);

    // Audit failure returns { success: false } rather than silent success
    expect((await genActions.logDocumentGeneration('APPROVAL_LETTER', 's1', 'e1')).success).toBe(false);
  });
});
