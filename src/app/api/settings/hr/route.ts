import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getRole } from '@/lib/auth';
import { getFallbackMetadata, isMissingTableError } from '@/lib/dbResilience';

export async function POST(req: Request) {
  const role = await getRole();
  if (role !== 'ADMIN') return NextResponse.json({ error: 'Unauthorized' }, { status: 403 });
  try {
    const data = await req.json();
    const hr = await prisma.humanResource.create({
      data: {
        name: data.name,
        role: data.role,
        baseSalary: data.baseSalary,
        joiningDate: new Date(data.joiningDate),
      }
    });
    if (!hr || getFallbackMetadata(hr)?.isFallback) {
      return NextResponse.json(
        { error: 'HumanResource database table is unavailable; record was not persisted.' },
        { status: 503 }
      );
    }
    return NextResponse.json(hr, { status: 201 });
  } catch (error) {
    console.error('HR Create Error:', error);
    if (isMissingTableError(error, 'HumanResource')) {
      return NextResponse.json(
        { error: 'HumanResource database table is unavailable (P2021); record was not persisted.' },
        { status: 503 }
      );
    }
    return NextResponse.json({ error: 'Failed to create HR' }, { status: 500 });
  }
}
