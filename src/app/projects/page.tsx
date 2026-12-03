import React from 'react';
import { prisma } from '@/lib/prisma';
import { fetchModelRecordsSafely } from '@/lib/dbResilience';
import styles from './projects.module.css';
import ProjectsTable from './ProjectsTable';

export const dynamic = 'force-dynamic';

export default async function ProjectsPage() {
  // Fetch projects with provenance tracking (handles missing table / fallback safely)
  const projectResult = await fetchModelRecordsSafely('Project', () =>
    prisma.project.findMany({
      include: {
        trade: true,
        language: true,
        status: true,
        _count: {
          select: { documents: true, modules: true }
        }
      },
      orderBy: {
        updatedAt: 'desc'
      }
    })
  );

  return (
    <div className={styles.container}>
      <div className={styles.header}>
        <h1 className={styles.title}>Projects</h1>
        <button className="btn-primary">
          <span>➕</span> New Project
        </button>
      </div>
      
      <div className={styles.card}>
        <ProjectsTable
          projects={projectResult.records}
          dataSource={{
            source: projectResult.dataSource,
            isFallback: projectResult.isFallback,
            reason: projectResult.reason,
            notice: projectResult.notice
          }}
        />
      </div>
    </div>
  );
}
