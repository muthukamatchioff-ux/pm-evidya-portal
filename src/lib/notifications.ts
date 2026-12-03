import { prisma } from './prisma';
import {
  isConnectionDrop,
  isMissingTableError,
  retryTransientDbOperation,
} from './dbResilience';

export type NotificationType =
  | 'CAMERAMAN_ASSIGNMENT'
  | 'READY_FOR_EDITOR'
  | 'EDITOR_ASSIGNMENT'
  | 'EDITING_COMPLETED'
  | 'LIBRARY_PUBLISHED';

export interface NotificationPayload {
  epicId?: string;
  epicCode?: string;
  type: NotificationType;
  recipientEmail: string;
  recipientName?: string;
  subject: string;
  message: string;
  metadata?: Record<string, any>;
}

export interface NotificationQueueResult {
  success: boolean;
  notificationId?: string;
  status: 'SENT' | 'PENDING' | 'FAILED' | 'DEGRADED' | 'UNAVAILABLE';
  persisted: boolean;
  outboxAvailable: boolean;
  reason?: string;
  notice: string;
}

export interface NotificationLogsResult {
  logs: any[];
  status: 'AVAILABLE' | 'UNAVAILABLE' | 'DEGRADED';
  available: boolean;
  reason?: string;
  notice?: string;
}

/**
 * Recognizes missing NotificationLog errors across PostgreSQL 42P01 and Prisma P2010/P2021.
 */
export function isMissingNotificationLogError(error: any): boolean {
  return isMissingTableError(error, 'NotificationLog');
}

/**
 * Durable, safe notification system adhering strictly to production safety rules.
 * Automatically persists notification events to NotificationLog outbox when available.
 * Only marks status as 'SENT' if confirmed by an active mail transport, and never
 * silently pretends an event was persisted when NotificationLog is missing.
 */
export async function queueNotification(payload: NotificationPayload): Promise<NotificationQueueResult> {
  try {
    const id = `notif-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
    const recipientEmail = (payload.recipientEmail || '').trim().toLowerCase();

    if (!recipientEmail) {
      return {
        success: false,
        status: 'FAILED',
        persisted: false,
        outboxAvailable: true,
        notice: 'Recipient email address is required.'
      };
    }

    // Check if external mail provider credentials exist
    const hasResend = Boolean(process.env.RESEND_API_KEY);

    let deliveryStatus: 'SENT' | 'PENDING' | 'FAILED' = 'PENDING';
    let deliveryError: string | null = null;
    let deliveryNotice = 'Safe Notification Mode: Notification queued in durable outbox. Configure RESEND_API_KEY or SMTP_HOST to enable external SMTP dispatch.';

    if (hasResend) {
      try {
        const res = await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: {
            'Authorization': `Bearer ${process.env.RESEND_API_KEY}`,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({
            from: process.env.NOTIFICATION_FROM_EMAIL || 'PM e-Vidya Portal <notifications@pmevidyanimi.online>',
            to: recipientEmail,
            subject: payload.subject,
            html: `<div style="font-family: Arial, sans-serif; max-width: 600px; line-height: 1.6; color: #1e293b;">
              <h2 style="color: #0f2942; border-bottom: 2px solid #0284c7; padding-bottom: 8px;">PM e-Vidya Video Production Notification</h2>
              ${payload.message.replace(/\n/g, '<br/>')}
              <hr style="margin: 24px 0; border: 0; border-top: 1px solid #e2e8f0;" />
              <p style="font-size: 12px; color: #64748b;">National Instructional Media Institute (NIMI) | PM e-Vidya Portal</p>
            </div>`
          })
        });

        if (res.ok) {
          deliveryStatus = 'SENT';
          deliveryNotice = `Email confirmed delivered to ${recipientEmail} via Resend.`;
        } else {
          const errData = await res.json().catch(() => ({}));
          deliveryError = errData.message || 'Resend API returned non-200 status';
          deliveryStatus = 'FAILED';
          deliveryNotice = `Dispatch failed: ${deliveryError}`;
        }
      } catch (err: any) {
        deliveryError = err.message;
        deliveryStatus = 'FAILED';
        deliveryNotice = `Mail dispatch error: ${err.message}`;
      }
    }

    // Persist durable log entry in NotificationLog table (retry transient connection drops only)
    try {
      await retryTransientDbOperation(
        () =>
          prisma.$executeRawUnsafe(
            `
      INSERT INTO "NotificationLog" ("id", "epicId", "type", "recipientEmail", "recipientName", "status", "subject", "message", "error", "sentAt", "createdAt")
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, NOW())
      ON CONFLICT ("id") DO NOTHING;
    `,
            id,
            payload.epicId || null,
            payload.type,
            recipientEmail,
            payload.recipientName || null,
            deliveryStatus,
            payload.subject,
            payload.message,
            deliveryError,
            deliveryStatus === 'SENT' ? new Date() : null
          ),
        { isRetryable: isConnectionDrop }
      );

      return {
        success: true,
        notificationId: id,
        status: deliveryStatus,
        persisted: true,
        outboxAvailable: true,
        notice: deliveryNotice
      };
    } catch (dbError: any) {
      if (isMissingNotificationLogError(dbError)) {
        console.warn('[NotificationSystem] NotificationLog table missing (42P01/P2010); event not persisted.');
        if (deliveryStatus === 'SENT') {
          return {
            success: true,
            status: 'DEGRADED',
            persisted: false,
            outboxAvailable: false,
            reason: 'NOTIFICATION_LOG_TABLE_MISSING',
            notice: `Email confirmed delivered to ${recipientEmail} via Resend, but NotificationLog outbox is unavailable (table missing; notification not persisted).`
          };
        }
        if (deliveryStatus === 'FAILED') {
          return {
            success: false,
            status: 'FAILED',
            persisted: false,
            outboxAvailable: false,
            reason: 'NOTIFICATION_LOG_TABLE_MISSING',
            notice: `${deliveryNotice} NotificationLog outbox is also unavailable (table missing; notification not persisted).`
          };
        }
        return {
          success: false,
          status: 'UNAVAILABLE',
          persisted: false,
          outboxAvailable: false,
          reason: 'NOTIFICATION_LOG_TABLE_MISSING',
          notice: 'Notification outbox unavailable: NotificationLog database table does not exist. Notification was not persisted.'
        };
      }

      console.error('[NotificationSystem] Error persisting notification log:', dbError);
      return {
        success: deliveryStatus === 'SENT',
        status: deliveryStatus === 'SENT' ? 'DEGRADED' : 'FAILED',
        persisted: false,
        outboxAvailable: false,
        reason: dbError?.code || 'DB_ERROR',
        notice:
          deliveryStatus === 'SENT'
            ? `Email confirmed delivered to ${recipientEmail} via Resend, but NotificationLog outbox persistence failed (${dbError?.code || dbError?.message}).`
            : `Could not persist notification in outbox: ${dbError?.message || 'database error'}`
      };
    }
  } catch (error: any) {
    console.error('[NotificationSystem] Error queueing notification:', error);
    return {
      success: false,
      status: 'FAILED',
      persisted: false,
      outboxAvailable: false,
      reason: error?.code || 'NOTIFICATION_ERROR',
      notice: `Could not queue notification: ${error.message}`
    };
  }
}

/**
 * Fetch recent notification logs along with explicit outbox availability status.
 */
export async function getRecentNotificationLogsWithStatus(limit: number = 50): Promise<NotificationLogsResult> {
  try {
    const logs = await retryTransientDbOperation(
      () =>
        prisma.$queryRawUnsafe(
          `
      SELECT "id", "epicId", "type", "recipientEmail", "recipientName", "status", "subject", "message", "error", "sentAt", "createdAt"
      FROM "NotificationLog"
      ORDER BY "createdAt" DESC
      LIMIT $1;
    `,
          limit
        ),
      { isRetryable: isConnectionDrop }
    );

    return {
      logs: Array.isArray(logs) ? (logs as any[]) : [],
      status: 'AVAILABLE',
      available: true
    };
  } catch (err: any) {
    if (isMissingNotificationLogError(err)) {
      console.warn('[NotificationSystem] NotificationLog table unavailable (42P01/P2010); returning unavailable status.');
      return {
        logs: [],
        status: 'UNAVAILABLE',
        available: false,
        reason: 'NOTIFICATION_LOG_TABLE_MISSING',
        notice: 'Notification outbox is unavailable because the NotificationLog database table is not initialized.'
      };
    }

    console.error('Error fetching notification logs:', err);
    return {
      logs: [],
      status: 'DEGRADED',
      available: false,
      reason: err?.code || 'DB_ERROR',
      notice: `Notification logs temporarily unavailable (${err?.code || err?.message || 'database connection issue'}).`
    };
  }
}

/**
 * Fetch recent notification logs for Admin Outbox & Notification Center
 */
export async function getRecentNotificationLogs(limit: number = 50) {
  const result = await getRecentNotificationLogsWithStatus(limit);
  return result.logs;
}

/**
 * Retry an existing pending or failed notification
 */
export async function retryNotification(notificationId: string): Promise<{
  success: boolean;
  status?: 'SENT' | 'PENDING' | 'FAILED' | 'DEGRADED' | 'UNAVAILABLE';
  outboxAvailable?: boolean;
  persisted?: boolean;
  reason?: string;
  notice?: string;
  error?: string;
}> {
  try {
    const records = (await retryTransientDbOperation(
      () =>
        prisma.$queryRawUnsafe(
          `
      SELECT * FROM "NotificationLog" WHERE "id" = $1 LIMIT 1;
    `,
          notificationId
        ),
      { isRetryable: isConnectionDrop }
    )) as any[];

    if (!records || records.length === 0) {
      return { success: false, error: 'Notification record not found.' };
    }

    const notif = records[0];
    const recipientEmail = (notif.recipientEmail || '').trim().toLowerCase();

    if (!recipientEmail) {
      return { success: false, error: 'Recipient email address is missing in record.' };
    }

    const hasResend = Boolean(process.env.RESEND_API_KEY);
    if (!hasResend) {
      return {
        success: false,
        status: 'PENDING',
        outboxAvailable: true,
        error: 'Email provider is not configured in environment (RESEND_API_KEY missing). Notification remains preserved in the durable outbox.'
      };
    }

    // Attempt dispatch via configured provider (isolated from post-send DB status update failures)
    let res: Response;
    try {
      res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${process.env.RESEND_API_KEY}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          from: process.env.NOTIFICATION_FROM_EMAIL || 'PM e-Vidya Portal <notifications@pmevidyanimi.online>',
          to: recipientEmail,
          subject: notif.subject,
          html: `<div style="font-family: Arial, sans-serif; max-width: 600px; line-height: 1.6; color: #1e293b;">
            <h2 style="color: #0f2942; border-bottom: 2px solid #0284c7; padding-bottom: 8px;">PM e-Vidya Video Production Notification</h2>
            ${(notif.message || '').replace(/\n/g, '<br/>')}
            <hr style="margin: 24px 0; border: 0; border-top: 1px solid #e2e8f0;" />
            <p style="font-size: 12px; color: #64748b;">National Instructional Media Institute (NIMI) | PM e-Vidya Portal</p>
          </div>`
        })
      });
    } catch (sendErr: any) {
      await retryTransientDbOperation(
        () =>
          prisma.$executeRawUnsafe(
            `
        UPDATE "NotificationLog"
        SET "status" = 'FAILED', "error" = $1
        WHERE "id" = $2;
      `,
            sendErr.message,
            notificationId
          ),
        { isRetryable: isConnectionDrop }
      ).catch(() => null);

      return {
        success: false,
        status: 'FAILED',
        error: `Mail dispatch error: ${sendErr.message}`
      };
    }

    if (res.ok) {
      try {
        await retryTransientDbOperation(
          () =>
            prisma.$executeRawUnsafe(
              `
          UPDATE "NotificationLog"
          SET "status" = 'SENT', "sentAt" = NOW(), "error" = NULL
          WHERE "id" = $1;
        `,
              notificationId
            ),
          { isRetryable: isConnectionDrop }
        );

        return {
          success: true,
          status: 'SENT',
          outboxAvailable: true,
          persisted: true,
          notice: `Email confirmed delivered to ${recipientEmail} via provider.`
        };
      } catch (dbUpdateErr: any) {
        console.warn('[NotificationSystem] Email delivered during retry, but NotificationLog status UPDATE failed:', dbUpdateErr);
        return {
          success: true,
          status: 'DEGRADED',
          outboxAvailable: false,
          persisted: false,
          reason: isMissingNotificationLogError(dbUpdateErr)
            ? 'NOTIFICATION_LOG_TABLE_MISSING'
            : String(dbUpdateErr?.code || 'DB_ERROR'),
          notice: `Email confirmed delivered to ${recipientEmail} via provider, but NotificationLog database status could not be updated (${dbUpdateErr?.code || dbUpdateErr?.message || 'database error'}).`
        };
      }
    }

    const errData = await res.json().catch(() => ({}));
    const deliveryError = errData.message || 'Provider returned non-200 status';

    try {
      await retryTransientDbOperation(
        () =>
          prisma.$executeRawUnsafe(
            `
        UPDATE "NotificationLog"
        SET "status" = 'FAILED', "error" = $1
        WHERE "id" = $2;
      `,
            deliveryError,
            notificationId
          ),
        { isRetryable: isConnectionDrop }
      );

      return {
        success: false,
        status: 'FAILED',
        outboxAvailable: true,
        persisted: true,
        error: `Dispatch failed: ${deliveryError}`
      };
    } catch (dbUpdateErr: any) {
      console.warn('[NotificationSystem] Failed updating NotificationLog error status:', dbUpdateErr);
      return {
        success: false,
        status: 'FAILED',
        outboxAvailable: false,
        persisted: false,
        reason: isMissingNotificationLogError(dbUpdateErr)
          ? 'NOTIFICATION_LOG_TABLE_MISSING'
          : String(dbUpdateErr?.code || 'DB_ERROR'),
        error: `Dispatch failed: ${deliveryError} (NotificationLog database status could not be updated: ${dbUpdateErr?.code || dbUpdateErr?.message || 'database error'}).`
      };
    }
  } catch (err: any) {
    if (isMissingNotificationLogError(err)) {
      console.warn('[NotificationSystem] NotificationLog table unavailable during retry (42P01/P2010).');
      return {
        success: false,
        status: 'UNAVAILABLE',
        outboxAvailable: false,
        persisted: false,
        reason: 'NOTIFICATION_LOG_TABLE_MISSING',
        error: 'Notification outbox is unavailable: NotificationLog database table does not exist.'
      };
    }
    return {
      success: false,
      status: 'DEGRADED',
      outboxAvailable: false,
      reason: err?.code || 'DB_ERROR',
      error: err.message
    };
  }
}
