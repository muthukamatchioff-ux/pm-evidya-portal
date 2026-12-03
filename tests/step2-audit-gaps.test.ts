/**
 * @jest-environment node
 */
import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';

describe('PM e-Vidya — Step 2 Audit Gap Remediation Regression Suite', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    jest.resetModules();
    jest.dontMock('@/lib/prisma');
    jest.dontMock('@prisma/client');
    jest.dontMock('@/lib/auth');
    jest.dontMock('next/cache');
    jest.dontMock('@/lib/syncTracker');
    jest.dontMock('@/lib/audit');
    jest.dontMock('@/lib/videoCatalogService');
    jest.dontMock('@/lib/videoDurationDetector');
    const g = global as Record<string, unknown>;
    delete g.prisma;
    delete g.rawClient;
    delete g.hasRegisteredShutdown;

    process.env = {
      ...originalEnv,
      VERCEL: '1',
      DATABASE_URL: 'postgresql://user:pass@ep-test-pooler.us-east-2.aws.neon.tech/neondb?sslmode=require',
      NODE_ENV: 'production',
    };
    jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
    jest.spyOn(global, 'setTimeout').mockImplementation(((cb: () => void) => {
      cb();
      return 0 as unknown as ReturnType<typeof setTimeout>;
    }) as typeof setTimeout);
  });

  afterEach(() => {
    process.env = originalEnv;
    jest.restoreAllMocks();
  });

  it('POST /api/settings/hr returns 503 when HumanResource table is unavailable instead of fake 201', async () => {
    const mockCreate = jest.fn<() => Promise<unknown>>().mockResolvedValueOnce(null);

    jest.doMock('@/lib/auth', () => ({
      getRole: jest.fn(async () => 'ADMIN'),
    }));
    jest.doMock('@/lib/prisma', () => ({
      prisma: {
        humanResource: {
          create: mockCreate,
        },
      },
    }));

    const { POST } = await import('@/app/api/settings/hr/route');
    const makeReq = () =>
      new Request('http://localhost/api/settings/hr', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Test Coordinator',
          role: 'Coordinator',
          baseSalary: 50000,
          joiningDate: '2026-10-01',
        }),
      });

    const resNull = await POST(makeReq());
    expect(resNull.status).toBe(503);

    mockCreate.mockRejectedValueOnce({
      code: 'P2021',
      name: 'PrismaClientKnownRequestError',
      message: 'The table `public.HumanResource` does not exist in the current database.',
    });
    const resP2021 = await POST(makeReq());
    expect(resP2021.status).toBe(503);

    const createdHr = { id: 'hr-1', name: 'Test Coordinator', role: 'Coordinator' };
    mockCreate.mockResolvedValueOnce(createdHr);
    const resOk = await POST(makeReq());
    expect(resOk.status).toBe(201);
    expect(await resOk.json()).toEqual(createdHr);
  });

  it('prisma.$transaction rethrows constraint errors (P2002) and only falls back on DB outage errors', async () => {
    const mockTx = jest.fn<() => Promise<unknown>>();
    const mockCb = jest.fn(async () => 'fallback-ok');

    jest.doMock('@prisma/client', () => ({
      PrismaClient: jest.fn().mockImplementation(() => ({
        $disconnect: jest.fn(async () => {}),
        $extends: jest.fn(() => ({
          $transaction: mockTx,
        })),
      })),
    }));

    const { prisma } = await import('@/lib/prisma');

    mockTx.mockRejectedValueOnce({ code: 'P2002', message: 'Unique constraint failed' });
    await expect(prisma.$transaction(mockCb)).rejects.toMatchObject({ code: 'P2002' });
    expect(mockCb).not.toHaveBeenCalled();

    mockTx.mockRejectedValueOnce({ code: 'P1017', message: 'Server has closed the connection.' });
    await expect(prisma.$transaction(mockCb)).resolves.toBe('fallback-ok');
    expect(mockCb).toHaveBeenCalledTimes(1);
  });

  it('getTopicProductionRecords propagates LiveStore fallback provenance and skips RAM cache on fallback', async () => {
    const { markFallbackResult } = await import('@/lib/dbResilience');
    const fallbackEntries = markFallbackResult(
      [
        {
          id: 'entry-fb-1',
          epicSequence: 1,
          trade: 'Electrician',
          topic: 'Fallback Topic',
          sme: { id: 'sme-1', name: 'SME One' },
          videoLibraries: [],
          videoEditorRecords: [],
          shootingSchedules: [],
          createdAt: '2026-10-01T00:00:00.000Z',
          updatedAt: '2026-10-01T00:00:00.000Z',
        },
      ],
      {
        isFallback: true,
        source: 'livestore_fallback',
        model: 'SMEWorkEntry',
        operation: 'findMany',
        reason: 'P1017',
        timestamp: '2026-12-02T00:00:00.000Z',
      }
    );

    const liveEntries = [
      {
        id: 'entry-db-1',
        epicSequence: 1,
        trade: 'Electrician',
        topic: 'Live DB Topic',
        sme: { id: 'sme-1', name: 'SME One' },
        videoLibraries: [],
        videoEditorRecords: [],
        shootingSchedules: [],
        createdAt: '2026-10-01T00:00:00.000Z',
        updatedAt: '2026-10-01T00:00:00.000Z',
      },
    ];

    const liveVideos = [
      {
        id: 'VID-001',
        epicId: 'entry-db-1',
        title: 'Live Video 1',
        videoLink: 'https://example.com/v1',
        duration: '10:00',
        createdAt: '2026-10-01T00:00:00.000Z',
        updatedAt: '2026-10-01T00:00:00.000Z',
      },
    ];

    const findEntries = jest
      .fn<() => Promise<unknown[]>>()
      .mockResolvedValueOnce(fallbackEntries)
      .mockResolvedValueOnce(liveEntries);
    const findVideos = jest
      .fn<() => Promise<unknown[]>>()
      .mockResolvedValueOnce(liveVideos)
      .mockResolvedValueOnce(liveVideos);

    jest.doMock('@/lib/auth', () => ({
      checkAuth: jest.fn(async () => ({ success: true, role: 'ADMIN' })),
      getRole: jest.fn(async () => 'ADMIN'),
      getEmail: jest.fn(async () => 'admin@nimi.org'),
    }));
    jest.doMock('next/cache', () => ({
      revalidatePath: jest.fn(),
    }));
    jest.doMock('@/lib/syncTracker', () => ({
      syncTrackerIfNeeded: jest.fn(async () => ({ success: true })),
    }));
    jest.doMock('@/lib/audit', () => ({
      logAudit: jest.fn(async () => {}),
    }));
    jest.doMock('@/lib/videoCatalogService', () => ({
      invalidateVideoCatalogCache: jest.fn(),
    }));
    jest.doMock('@/lib/videoDurationDetector', () => ({
      probeVideoDuration: jest.fn(async () => null),
    }));
    jest.doMock('@/lib/prisma', () => ({
      prisma: {
        sMEWorkEntry: { findMany: findEntries },
        videoLibrary: { findMany: findVideos },
        user: { findMany: jest.fn(async () => []) },
        auditLog: { findMany: jest.fn(async () => []) },
      },
    }));

    const { getTopicProductionRecords, clearTopicProductionCache } = await import(
      '@/app/video-production/actions'
    );
    await clearTopicProductionCache();

    const first = (await getTopicProductionRecords()) as {
      success: boolean;
      dataSource?: string;
      isFallback?: boolean;
      reason?: string;
      data?: Array<{ id: string }>;
    };
    expect(first.success).toBe(true);
    expect(first.dataSource).toBe('livestore_fallback');
    expect(first.isFallback).toBe(true);
    expect(first.reason).toBe('P1017');

    // Because first call was fallback, it must NOT be cached — next call queries DB cleanly
    const second = (await getTopicProductionRecords()) as {
      success: boolean;
      dataSource?: string;
      isFallback?: boolean;
      data?: Array<{ id: string }>;
    };
    expect(second.success).toBe(true);
    expect(second.dataSource).toBe('database');
    expect(second.isFallback).toBe(false);
    expect(findEntries).toHaveBeenCalledTimes(2);
  });
});
