import { prisma, getFallbackMetadata } from './prisma';
import { markFallbackResult } from './dbResilience';
import { cachedQuery, CACHE_TAGS } from './dataCache';
import {
  getAuthoritativeSanctionedBudgets,
  getCachedBudgetComponentsWithAnnexures,
} from './budgetMasterService';
import { REAL_PM_EVIDYA_BUDGET_COMPONENTS } from './fallbackData';
import { getAuthoritativeVideoLibrary } from './videoCatalogService';
import { findSmeContact } from './smeContacts';

class BudgetFallbackSentinelError extends Error {
  reason: string;
  constructor(reason: string) {
    super(`BUDGET_FALLBACK:${reason}`);
    this.name = 'BudgetFallbackSentinelError';
    this.reason = reason;
  }
}

export function computeBudgetComponentMetricsList(components: any[], applyC4Fallback: boolean = false) {
  return components.map((comp: any) => {
    let expenditure = 0;
    if (comp.componentNo === 1) comp.annexureI?.forEach((a: any) => (expenditure += Number(a.totalExpenditure) || 0));
    if (comp.componentNo === 2) comp.annexureII?.forEach((a: any) => (expenditure += Number(a.totalExpenditure) || 0));
    if (comp.componentNo === 3) comp.annexureIII?.forEach((a: any) => (expenditure += Number(a.totalExpenditure) || 0));
    if (comp.componentNo === 4) comp.annexureIV?.forEach((a: any) => (expenditure += Number(a.totalExpenditure) || 0));
    if (comp.componentNo === 5) comp.annexureV?.forEach((a: any) => (expenditure += Number(a.totalExpenditure) || 0));
    if (comp.componentNo === 6) comp.annexureVI?.forEach((a: any) => (expenditure += Number(a.totalExpenditure) || 0));

    let annexureIVData = comp.annexureIV;
    if (applyC4Fallback && comp.componentNo === 4 && (!comp.annexureIV || comp.annexureIV.length === 0)) {
      const c4Fallback = REAL_PM_EVIDYA_BUDGET_COMPONENTS.find((c) => c.componentNo === 4);
      if (c4Fallback && c4Fallback.annexureIV && c4Fallback.annexureIV.length > 0) {
        annexureIVData = c4Fallback.annexureIV;
        expenditure = 0;
        annexureIVData.forEach((a: any) => (expenditure += Number(a.totalExpenditure) || 0));
      }
    }

    const annexureVData = comp.annexureV || [];
    const unutilized = comp.approvedBudget - expenditure;
    const utilization = comp.approvedBudget > 0 ? (expenditure / comp.approvedBudget) * 100 : 0;

    return {
      ...comp,
      ...(comp.componentNo === 4 ? { annexureIV: annexureIVData } : {}),
      ...(comp.componentNo === 5 ? { annexureV: annexureVData } : {}),
      expenditureIncurred: expenditure,
      unutilizedBalance: unutilized,
      utilizationPercent: utilization.toFixed(2),
    };
  });
}

const fetchVerifiedLiveBudgetComponentsCached = cachedQuery(
  async (isSummary: boolean) => {
    const components = await prisma.budgetComponent.findMany({
      where: { componentNo: { lte: 6 } }, // Head 7 Studio Upgradation is offline-only
      include: isSummary
        ? {
            annexureI: { select: { id: true, totalExpenditure: true } },
            annexureII: { select: { id: true, totalExpenditure: true } },
            annexureIII: { select: { id: true, totalExpenditure: true } },
            annexureIV: { select: { id: true, totalExpenditure: true } },
            annexureV: { select: { id: true, totalExpenditure: true } },
            annexureVI: { select: { id: true, totalExpenditure: true } },
          }
        : {
            annexureI: { orderBy: { createdAt: 'asc' } },
            annexureII: { orderBy: { createdAt: 'asc' } },
            annexureIII: { orderBy: { createdAt: 'desc' } },
            annexureIV: { orderBy: { createdAt: 'desc' } },
            annexureV: { orderBy: { createdAt: 'desc' } },
            annexureVI: { orderBy: { createdAt: 'desc' } },
          },
      orderBy: { componentNo: 'asc' },
    });

    const fallbackMeta = getFallbackMetadata(components);
    if (fallbackMeta?.isFallback) {
      throw new BudgetFallbackSentinelError(fallbackMeta.reason || 'LIVESTORE_FALLBACK');
    }

    if (!components || components.length === 0) {
      throw new BudgetFallbackSentinelError('EMPTY_BUDGET_COMPONENTS');
    }

    return computeBudgetComponentMetricsList(components, true);
  },
  ['portal-budget-components-result-v1'],
  {
    revalidate: 300,
    tags: [
      CACHE_TAGS.BUDGET_MASTER,
      CACHE_TAGS.REPORTS,
      CACHE_TAGS.ANNEXURES,
      CACHE_TAGS.ANNEXURE_1,
      CACHE_TAGS.ANNEXURE_2,
      CACHE_TAGS.ANNEXURE_3,
      CACHE_TAGS.ANNEXURE_4,
      CACHE_TAGS.ANNEXURE_5,
      CACHE_TAGS.ANNEXURE_6,
    ],
  }
);

/**
 * Shared Cross-Lambda Budget Components Loader (`summaryOnly` or full annexures).
 * Reused by Dashboard, Budget Master, Reports, and `/api/warmup`.
 * Never stores unverified fallback financial figures in Next.js Data Cache (`unstable_cache`).
 */
export async function getCachedBudgetComponentsResult(isSummary: boolean) {
  try {
    return await fetchVerifiedLiveBudgetComponentsCached(isSummary);
  } catch (err: any) {
    const reason =
      err instanceof BudgetFallbackSentinelError
        ? err.reason
        : String(err?.code || err?.message || 'DB_ERROR');
    const fallbackComputed = computeBudgetComponentMetricsList(REAL_PM_EVIDYA_BUDGET_COMPONENTS, false);
    return markFallbackResult(fallbackComputed, {
      isFallback: true,
      source: 'livestore_fallback',
      model: 'BudgetComponent',
      operation: 'findMany',
      reason,
      timestamp: new Date().toISOString(),
    });
  }
}

/**
 * Shared Cross-Lambda Component Query (Heads 1 to 6).
 * Never caches failed DB reads or LiveStore fallback data in Next.js Data Cache.
 */
const fetchVerifiedComponentByNoCached = cachedQuery(
  async (componentNo: number) => {
    const includeMap: Record<number, any> = {
      1: { annexureI: { orderBy: { createdAt: 'asc' } } },
      2: { annexureII: { orderBy: { createdAt: 'asc' } } },
      3: { annexureIII: { orderBy: { createdAt: 'desc' } } },
      4: { annexureIV: { orderBy: { createdAt: 'desc' } } },
      5: { annexureV: { orderBy: { createdAt: 'desc' } } },
      6: { annexureVI: { orderBy: { createdAt: 'desc' } } },
    };
    const comp = await prisma.budgetComponent.findUnique({
      where: { componentNo },
      include: includeMap[componentNo],
    });
    const fb = getFallbackMetadata(comp);
    if (fb?.isFallback) {
      throw new BudgetFallbackSentinelError(fb.reason || 'LIVESTORE_FALLBACK');
    }
    if (!comp) {
      throw new BudgetFallbackSentinelError(`COMPONENT_${componentNo}_NOT_FOUND`);
    }
    return comp;
  },
  ['portal-budget-component-by-no-v1'],
  {
    revalidate: 300,
    tags: [
      CACHE_TAGS.BUDGET_MASTER,
      CACHE_TAGS.ANNEXURES,
      CACHE_TAGS.ANNEXURE_1,
      CACHE_TAGS.ANNEXURE_2,
      CACHE_TAGS.ANNEXURE_3,
      CACHE_TAGS.ANNEXURE_4,
      CACHE_TAGS.ANNEXURE_5,
      CACHE_TAGS.ANNEXURE_6,
    ],
  }
);

export async function getCachedComponentByNo(componentNo: number) {
  try {
    return await fetchVerifiedComponentByNoCached(componentNo);
  } catch (err: any) {
    const reason =
      err instanceof BudgetFallbackSentinelError
        ? err.reason
        : String(err?.code || err?.message || 'DB_ERROR');
    const fallbackComp = REAL_PM_EVIDYA_BUDGET_COMPONENTS.find((c) => c.componentNo === componentNo);
    if (!fallbackComp) return null;
    return markFallbackResult(JSON.parse(JSON.stringify(fallbackComp)), {
      isFallback: true,
      source: 'livestore_fallback',
      model: 'BudgetComponent',
      operation: 'findUnique',
      reason,
      timestamp: new Date().toISOString(),
    });
  }
}

const fetchVerifiedDocumentsAndSmesCached = cachedQuery(
  async () => {
    const [documents, smes] = await Promise.all([
      prisma.document.findMany({
        include: {
          workEntry: {
            include: {
              sme: true,
            },
          },
        },
        orderBy: { createdAt: 'desc' },
      }),
      prisma.sME.findMany({
        include: {
          workEntries: {
            include: {
              documents: true,
            },
          },
        },
        orderBy: { createdAt: 'desc' },
      }),
    ]);
    const docFb = getFallbackMetadata(documents);
    const smeFb = getFallbackMetadata(smes);
    if (docFb?.isFallback || smeFb?.isFallback) {
      throw new BudgetFallbackSentinelError(docFb?.reason || smeFb?.reason || 'LIVESTORE_FALLBACK');
    }
    return { documents, smes };
  },
  ['portal-documents-and-smes-v1'],
  { revalidate: 300, tags: [CACHE_TAGS.DOCUMENTS, CACHE_TAGS.SMES] }
);

export async function getCachedDocumentsAndSmes() {
  try {
    return await fetchVerifiedDocumentsAndSmesCached();
  } catch (err: any) {
    const reason =
      err instanceof BudgetFallbackSentinelError
        ? err.reason
        : String(err?.code || err?.message || 'DB_ERROR');
    return markFallbackResult(
      { documents: [], smes: [] },
      {
        isFallback: true,
        source: 'livestore_fallback',
        model: 'Document',
        operation: 'findMany',
        reason,
        timestamp: new Date().toISOString(),
      }
    );
  }
}

const fetchVerifiedAccountsWorkEntriesCached = cachedQuery(
  async () => {
    const entries = await prisma.sMEWorkEntry.findMany({
      include: {
        sme: true,
        payments: true,
        documents: {
          orderBy: { createdAt: 'desc' },
        },
      },
      orderBy: { createdAt: 'desc' },
    });
    const fb = getFallbackMetadata(entries);
    if (fb?.isFallback) {
      throw new BudgetFallbackSentinelError(fb.reason || 'LIVESTORE_FALLBACK');
    }
    return entries;
  },
  ['portal-accounts-work-entries-v1'],
  { revalidate: 300, tags: [CACHE_TAGS.SMES, CACHE_TAGS.DOCUMENTS] }
);

export async function getCachedAccountsWorkEntries() {
  try {
    return await fetchVerifiedAccountsWorkEntriesCached();
  } catch (err: any) {
    const reason =
      err instanceof BudgetFallbackSentinelError
        ? err.reason
        : String(err?.code || err?.message || 'DB_ERROR');
    const { REAL_PM_EVIDYA_SME_WORK_ENTRIES } = await import('./fallbackData');
    return markFallbackResult(JSON.parse(JSON.stringify(REAL_PM_EVIDYA_SME_WORK_ENTRIES)), {
      isFallback: true,
      source: 'livestore_fallback',
      model: 'SMEWorkEntry',
      operation: 'findMany',
      reason,
      timestamp: new Date().toISOString(),
    });
  }
}

function enrichSmeWorkEntryContacts(workEntries: any[]) {
  for (const entry of workEntries) {
    if (entry.sme) {
      const contact = findSmeContact(entry.sme.name, entry.epicSequence);
      if (contact) {
        if ((entry.sme.contactNumber === null || entry.sme.contactNumber === undefined || entry.sme.contactNumber === '') && contact.phone) {
          entry.sme.contactNumber = contact.phone;
        }
        if ((entry.sme.email === null || entry.sme.email === undefined || entry.sme.email === '') && contact.email) {
          entry.sme.email = contact.email;
        }
      }
    }
  }
  workEntries.sort((a, b) => (b.epicSequence || 0) - (a.epicSequence || 0));
  return workEntries;
}

const fetchVerifiedSmeWorkEntriesListCached = cachedQuery(
  async (): Promise<any[]> => {
    const workEntries = await prisma.sMEWorkEntry.findMany({
      include: {
        sme: true,
        payments: true,
        documents: {
          orderBy: { updatedAt: 'desc' },
        },
      },
      orderBy: { epicSequence: 'desc' },
    });
    const fb = getFallbackMetadata(workEntries);
    if (fb?.isFallback) {
      throw new BudgetFallbackSentinelError(fb.reason || 'LIVESTORE_FALLBACK');
    }
    if (!workEntries || workEntries.length === 0) {
      throw new BudgetFallbackSentinelError('EMPTY_SME_WORK_ENTRIES');
    }

    const { REAL_PM_EVIDYA_SME_WORK_ENTRIES } = await import('./fallbackData');
    const existingIds = new Set(workEntries.map((e: any) => e.id));
    const existingSeqs = new Set(workEntries.map((e: any) => e.epicSequence));
    const existingNames = new Set(workEntries.map((e: any) => e.sme?.name?.trim().toLowerCase()).filter(Boolean));

    for (const item of REAL_PM_EVIDYA_SME_WORK_ENTRIES as any[]) {
      const fbName = item.sme?.name?.trim().toLowerCase();
      if (!existingIds.has(item.id) && !existingSeqs.has(item.epicSequence) && (!fbName || !existingNames.has(fbName))) {
        workEntries.push(item);
      }
    }

    try {
      const dbSmes = await prisma.sME.findMany();
      const linkedSmeIds = new Set(workEntries.map((e: any) => e.smeId).filter(Boolean));
      for (const s of dbSmes) {
        if (!linkedSmeIds.has(s.id)) {
          const matchedFb = (REAL_PM_EVIDYA_SME_WORK_ENTRIES as any[]).find(
            (item) => item.smeId === s.id || item.sme?.name?.trim().toLowerCase() === s.name.trim().toLowerCase()
          );
          if (matchedFb && !workEntries.some((e: any) => e.id === matchedFb.id)) {
            workEntries.push({ ...matchedFb, sme: s, smeId: s.id });
            linkedSmeIds.add(s.id);
          }
        }
      }
    } catch (_) {}

    return enrichSmeWorkEntryContacts(workEntries);
  },
  ['portal-sme-list-entries-v1'],
  { revalidate: 300, tags: [CACHE_TAGS.SMES, CACHE_TAGS.DOCUMENTS] }
);

export async function getCachedSmeWorkEntriesList(): Promise<any[]> {
  try {
    return await fetchVerifiedSmeWorkEntriesListCached();
  } catch (err: any) {
    const reason =
      err instanceof BudgetFallbackSentinelError
        ? err.reason
        : String(err?.code || err?.message || 'DB_ERROR');
    const { REAL_PM_EVIDYA_SME_WORK_ENTRIES } = await import('./fallbackData');
    const fallbackEntries = enrichSmeWorkEntryContacts(JSON.parse(JSON.stringify(REAL_PM_EVIDYA_SME_WORK_ENTRIES)));
    return markFallbackResult(fallbackEntries, {
      isFallback: true,
      source: 'livestore_fallback',
      model: 'SMEWorkEntry',
      operation: 'findMany',
      reason,
      timestamp: new Date().toISOString(),
    });
  }
}

/**
 * Lightweight Neon compute wake-up + core financial/dashboard Data Cache prime.
 * Wakes Neon first with a single lightweight ping before warming dashboard/budget caches
 * to avoid cold connection-pool contention.
 */
export async function warmDatabaseAndCoreCaches() {
  try {
    await prisma.$queryRaw`SELECT 1`;
  } catch {}
  await getAuthoritativeSanctionedBudgets();
  await getCachedBudgetComponentsResult(true);
}

/**
 * Full shared Data Cache pre-warming across all 6 Annexures, Budget Master,
 * Reports, SMEs, Documents, Accounts, and Videos in smooth, staged micro-batches.
 */
export async function warmAllPortalCaches() {
  await warmDatabaseAndCoreCaches();
  // Batch 1: Annexures 1-3
  await Promise.allSettled([
    getCachedComponentByNo(1),
    getCachedComponentByNo(2),
    getCachedComponentByNo(3),
  ]);
  // Batch 2: Annexures 4-6
  await Promise.allSettled([
    getCachedComponentByNo(4),
    getCachedComponentByNo(5),
    getCachedComponentByNo(6),
  ]);
  // Batch 3: Core libraries & work entries
  await Promise.allSettled([
    getAuthoritativeVideoLibrary(),
    getCachedSmeWorkEntriesList(),
  ]);
  // Batch 4: Documents and accounts
  await Promise.allSettled([
    getCachedDocumentsAndSmes(),
    getCachedAccountsWorkEntries(),
  ]);
}

