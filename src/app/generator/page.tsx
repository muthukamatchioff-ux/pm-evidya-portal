import React from 'react';
import { prisma } from '@/lib/prisma';
import GeneratorClient from './GeneratorClient';
import { getTemplates } from '@/lib/templates';
import { getRole, requireAuth } from '@/lib/auth';
import { getFallbackMetadata } from '@/lib/dbResilience';

export default async function GeneratorPage(props: { searchParams: Promise<{ smeId?: string, entryId?: string, type?: string }> }) {
  await requireAuth(['ADMIN', 'TEAM_MEMBER', 'VIEWER']);
  const searchParams = await props.searchParams;
  const role = await getRole();

  let smes: any[] = [];
  let isFallback = false;
  try {
    smes = await prisma.sME.findMany({
      include: {
        workEntries: {
          include: {
            payments: true
          }
        }
      }
    });
    isFallback = Boolean(getFallbackMetadata(smes)?.isFallback);
  } catch (error) {
    isFallback = true;
    console.error('Failed to load SMEs for GeneratorPage:', error);
  }

  const templates = await getTemplates();

  return (
    <>
      {isFallback && (
        <div
          role="status"
          style={{
            margin: '8px 16px',
            padding: '10px 14px',
            borderRadius: '8px',
            border: '1px solid #f59e0b',
            background: '#fffbeb',
            color: '#92400e',
            fontSize: '13px',
            fontWeight: 600,
          }}
        >
          ⚠️ Fallback Data Active: Database is unavailable; displayed SME records are from fallback storage.
        </div>
      )}
      <GeneratorClient role={role} smes={smes} templates={templates} preselectedSmeId={searchParams.smeId} preselectedEntryId={searchParams.entryId} preselectedType={searchParams.type} />
    </>
  );
}
