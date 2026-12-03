/**
 * Database resilience utilities for transient PostgreSQL/Neon connection drops,
 * missing-table classification, and LiveStore fallback provenance tracking.
 */

export interface FallbackMetadata {
  isFallback: true;
  source: 'livestore_fallback';
  model: string;
  operation: string;
  reason: string;
  timestamp: string;
}

export interface SafeModelRecordsResult<T = any> {
  records: T[];
  dataSource: 'database' | 'livestore_fallback' | 'unavailable';
  isFallback: boolean;
  reason?: string;
  notice?: string;
}

export interface SafeModelRecordResult<T = any> {
  record: T | null;
  dataSource: 'database' | 'livestore_fallback' | 'unavailable';
  isFallback: boolean;
  reason?: string;
  notice?: string;
}

export type SafeProductionRecordsResult<T = any> = SafeModelRecordsResult<T>;

const fallbackMetadataMap = new WeakMap<object, FallbackMetadata>();

/**
 * Attaches non-enumerable LiveStore fallback provenance metadata to an object or array
 * without mutating enumerable properties or JSON serialization output.
 */
export function markFallbackResult<T>(value: T, meta: FallbackMetadata): T {
  if (value && typeof value === 'object') {
    fallbackMetadataMap.set(value as object, meta);
  }
  return value;
}

/**
 * Reads LiveStore fallback provenance metadata for a returned query result.
 * Returns null when the result came from a real database query.
 */
export function getFallbackMetadata(value: unknown): FallbackMetadata | null {
  if (!value || typeof value !== 'object') {
    return null;
  }
  return fallbackMetadataMap.get(value as object) || null;
}

/**
 * Extracts normalized error codes and combined diagnostic text across Error,
 * PrismaClientKnownRequestError, PrismaClientUnknownRequestError, and Driver/PG shapes.
 */
export function extractDbErrorDetails(error: any): {
  code: string;
  metaCode: string;
  combinedMessage: string;
  lowerMessage: string;
} {
  const code = String(error?.code || '').trim().toUpperCase();
  const metaCode = String(error?.meta?.code || error?.cause?.code || '').trim().toUpperCase();
  const parts = [
    typeof error === 'string' ? error : '',
    error?.message,
    error?.meta?.message,
    error?.cause?.message,
    error?.kind ? `kind: ${String(error.kind)}` : '',
  ].filter((part) => typeof part === 'string' && part.trim().length > 0);

  const combinedMessage = parts.join(' ');
  return {
    code,
    metaCode,
    combinedMessage,
    lowerMessage: combinedMessage.toLowerCase(),
  };
}

/**
 * Detects missing PostgreSQL relation/table errors (PostgreSQL 42P01, Prisma P2021,
 * or Prisma P2010 raw-query wrapper around 42P01).
 * When expectedTable is supplied and the error text explicitly names a relation/table,
 * it matches only that table name (case-insensitive).
 */
export function isMissingTableError(error: any, expectedTable?: string): boolean {
  if (!error) return false;
  const { code, metaCode, combinedMessage, lowerMessage } = extractDbErrorDetails(error);

  const has42P01 = code === '42P01' || metaCode === '42P01' || lowerMessage.includes('42p01');
  const hasDoesNotExist = lowerMessage.includes('does not exist');
  const isMissingRelation =
    has42P01 ||
    code === 'P2021' ||
    (code === 'P2010' && (has42P01 || hasDoesNotExist)) ||
    (hasDoesNotExist && (lowerMessage.includes('relation ') || lowerMessage.includes('table ')));

  if (!isMissingRelation) return false;

  if (expectedTable) {
    const relationMatch = combinedMessage.match(
      /(?:relation|table)\s+[`"']?(?:[a-z0-9_]+\.)?([a-z0-9_]+)[`"']?\s+does not exist/i
    );
    if (relationMatch && relationMatch[1]) {
      return relationMatch[1].toLowerCase() === expectedTable.toLowerCase();
    }
    if (code === 'P2021' && error?.meta?.table) {
      const normalized = String(error.meta.table).replace(/^[a-z0-9_]+\./i, '').replace(/["`']/g, '');
      return normalized.toLowerCase() === expectedTable.toLowerCase();
    }
  }

  return true;
}

/**
 * Identifies non-transient SQL, schema, or constraint errors that must never be retried.
 */
export function isNonTransientSqlOrSchemaError(error: any): boolean {
  if (!error) return false;
  if (isMissingTableError(error)) return true;

  const { code, metaCode, lowerMessage } = extractDbErrorDetails(error);
  const nonTransientCodes = new Set([
    'P2021', // Table does not exist
    'P2022', // Column does not exist
    'P2002', // Unique constraint failed
    'P2003', // Foreign key constraint failed
    'P2025', // Record not found
    '42P01', // undefined_table
    '42703', // undefined_column
    '42601', // syntax_error
    '23505', // unique_violation
    '23503', // foreign_key_violation
  ]);

  if (nonTransientCodes.has(code) || nonTransientCodes.has(metaCode)) {
    return true;
  }

  if (code === 'P2010') {
    const isTransientRawConn =
      lowerMessage.includes('kind: closed') ||
      lowerMessage.includes('connection closed') ||
      lowerMessage.includes('connection-closed') ||
      lowerMessage.includes('connection terminated') ||
      lowerMessage.includes('server has closed the connection') ||
      lowerMessage.includes('econnreset') ||
      lowerMessage.includes('socket');
    if (!isTransientRawConn) {
      return true;
    }
  }

  if (lowerMessage.includes('does not exist')) {
    return true;
  }

  return false;
}

/**
 * Classifies transient PostgreSQL/Neon/PgBouncer connection-drop errors that are safe
 * to retry for idempotent operations.
 * Recognizes Prisma P1001, P1012, P1017, P2024 as well as case-insensitive
 * connection-closed and "kind: Closed" messages, while rejecting schema/SQL errors.
 */
export function isConnectionDrop(error: any): boolean {
  if (!error) return false;
  if (isNonTransientSqlOrSchemaError(error)) return false;

  const { code, metaCode, lowerMessage } = extractDbErrorDetails(error);

  if (
    code === 'P1001' ||
    code === 'P1012' ||
    code === 'P1017' ||
    code === 'P2024' ||
    metaCode === 'P1001' ||
    metaCode === 'P1012' ||
    metaCode === 'P1017' ||
    metaCode === 'P2024'
  ) {
    return true;
  }

  return (
    lowerMessage.includes('database connection') ||
    lowerMessage.includes('connection closed') ||
    lowerMessage.includes('connection-closed') ||
    lowerMessage.includes('kind: closed') ||
    lowerMessage.includes('server has closed the connection') ||
    lowerMessage.includes('connection terminated') ||
    lowerMessage.includes('socket') ||
    lowerMessage.includes('econnreset')
  );
}

/**
 * Executes an async DB operation with bounded progressive retries only when a
 * transient connection failure is detected. Never retries non-transient SQL/schema errors.
 */
export async function retryTransientDbOperation<T>(
  operation: () => Promise<T>,
  options?: {
    delays?: number[];
    canRetry?: boolean;
    isRetryable?: (err: any) => boolean;
  }
): Promise<T> {
  const delays = options?.delays ?? [300, 1000];
  const canRetry = options?.canRetry ?? true;
  const isRetryable = options?.isRetryable ?? isConnectionDrop;

  try {
    return await operation();
  } catch (initialError: any) {
    if (!canRetry || !isRetryable(initialError)) {
      throw initialError;
    }

    let lastError = initialError;
    for (const delay of delays) {
      await new Promise((resolve) => setTimeout(resolve, delay));
      try {
        return await operation();
      } catch (retryError: any) {
        lastError = retryError;
        if (!isRetryable(retryError)) {
          throw retryError;
        }
      }
    }
    throw lastError;
  }
}

/**
 * Executes a Prisma model `findMany` query safely, handling missing tables (P2021/42P01)
 * or DB fallback without fabricating rows, and distinguishing LiveStore fallback from persisted DB data.
 */
export async function fetchModelRecordsSafely<T = any>(
  modelName: string,
  queryFn: () => Promise<T[]>
): Promise<SafeModelRecordsResult<T>> {
  try {
    const result = await queryFn();
    const records = Array.isArray(result) ? result : [];
    const fallbackMeta = getFallbackMetadata(result);

    if (fallbackMeta?.isFallback) {
      const isMissing =
        fallbackMeta.reason === 'P2021' ||
        fallbackMeta.reason === '42P01' ||
        fallbackMeta.reason.toLowerCase().includes('does not exist');
      return {
        records,
        dataSource: 'livestore_fallback',
        isFallback: true,
        reason: fallbackMeta.reason,
        notice: isMissing
          ? `LiveStore fallback active: public.${modelName} table does not exist in the connected database (P2021). Showing fallback store rather than live database records.`
          : `LiveStore fallback active for ${modelName} (${fallbackMeta.reason}). Showing fallback store rather than live database records.`,
      };
    }

    return {
      records,
      dataSource: 'database',
      isFallback: false,
    };
  } catch (error: any) {
    const isMissing = isMissingTableError(error, modelName);
    const reason = isMissing ? 'P2021' : String(error?.code || error?.message || error?.name || 'DB_ERROR');
    return {
      records: [],
      dataSource: 'unavailable',
      isFallback: true,
      reason,
      notice: isMissing
        ? `${modelName} database table is unavailable (P2021). No records were fabricated.`
        : `Unable to load ${modelName} entries from database (${reason}). No records were fabricated.`,
    };
  }
}

/**
 * Executes a Prisma single-record query safely, distinguishing a missing table or
 * fallback null from a genuine database 404/not-found.
 */
export async function fetchModelRecordSafely<T = any>(
  modelName: string,
  queryFn: () => Promise<T | null>
): Promise<SafeModelRecordResult<T>> {
  try {
    const result = await queryFn();
    const fallbackMeta = getFallbackMetadata(result);
    if (fallbackMeta?.isFallback) {
      return {
        record: result,
        dataSource: 'livestore_fallback',
        isFallback: true,
        reason: fallbackMeta.reason,
        notice: `LiveStore fallback active for ${modelName} (${fallbackMeta.reason}).`,
      };
    }
    return {
      record: result ?? null,
      dataSource: 'database',
      isFallback: false,
    };
  } catch (error: any) {
    const isMissing = isMissingTableError(error, modelName);
    const reason = isMissing ? 'P2021' : String(error?.code || error?.message || error?.name || 'DB_ERROR');
    return {
      record: null,
      dataSource: 'unavailable',
      isFallback: true,
      reason,
      notice: isMissing
        ? `${modelName} database table is unavailable (P2021).`
        : `Unable to load ${modelName} record from database (${reason}).`,
    };
  }
}

/**
 * Executes a ProductionRecord query safely, handling missing-table (P2021) or DB fallback
 * without fabricating rows, and distinguishing LiveStore fallback from persisted DB data.
 */
export async function fetchProductionRecordsSafely<T = any>(
  queryFn: () => Promise<T[]>
): Promise<SafeProductionRecordsResult<T>> {
  return fetchModelRecordsSafely<T>('ProductionRecord', queryFn);
}
