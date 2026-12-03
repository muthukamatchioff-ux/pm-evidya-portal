/**
 * @jest-environment node
 */
import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';

type AsyncMock = (...args: any[]) => Promise<any>;

describe('PM e-Vidya — prisma.ts $extends Retry & LiveStore Interception', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    jest.resetModules();
    const g = global as any;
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
    jest.spyOn(global, 'setTimeout').mockImplementation(((cb: any) => {
      cb();
      return 0 as any;
    }) as any);
  });

  afterEach(() => {
    process.env = originalEnv;
    jest.restoreAllMocks();
  });

  function loadExtendedPrismaWithQuery(mockRawQuery: jest.Mock<AsyncMock>) {
    let capturedAllOperations: any;

    jest.doMock('@prisma/client', () => {
      return {
        PrismaClient: jest.fn().mockImplementation(() => ({
          $disconnect: jest.fn(async () => {}),
          $extends: jest.fn((ext: any) => {
            capturedAllOperations = ext.query.$allModels.$allOperations;
            return {
              $transaction: undefined,
            };
          }),
        })),
      };
    });

    const prismaMod = require('@/lib/prisma');
    return {
      runOperation: (model: string, operation: string, args: any = {}) =>
        capturedAllOperations({
          model,
          operation,
          args,
          query: mockRawQuery,
        }),
      getFallbackMetadata: prismaMod.getFallbackMetadata,
    };
  }

  it('retries P1017 and kind: Closed on idempotent operations and returns real DB rows on recovery', async () => {
    const dbRows = [{ id: 'pr-1', status: 'FINALIZED' }];
    const mockRawQuery = jest
      .fn<AsyncMock>()
      .mockRejectedValueOnce({ code: 'P1017', name: 'PrismaClientKnownRequestError', message: 'Server has closed the connection.' })
      .mockRejectedValueOnce({ name: 'PrismaClientUnknownRequestError', message: 'Error { kind: Closed, cause: None }' })
      .mockResolvedValueOnce(dbRows);

    const { runOperation, getFallbackMetadata } = loadExtendedPrismaWithQuery(mockRawQuery);
    const result = await runOperation('ProductionRecord', 'findMany', {});

    expect(mockRawQuery).toHaveBeenCalledTimes(3);
    expect(result).toEqual(dbRows);
    expect(getFallbackMetadata(result)).toBeNull();
  });

  it('does NOT retry non-transient P2021 missing table and serves marked LiveStore fallback without fabricating rows', async () => {
    const mockRawQuery = jest.fn<AsyncMock>().mockRejectedValue({
      code: 'P2021',
      name: 'PrismaClientKnownRequestError',
      message: 'The table `public.ProductionRecord` does not exist in the current database.',
    });

    const { runOperation, getFallbackMetadata } = loadExtendedPrismaWithQuery(mockRawQuery);
    const result = await runOperation('ProductionRecord', 'findMany', {});

    expect(mockRawQuery).toHaveBeenCalledTimes(1);
    expect(result).toEqual([]);
    expect(getFallbackMetadata(result)).toMatchObject({
      isFallback: true,
      source: 'livestore_fallback',
      model: 'ProductionRecord',
      operation: 'findMany',
      reason: 'P2021',
    });
  });

  it('does NOT retry non-idempotent create mutations on connection drop and falls back safely after logging', async () => {
    const mockRawQuery = jest.fn<AsyncMock>().mockRejectedValue({
      code: 'P1017',
      name: 'PrismaClientKnownRequestError',
      message: 'Error { kind: Closed, cause: None }',
    });

    const { runOperation } = loadExtendedPrismaWithQuery(mockRawQuery);
    const fallbackCreateResult = await runOperation('ProductionRecord', 'create', { data: { projectId: 'proj-1', status: 'PENDING' } });

    expect(mockRawQuery).toHaveBeenCalledTimes(1);
    expect(fallbackCreateResult).toBeNull();
  });

  it('exhausting retries on P1017 / kind: Closed falls back cleanly to LiveStore without losing BudgetComponent records and marks provenance', async () => {
    const mockRawQuery = jest.fn<AsyncMock>().mockRejectedValue({
      code: 'P1017',
      name: 'PrismaClientKnownRequestError',
      message: 'Error { kind: Closed, cause: None }',
    });

    const { runOperation, getFallbackMetadata } = loadExtendedPrismaWithQuery(mockRawQuery);
    const components = await runOperation('BudgetComponent', 'findMany', {});

    expect(mockRawQuery).toHaveBeenCalledTimes(3); // initial + 2 retries
    expect(Array.isArray(components)).toBe(true);
    expect(components.length).toBeGreaterThanOrEqual(6);
    expect(getFallbackMetadata(components)).toMatchObject({
      isFallback: true,
      source: 'livestore_fallback',
      model: 'BudgetComponent',
    });

    // Missing LegacyRecord / Project / HumanResource also receive WeakMap fallback provenance
    for (const model of ['LegacyRecord', 'HumanResource', 'Project']) {
      mockRawQuery.mockRejectedValueOnce({
        code: 'P2021',
        name: 'PrismaClientKnownRequestError',
        message: `The table \`public.${model}\` does not exist`,
      });
      const res = await runOperation(model, 'findMany', {});
      expect(getFallbackMetadata(res)).toMatchObject({
        isFallback: true,
        source: 'livestore_fallback',
        model,
        reason: 'P2021',
      });
    }
  });
});
