import { prisma } from '@/lib/prisma';
import { fetchModelRecordsSafely, SafeModelRecordsResult } from '@/lib/dbResilience';

export interface SettingsSectionProvenance {
  source: 'database' | 'livestore_fallback' | 'unavailable';
  isFallback: boolean;
  reason?: string;
  notice?: string;
}

export interface SettingsPageData {
  budgetHeads: any[];
  hrs: any[];
  users: any[];
  availableEpics: any[];
  sectionSources: {
    budgetHeads: SettingsSectionProvenance;
    hrs: SettingsSectionProvenance;
    users: SettingsSectionProvenance;
    epics: SettingsSectionProvenance;
  };
  unavailableNotices: string[];
}

function toProvenance(
  settled: PromiseSettledResult<SafeModelRecordsResult<any>>,
  modelLabel: string
): { records: any[]; provenance: SettingsSectionProvenance } {
  if (settled.status === 'fulfilled') {
    const res = settled.value;
    return {
      records: res.records,
      provenance: {
        source: res.dataSource,
        isFallback: res.isFallback,
        reason: res.reason,
        notice: res.notice,
      },
    };
  }
  const reason = String(settled.reason?.code || settled.reason?.message || 'DB_ERROR');
  return {
    records: [],
    provenance: {
      source: 'unavailable',
      isFallback: true,
      reason,
      notice: `${modelLabel} query failed (${reason}).`,
    },
  };
}

/**
 * Loads all Settings page datasets with independent settlement and full
 * LiveStore / missing-table provenance detection across every queried model.
 */
export async function loadSettingsPageData(): Promise<SettingsPageData> {
  const [headsRes, hrsRes, usersRes, epicsRes] = await Promise.allSettled([
    fetchModelRecordsSafely('BudgetHead', () =>
      prisma.budgetHead.findMany({
        orderBy: { name: 'asc' },
      })
    ),
    fetchModelRecordsSafely('HumanResource', () =>
      prisma.humanResource.findMany({
        orderBy: { createdAt: 'desc' },
      })
    ),
    fetchModelRecordsSafely('User', () =>
      prisma.user.findMany({
        select: {
          id: true,
          email: true,
          name: true,
          role: true,
          status: true,
          designation: true,
          department: true,
          lastLogin: true,
          createdBy: true,
          createdAt: true,
        } as any,
        orderBy: { createdAt: 'desc' },
      }) as Promise<any[]>
    ),
    fetchModelRecordsSafely('SMEWorkEntry', () =>
      prisma.sMEWorkEntry.findMany({
        select: { id: true, epicSequence: true, trade: true, topic: true },
        orderBy: { epicSequence: 'asc' },
      })
    ),
  ]);

  const budgetHeads = toProvenance(headsRes, 'Budget Heads');
  const hrs = toProvenance(hrsRes, 'HumanResource');
  const users = toProvenance(usersRes, 'Users');
  const epics = toProvenance(epicsRes, 'EPIC Work Entries');

  const unavailableNotices: string[] = [];
  if (budgetHeads.provenance.isFallback) {
    unavailableNotices.push(budgetHeads.provenance.notice || 'BudgetHead fallback active');
  }
  if (hrs.provenance.isFallback) {
    unavailableNotices.push(hrs.provenance.notice || 'HumanResource fallback active');
  }
  if (users.provenance.isFallback) {
    unavailableNotices.push(users.provenance.notice || 'User fallback active');
  }
  if (epics.provenance.isFallback) {
    unavailableNotices.push(epics.provenance.notice || 'SMEWorkEntry fallback active');
  }

  return {
    budgetHeads: budgetHeads.records,
    hrs: hrs.records,
    users: users.records,
    availableEpics: epics.records,
    sectionSources: {
      budgetHeads: budgetHeads.provenance,
      hrs: hrs.provenance,
      users: users.provenance,
      epics: epics.provenance,
    },
    unavailableNotices,
  };
}
