import React from 'react';
import { notFound } from 'next/navigation';
import { prisma } from '@/lib/prisma';
import { fetchModelRecordSafely } from '@/lib/dbResilience';
import ProjectDetailClient from './ProjectDetailClient';

export const dynamic = 'force-dynamic';

export default async function ProjectDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  
  if (id === 'new') {
    // Handle new project creation page logic or redirect
    return <div>New Project Form (Placeholder)</div>;
  }

  const projectResult = await fetchModelRecordSafely('Project', () =>
    prisma.project.findUnique({
      where: { id },
      include: {
        trade: true,
        language: true,
        status: true,
        modules: {
          include: { topics: true }
        },
        documents: true,
        production: true
      }
    })
  );

  if (projectResult.isFallback && !projectResult.record) {
    return (
      <div style={{ padding: '24px', maxWidth: '800px', margin: '0 auto' }}>
        <div
          role="alert"
          style={{
            padding: '16px',
            borderRadius: '8px',
            backgroundColor: '#fffbeb',
            border: '1px solid #fcd34d',
            color: '#92400e',
            fontSize: '14px'
          }}
        >
          <strong>Project Database Unavailable:</strong>{' '}
          {projectResult.notice || 'The Project table or database connection is currently unavailable.'}
        </div>
      </div>
    );
  }

  if (!projectResult.record) {
    notFound();
  }

  return <ProjectDetailClient project={projectResult.record} />;
}
