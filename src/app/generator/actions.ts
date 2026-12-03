'use server';

import { getEmail, checkAuth } from '@/lib/auth';
import { logAudit } from '@/lib/audit';

export async function logDocumentGeneration(docType: string, smeId: string, entryId: string) {
  const auth = await checkAuth(['ADMIN', 'TEAM_MEMBER']);
  if (!auth.success) {
    return { success: false, error: auth.error || 'Unauthorized' };
  }
  try {
    const userEmail = await getEmail();
    
    const auditEntry = await logAudit({
      action: 'GENERATE_DOCUMENT',
      entity: 'DocumentTemplate',
      entityId: docType,
      newData: `Generated ${docType} for SME ${smeId}, Entry ${entryId}`,
      userEmail
    });
    if (!auditEntry) {
      return { success: false, error: 'Database unavailable: could not record document generation audit log.' };
    }
    return { success: true };
  } catch (error) {
    console.error('Failed to log document generation:', error);
    return { success: false };
  }
}
