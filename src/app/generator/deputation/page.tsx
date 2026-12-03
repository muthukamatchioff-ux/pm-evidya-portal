import React from 'react';
import { prisma } from '@/lib/prisma';
import DeputationClient from './DeputationClient';
import { getRole, requireAuth } from '@/lib/auth';
import { getFallbackMetadata } from '@/lib/dbResilience';

export const metadata = {
  title: 'Official Communications | PM e-Vidya Portal',
  description: 'Generate, manage, and track official SME deputation and approval letters',
};

export const dynamic = 'force-dynamic';
export const revalidate = 60;

export default async function DeputationLettersPage({
  searchParams
}: {
  searchParams?: Promise<{ [key: string]: string | string[] | undefined }>
}) {
  await requireAuth(['ADMIN', 'TEAM_MEMBER', 'VIEWER']);
  const role = await getRole();
  const resolvedParams = searchParams ? await searchParams : {};

  let workEntries: any[] = [];
  let dbUnavailable = false;
  try {
    const rawEntries = await prisma.sMEWorkEntry.findMany({
      include: {
        sme: true,
        payments: true,
        documents: {
          orderBy: { updatedAt: 'desc' }
        },
      },
      orderBy: { epicSequence: 'asc' }
    });
    dbUnavailable = Boolean(getFallbackMetadata(rawEntries)?.isFallback);
    workEntries = Array.isArray(rawEntries) ? [...rawEntries] : [];
  } catch (e) {
    dbUnavailable = true;
    console.error('Failed to load work entries for Communications:', e);
  }

  let dataSourceNotice: string | undefined;
  const isFallback = dbUnavailable || workEntries.length === 0;
  const { REAL_PM_EVIDYA_SME_WORK_ENTRIES } = await import('@/lib/fallbackData');
  if (!workEntries || workEntries.length === 0) {
    workEntries = [...REAL_PM_EVIDYA_SME_WORK_ENTRIES];
    dataSourceNotice =
      'Showing read-only fallback SME workflow records because the live database returned no entries or was unreachable. Saves are disabled until PostgreSQL reconnects.';
  } else {
    const existingIds = new Set(workEntries.map(e => e.id));
    const existingSeqs = new Set(workEntries.map(e => e.epicSequence));
    let paddedCount = 0;
    for (const fb of (REAL_PM_EVIDYA_SME_WORK_ENTRIES as any[])) {
      if (!existingIds.has(fb.id) && !existingSeqs.has(fb.epicSequence)) {
        workEntries.push(fb);
        paddedCount += 1;
      }
    }
    workEntries.sort((a, b) => (a.epicSequence || 0) - (b.epicSequence || 0));
    if (dbUnavailable) {
      dataSourceNotice =
        'Showing cached fallback SME workflow records because the live database is currently unavailable. Saves will not persist until PostgreSQL reconnects.';
    } else if (paddedCount > 0) {
      dataSourceNotice = `${paddedCount} reference EPIC record(s) from the bundled snapshot were included alongside live database records.`;
    }
  }

  return (
    <div style={{ padding: '4px' }}>
      <DeputationClient
        initialWorkEntries={workEntries}
        userRole={role || undefined}
        preselectedEpicId={typeof resolvedParams.epic === 'string' ? resolvedParams.epic : undefined}
        isFallback={isFallback}
        dataSourceNotice={dataSourceNotice}
      />
    </div>
  );
}
