'use server';

import { prisma, getFallbackMetadata } from '@/lib/prisma';
import { revalidatePath } from 'next/cache';
import { requireAuth, checkAuth, getEmail } from '@/lib/auth';
import { logAudit } from '@/lib/audit';
import { invalidateSmeAndDocumentCaches } from '@/lib/dataCache';

export async function updatePaymentStatus(paymentId: string, status: string, utrNumber?: string, remarks?: string) {
  try {
    const authCheck = await checkAuth(['ADMIN']);
  if (!authCheck.success) return authCheck;
    const previous = await prisma.payment.findUnique({ where: { id: paymentId } });
    if (getFallbackMetadata(previous)?.isFallback) {
      return { success: false, error: 'Database unavailable: payment record could not be verified.' };
    }
    if (!previous) throw new Error('Payment not found');

    const updateData: any = { status };
    if (utrNumber !== undefined) updateData.utrNumber = utrNumber;
    if (remarks !== undefined) updateData.remarks = remarks;
    if (status === 'PAID' && !previous.paymentDate) {
      updateData.paymentDate = new Date();
    }

    const updated = await prisma.payment.update({
      where: { id: paymentId },
      data: updateData
    });
    if (!updated || getFallbackMetadata(updated)?.isFallback) {
      return { success: false, error: 'Database unavailable: payment status was not saved to PostgreSQL.' };
    }

    const userEmail = await getEmail();
    await logAudit({
      action: 'UPDATE',
      entity: 'Payment',
      entityId: paymentId,
      previousData: JSON.stringify(previous),
      newData: JSON.stringify(updateData),
      userEmail
    });

    invalidateSmeAndDocumentCaches();
    return { success: true };
  } catch (error) {
    console.error('Failed to update payment:', error);
    return { success: false, error: 'Failed to update payment status' };
  }
}
