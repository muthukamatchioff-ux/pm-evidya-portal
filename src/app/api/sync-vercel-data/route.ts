import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { checkAuth } from '@/lib/auth';
import { getFallbackMetadata } from '@/lib/dbResilience';
import { getDatabaseStats, backupDatabaseSnapshot, executeVercelDataSync } from '@/lib/syncVercelData';
import { SME_OFFICIAL_CONTACTS } from '@/lib/smeContacts';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function GET(request: NextRequest) {
  const auth = await checkAuth(['ADMIN']);
  if (!auth.success) {
    return NextResponse.json(
      { success: false, error: auth.error || 'Unauthorized: Admin access required.' },
      { status: 403 }
    );
  }

  const { searchParams } = new URL(request.url);

  // Diagnostic table inspector
  if (searchParams.get('inspect_smes') === 'true') {
    try {
      const smes = await prisma.sME.findMany({
        include: {
          workEntries: true
        },
        orderBy: { createdAt: 'desc' }
      });
      const isFallback = Boolean(getFallbackMetadata(smes)?.isFallback);
      return NextResponse.json({
        success: true,
        dataSource: isFallback ? 'livestore_fallback' : 'postgresql',
        isFallback,
        count: smes.length,
        smes
      });
    } catch (e: any) {
      return NextResponse.json({ success: false, error: e.message }, { status: 503 });
    }
  }

  // Update all 17 SMEs with authoritative phone numbers and emails
  if (searchParams.get('update_contacts') === 'true') {
    try {
      const updates: any[] = [];
      for (const c of SME_OFFICIAL_CONTACTS) {
        const entry = await prisma.sMEWorkEntry.findFirst({
          where: { epicSequence: c.epicSequence },
          include: { sme: true }
        });
        if (getFallbackMetadata(entry)?.isFallback) {
          return NextResponse.json(
            { success: false, error: 'Database unavailable: contact updates cannot be persisted to fallback store.' },
            { status: 503 }
          );
        }
        if (entry && entry.smeId) {
          const updatedSme = await prisma.sME.update({
            where: { id: entry.smeId },
            data: {
              contactNumber: c.phone,
              email: c.email || undefined
            }
          });
          if (!updatedSme || getFallbackMetadata(updatedSme)?.isFallback) {
            return NextResponse.json(
              { success: false, error: 'Database unavailable: contact update failed to persist.' },
              { status: 503 }
            );
          }
          updates.push({ epicSequence: c.epicSequence, name: entry.sme?.name, phone: c.phone, email: c.email });
        }
      }
      return NextResponse.json({ success: true, count: updates.length, updates });
    } catch (e: any) {
      return NextResponse.json({ success: false, error: e.message }, { status: 503 });
    }
  }

  // Delete Muthu Kamatchi & EPIC 18 permanently
  if (searchParams.get('delete_muthu') === 'true') {
    try {
      // Find all matching SME IDs
      const smesToDel = await prisma.sME.findMany({
        where: {
          OR: [
            { name: { contains: 'Muthu', mode: 'insensitive' } },
            { name: { contains: 'Kamatchi', mode: 'insensitive' } }
          ]
        }
      });
      if (getFallbackMetadata(smesToDel)?.isFallback) {
        return NextResponse.json(
          { success: false, error: 'Database unavailable: delete operation cannot execute against fallback store.' },
          { status: 503 }
        );
      }
      const smeIds = smesToDel.map((s: any) => s.id);

      // Find all matching work entry IDs
      const entriesToDel = await prisma.sMEWorkEntry.findMany({
        where: {
          OR: [
            { epicSequence: 18 },
            { smeId: { in: smeIds } }
          ]
        }
      });
      const entryIds = entriesToDel.map((e: any) => e.id);

      // Clean up children
      const deletedDocs = await prisma.document.deleteMany({
        where: {
          OR: [
            { workEntryId: { in: entryIds } },
            { name: { contains: 'Muthu', mode: 'insensitive' } },
            { name: { contains: 'PMeVidya 18', mode: 'insensitive' } }
          ]
        }
      });
      const deletedPayments = await prisma.payment.deleteMany({
        where: { workEntryId: { in: entryIds } }
      });
      const deletedEntries = await prisma.sMEWorkEntry.deleteMany({
        where: { id: { in: entryIds } }
      });
      const deletedSmes = await prisma.sME.deleteMany({
        where: { id: { in: smeIds } }
      });

      const remainingSmes = await prisma.sME.count();
      const remainingEntries = await prisma.sMEWorkEntry.count();

      return NextResponse.json({
        success: true,
        message: 'Muthu Kamatchi and EPIC 18 deleted permanently.',
        deletedDocs: deletedDocs.count,
        deletedPayments: deletedPayments.count,
        deletedEntries: deletedEntries.count,
        deletedSmes: deletedSmes.count,
        remainingSmes,
        remainingEntries
      });
    } catch (e: any) {
      return NextResponse.json({ success: false, error: e.message });
    }
  }

  // Diagnostic table inspector
  if (searchParams.get('tables') === 'true') {
    try {
      const tables = await prisma.$queryRawUnsafe(
        `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' ORDER BY table_name;`
      );
      return NextResponse.json({ success: true, tables });
    } catch (e: any) {
      return NextResponse.json({ success: false, error: e.message });
    }
  }

  // Diagnostic column inspector (parameterized to prevent SQL injection)
  if (searchParams.get('columns')) {
    try {
      const tableName = (searchParams.get('columns') || '').trim();
      const cols = await prisma.$queryRaw`
        SELECT column_name, data_type, is_nullable
        FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = ${tableName}
        ORDER BY ordinal_position;
      `;
      return NextResponse.json({ success: true, tableName, cols });
    } catch (e: any) {
      return NextResponse.json({ success: false, error: e.message }, { status: 503 });
    }
  }

  // Status Check
  if (searchParams.get('status') === 'true') {
    try {
      const stats = await getDatabaseStats(prisma);
      return NextResponse.json({ success: true, stats });
    } catch (e: any) {
      return NextResponse.json({ success: false, error: e.message }, { status: 500 });
    }
  }

  // Backup Target Database
  if (searchParams.get('backup') === 'true') {
    try {
      const backup = await backupDatabaseSnapshot(prisma);
      return NextResponse.json({ success: true, backup });
    } catch (e: any) {
      return NextResponse.json({ success: false, error: e.message }, { status: 500 });
    }
  }

  // Execute Synchronization (all or by section: Admin + explicit confirmation required)
  if (searchParams.get('execute') === 'true' && searchParams.get('key') === 'pm_sync_2026_vercel') {
    try {
      const section = searchParams.get('section') || 'all';
      const result = await executeVercelDataSync(prisma, section);
      return NextResponse.json(result);
    } catch (e: any) {
      return NextResponse.json({ success: false, error: e.message }, { status: 500 });
    }
  }

  return NextResponse.json({
    message: 'PM e-Vidya Vercel-to-Voroa Sync API',
    endpoints: {
      tables: '/api/sync-vercel-data?tables=true',
      columns: '/api/sync-vercel-data?columns=User',
      status: '/api/sync-vercel-data?status=true',
      backup: '/api/sync-vercel-data?backup=true',
      execute: '/api/sync-vercel-data?execute=true&section=users'
    }
  });
}

export async function POST(request: NextRequest) {
  const auth = await checkAuth(['ADMIN']);
  if (!auth.success) {
    return NextResponse.json(
      { success: false, error: auth.error || 'Unauthorized: Admin access required.' },
      { status: 403 }
    );
  }
  try {
    const { searchParams } = new URL(request.url);
    const section = searchParams.get('section') || 'all';
    const result = await executeVercelDataSync(prisma, section);
    return NextResponse.json(result);
  } catch (e: any) {
    return NextResponse.json({ success: false, error: e.message }, { status: 500 });
  }
}
