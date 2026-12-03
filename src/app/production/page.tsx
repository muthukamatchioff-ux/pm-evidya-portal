import React from 'react';
import { prisma } from '@/lib/prisma';
import { fetchProductionRecordsSafely } from '@/lib/dbResilience';
import styles from './production.module.css';
import ProductionClient from './ProductionClient';

export const dynamic = 'force-dynamic';

export const metadata = {
  title: 'Video Production Records | PM e-Vidya'
};

export default async function ProductionPage() {
  const productionResult = await fetchProductionRecordsSafely(() =>
    prisma.productionRecord.findMany({
      include: {
        project: {
          include: {
            trade: true,
            language: true
          }
        }
      },
      orderBy: { shootDate: 'desc' }
    })
  );

  return (
    <div className={styles.container}>
      <div className={styles.header}>
        <h1 className={styles.title}>Video Production Records</h1>
        <button className="btn-primary">
          <span>➕</span> Add Shoot Record
        </button>
      </div>

      <div className={styles.card}>
        <ProductionClient
          records={productionResult.records}
          dataSource={{
            source: productionResult.dataSource,
            isFallback: productionResult.isFallback,
            reason: productionResult.reason,
            notice: productionResult.notice
          }}
        />
      </div>
    </div>
  );
}
