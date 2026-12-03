'use server';

import { prisma } from '@/lib/prisma';
import { checkAuth, getEmail, getRole } from '@/lib/auth';
import { revalidatePath } from 'next/cache';
import { invalidateVideoAndProductionCaches } from '@/lib/dataCache';
import { getFallbackMetadata } from '@/lib/dbResilience';
import {
  queueNotification,
  getRecentNotificationLogsWithStatus,
  retryNotification,
  NotificationLogsResult,
} from '@/lib/notifications';

function assertWorkflowDbRecord<T>(result: T, actionLabel: string): T {
  if (!result || getFallbackMetadata(result)?.isFallback) {
    throw new Error(
      `Database unavailable: ${actionLabel} could not be persisted to PostgreSQL (fallback storage is read-only).`
    );
  }
  return result;
}

function formatEpicCode(epicSeq: number | null | undefined): string {
  if (!epicSeq) return 'EPIC-NEW';
  return `EPIC-2026-PMeVidya ${String(epicSeq).padStart(2, '0')}`;
}

export interface WorkflowEpicItem {
  id: string;
  epicSequence: number;
  epicCode: string;
  trade: string;
  topic: string;
  status: string;
  createdAt: string;
  sme: {
    id: string;
    name: string;
    designation: string | null;
    institute: string | null;
  } | null;
  cameraman: {
    id: string;
    name: string | null;
    email: string;
    status: string;
  } | null;
  editor: {
    id: string;
    name: string | null;
    email: string;
    status: string;
  } | null;
  cameramanAssignedAt: string | null;
  editorAssignedAt: string | null;
  isPublished: boolean;
  publishedAt: string | null;
  publishedBy: string | null;
  workflowStage: 'UNASSIGNED' | 'SHOOTING' | 'READY_FOR_EDITOR' | 'EDITING' | 'COMPLETED' | 'PUBLISHED';
  stageStartDate?: string | null;
  stageStartDateLabel?: string | null;
  topics: Array<{
    id: string;
    title: string;
    shootingStatus: string;
    shootStart: string | null;
    shootEnd: string | null;
    cameraman: string | null;
    cameramanId?: string | null;
    cameramanAssignedAt?: string | null;
    editingStatus: string;
    submissionStatus?: string;
    submittedAt?: string | null;
    adminReviewComments?: string | null;
    adminReviewedAt?: string | null;
    editorialComments?: string | null;
    editStart: string | null;
    editEnd: string | null;
    editor: string | null;
    editorId?: string | null;
    editorAssignedAt?: string | null;
    finalVideoLink: string | null;
    duration: string | null;
    publishedAt?: string | null;
  }>;
  totalTopics: number;
  completedShootingTopics: number;
  completedEditingTopics: number;
  notStartedEditingTopics: number;
  inProgressEditingTopics: number;
  hasPendingAction: boolean;
  pendingActionText: string | null;
}

export interface DashboardWorkflowData {
  counts: {
    unassigned: number;
    inProgress: number;
    completed: number;
    published: number;
    shooting: number;
    readyForEditor: number;
    editing: number;
    total: number;
  };
  epics: WorkflowEpicItem[];
  registeredCameramen: Array<{
    id: string;
    name: string | null;
    email: string;
    role: string;
    status: string;
    department: string | null;
  }>;
  registeredEditors: Array<{
    id: string;
    name: string | null;
    email: string;
    role: string;
    status: string;
    department: string | null;
  }>;
  recentNotifications: any[];
  notificationLogStatus?: Omit<NotificationLogsResult, 'logs'>;
}

export async function getProductionWorkflowDashboardData(): Promise<{
  success: boolean;
  data?: DashboardWorkflowData;
  error?: string;
}> {
  const auth = await checkAuth(['ADMIN']);
  if (!auth.success) {
    return { success: false, error: auth.error || 'Unauthorized.' };
  }

  try {
    // 1. Fetch all canonical SMEWorkEntries (16 EPIC records) with full video production relations
    const [entries, cameramen, editors, notificationResult] = await Promise.all([
      prisma.sMEWorkEntry.findMany({
        include: {
          sme: true,
          cameraman: { select: { id: true, name: true, email: true, status: true } },
          editor: { select: { id: true, name: true, email: true, status: true } },
          shootingSchedules: {
            orderBy: { createdAt: 'asc' }
          },
          videoEditorRecords: {
            orderBy: { createdAt: 'asc' }
          },
          videoLibraries: {
            orderBy: { id: 'asc' }
          },
          finalVideoRecords: true
        },
        orderBy: { epicSequence: 'asc' }
      }),
      prisma.user.findMany({
        where: { role: 'CAMERAMAN', status: 'ACTIVE' },
        select: { id: true, name: true, email: true, role: true, status: true, department: true },
        orderBy: { name: 'asc' }
      }),
      prisma.user.findMany({
        where: { role: 'EDITOR', status: 'ACTIVE' },
        select: { id: true, name: true, email: true, role: true, status: true, department: true },
        orderBy: { name: 'asc' }
      }),
      getRecentNotificationLogsWithStatus(25)
    ]);

    // Build unified workflow models
    const workflowEpics: WorkflowEpicItem[] = entries.map((entry: any) => {
      const epicCode = formatEpicCode(entry.epicSequence);

      // Merge and align topics from videoLibraries, shootingSchedules, and videoEditorRecords
      const topicMap = new Map<string, {
        id: string;
        title: string;
        shoot?: any;
        edit?: any;
        lib?: any;
      }>();

      // Seed from videoLibraries
      entry.videoLibraries.forEach((vl: any) => {
        topicMap.set(vl.id, { id: vl.id, title: vl.title, lib: vl });
      });

      // Attach or create from shootingSchedules
      entry.shootingSchedules.forEach((ss: any) => {
        const rawId = ss.id.replace(/^shoot-/, '');
        if (topicMap.has(rawId)) {
          topicMap.get(rawId)!.shoot = ss;
        } else {
          // Match by title
          const norm = (ss.videoTitle || '').trim().toLowerCase();
          let attached = false;
          for (const [, val] of topicMap) {
            if (val.title && val.title.trim().toLowerCase() === norm) {
              val.shoot = ss;
              attached = true;
              break;
            }
          }
          if (!attached) {
            topicMap.set(ss.id, { id: ss.id, title: ss.videoTitle || entry.topic, shoot: ss });
          }
        }
      });

      // Attach or create from videoEditorRecords
      entry.videoEditorRecords.forEach((ed: any) => {
        const rawId = ed.id.replace(/^ed-/, '');
        if (topicMap.has(rawId)) {
          topicMap.get(rawId)!.edit = ed;
        } else {
          // Match by title
          const norm = (ed.assignedVideo || '').trim().toLowerCase();
          let attached = false;
          for (const [, val] of topicMap) {
            if (val.title && val.title.trim().toLowerCase() === norm) {
              val.edit = ed;
              attached = true;
              break;
            }
          }
          if (!attached) {
            topicMap.set(ed.id, { id: ed.id, title: ed.assignedVideo || entry.topic, edit: ed });
          }
        }
      });

      // If entry had no topics at all, seed with the main entry.topic
      if (topicMap.size === 0) {
        topicMap.set(`${entry.id}-default`, {
          id: `${entry.id}-default`,
          title: entry.topic || `Topic 1 - ${entry.trade}`
        });
      }

      const topics = Array.from(topicMap.values()).map(t => {
        const shootStatus = t.shoot?.status || 'Yet to Shoot';
        const editStatus = t.edit?.status || 'Pending';
        const finalLink = t.edit?.finalVideoFile || t.lib?.videoLink || null;
        const duration = t.edit?.duration || t.lib?.duration || null;

        let editMeta: any = {};
        if (t.edit?.reviewComments && t.edit.reviewComments.startsWith('{')) {
          try {
            editMeta = JSON.parse(t.edit.reviewComments);
          } catch (_) {}
        }

        const editStatusLower = (editStatus || '').toLowerCase();
        const hasLink = Boolean(finalLink);
        let subStatus = editMeta.submissionStatus;
        if (!subStatus) {
          if (entry.isPublished || (editStatusLower === 'completed' && hasLink)) {
            subStatus = entry.isPublished ? 'Admin Approved' : 'Completed';
          } else if (editStatusLower.includes('progress') || editStatusLower.includes('process')) {
            subStatus = 'In Progress';
          } else {
            subStatus = 'Pending';
          }
        }

        const shootStart = t.shoot?.actualStart
          ? new Date(t.shoot.actualStart).toISOString()
          : t.shoot?.scheduledStart
          ? new Date(t.shoot.scheduledStart).toISOString()
          : null;

        const shootEnd = t.shoot?.actualEnd
          ? new Date(t.shoot.actualEnd).toISOString()
          : t.shoot?.scheduledEnd
          ? new Date(t.shoot.scheduledEnd).toISOString()
          : null;

        const editStart = t.edit?.editingStartDate ? new Date(t.edit.editingStartDate).toISOString() : null;
        const editEnd = t.edit?.editingEndDate ? new Date(t.edit.editingEndDate).toISOString() : null;
        const publishedAt = entry.publishedAt ? new Date(entry.publishedAt).toISOString() : null;

        const cameramanName = t.shoot?.cameraman || entry.cameraman?.name || null;
        const cameramanId = t.shoot?.cameramanId || entry.cameramanId || null;
        const cameramanAssignedAt = t.shoot?.createdAt
          ? new Date(t.shoot.createdAt).toISOString()
          : entry.cameramanAssignedAt
          ? new Date(entry.cameramanAssignedAt).toISOString()
          : null;

        const editorName = t.edit?.editorName || entry.editor?.name || null;
        const editorId = t.edit?.editorId || entry.editorId || null;
        const editorAssignedAt = t.edit?.createdAt
          ? new Date(t.edit.createdAt).toISOString()
          : entry.editorAssignedAt
          ? new Date(entry.editorAssignedAt).toISOString()
          : null;

        return {
          id: t.id,
          title: t.title,
          shootingStatus: shootStatus,
          shootStart,
          shootEnd,
          cameraman: cameramanName,
          cameramanId,
          cameramanAssignedAt,
          editingStatus: editStatus,
          submissionStatus: subStatus,
          submittedAt: editMeta.submittedAt || null,
          adminReviewComments: editMeta.adminReviewComments || null,
          adminReviewedAt: editMeta.adminReviewedAt || null,
          editorialComments: editMeta.remarks || (t.edit?.reviewComments && !t.edit.reviewComments.startsWith('{') ? t.edit.reviewComments : null),
          editStart,
          editEnd,
          editor: editorName,
          editorId,
          editorAssignedAt,
          finalVideoLink: finalLink,
          duration: duration,
          publishedAt
        };
      });

      const isTopicShootingDone = (t: any) => {
        const s = (t.shootingStatus || '').toLowerCase();
        return s === 'completed' || s.includes('received');
      };

      const isTopicEditingDone = (t: any) => {
        const e = (t.editingStatus || '').toLowerCase();
        const s = (t.shootingStatus || '').toLowerCase();
        const hasLink = Boolean(t.finalVideoLink);
        if (hasLink && (e === 'completed' || e.startsWith('completed') || e === 'na' || e === 'received' || s.includes('received'))) {
          return true;
        }
        return e === 'completed' && hasLink;
      };

      const totalTopics = topics.length;
      const completedShootingTopics = topics.filter(isTopicShootingDone).length;
      const completedEditingTopics = topics.filter(isTopicEditingDone).length;
      const notStartedEditingTopics = topics.filter(t => !isTopicEditingDone(t) && (t.editingStatus === 'Not Yet Started' || t.editingStatus === 'Pending' || !t.editor)).length;
      const inProgressEditingTopics = topics.filter(t => !isTopicEditingDone(t) && ((t.editingStatus || '').toLowerCase().includes('progress') || (t.editingStatus || '').toLowerCase().includes('process'))).length;

      // Determine Workflow Stage
      let workflowStage: 'UNASSIGNED' | 'SHOOTING' | 'READY_FOR_EDITOR' | 'EDITING' | 'COMPLETED' | 'PUBLISHED' = 'UNASSIGNED';
      let hasPendingAction = false;
      let pendingActionText: string | null = null;

      if (entry.isPublished) {
        workflowStage = 'PUBLISHED';
      } else if (completedEditingTopics === totalTopics && totalTopics > 0) {
        workflowStage = 'COMPLETED';
        hasPendingAction = true;
        pendingActionText = 'Ready for Final Review & Publication to Video Content Library';
      } else if (completedShootingTopics === totalTopics && totalTopics > 0 && notStartedEditingTopics > 0) {
        workflowStage = 'READY_FOR_EDITOR';
        hasPendingAction = true;
        pendingActionText = `${notStartedEditingTopics} topic${notStartedEditingTopics > 1 ? 's' : ''} awaiting Editor Assignment`;
      } else if (inProgressEditingTopics > 0 || entry.editorId) {
        workflowStage = 'EDITING';
        hasPendingAction = inProgressEditingTopics > 0;
        pendingActionText = inProgressEditingTopics > 0 ? `${inProgressEditingTopics} topic${inProgressEditingTopics > 1 ? 's' : ''} currently in post-production editing` : null;
      } else if (completedShootingTopics === totalTopics && totalTopics > 0) {
        workflowStage = 'READY_FOR_EDITOR';
        hasPendingAction = true;
        pendingActionText = 'All shooting topics completed! Action Required: Assign Registered Video Editor';
      } else if (entry.cameramanId) {
        workflowStage = 'SHOOTING';
      } else {
        workflowStage = 'UNASSIGNED';
        hasPendingAction = true;
        pendingActionText = 'Action Required: Assign Registered Cameraman';
      }

      // Compute relevant actual stage start date beside the current status
      let stageStartDate: string | null = null;
      let stageStartDateLabel = '—';

      if (workflowStage === 'PUBLISHED') {
        stageStartDate = entry.publishedAt ? new Date(entry.publishedAt).toISOString() : null;
        stageStartDateLabel = 'Published';
      } else if (workflowStage === 'COMPLETED') {
        const dates = topics.map(t => t.submittedAt || t.editEnd).filter(Boolean) as string[];
        if (dates.length > 0) {
          dates.sort();
          stageStartDate = dates[dates.length - 1];
        }
        stageStartDateLabel = 'Completed';
      } else if (workflowStage === 'EDITING') {
        const dates = topics.map(t => t.editStart || t.editorAssignedAt).filter(Boolean) as string[];
        if (dates.length > 0) {
          dates.sort();
          stageStartDate = dates[0];
        } else if (entry.editorAssignedAt) {
          stageStartDate = new Date(entry.editorAssignedAt).toISOString();
        }
        stageStartDateLabel = 'Editing';
      } else if (workflowStage === 'READY_FOR_EDITOR') {
        const dates = topics.map(t => t.shootEnd).filter(Boolean) as string[];
        if (dates.length > 0) {
          dates.sort();
          stageStartDate = dates[dates.length - 1];
        }
        stageStartDateLabel = 'Shoot Done';
      } else if (workflowStage === 'SHOOTING') {
        const dates = topics.map(t => t.shootStart || t.cameramanAssignedAt).filter(Boolean) as string[];
        if (dates.length > 0) {
          dates.sort();
          stageStartDate = dates[0];
        } else if (entry.cameramanAssignedAt) {
          stageStartDate = new Date(entry.cameramanAssignedAt).toISOString();
        }
        stageStartDateLabel = 'Shooting';
      }

      return {
        id: entry.id,
        epicSequence: entry.epicSequence,
        epicCode,
        trade: entry.trade,
        topic: entry.topic,
        status: entry.status,
        createdAt: entry.createdAt.toISOString(),
        sme: entry.sme ? {
          id: entry.sme.id,
          name: entry.sme.name,
          designation: entry.sme.designation,
          institute: entry.sme.institute
        } : null,
        cameraman: entry.cameraman ? {
          id: entry.cameraman.id,
          name: entry.cameraman.name,
          email: entry.cameraman.email,
          status: entry.cameraman.status
        } : null,
        editor: entry.editor ? {
          id: entry.editor.id,
          name: entry.editor.name,
          email: entry.editor.email,
          status: entry.editor.status
        } : null,
        cameramanAssignedAt: entry.cameramanAssignedAt ? entry.cameramanAssignedAt.toISOString() : null,
        editorAssignedAt: entry.editorAssignedAt ? entry.editorAssignedAt.toISOString() : null,
        isPublished: Boolean(entry.isPublished),
        publishedAt: entry.publishedAt ? entry.publishedAt.toISOString() : null,
        publishedBy: entry.publishedBy || null,
        workflowStage,
        stageStartDate,
        stageStartDateLabel,
        topics,
        totalTopics,
        completedShootingTopics,
        completedEditingTopics,
        notStartedEditingTopics,
        inProgressEditingTopics,
        hasPendingAction,
        pendingActionText
      };
    });

    const unassigned = workflowEpics.filter(e => e.workflowStage === 'UNASSIGNED').length;
    const shooting = workflowEpics.filter(e => e.workflowStage === 'SHOOTING').length;
    const readyForEditor = workflowEpics.filter(e => e.workflowStage === 'READY_FOR_EDITOR').length;
    const editing = workflowEpics.filter(e => e.workflowStage === 'EDITING').length;
    const completed = workflowEpics.filter(e => e.workflowStage === 'COMPLETED').length;
    const published = workflowEpics.filter(e => e.workflowStage === 'PUBLISHED').length;
    const inProgress = shooting + readyForEditor + editing;
    const total = workflowEpics.length;

    const counts = {
      unassigned,
      inProgress,
      completed,
      published,
      shooting,
      readyForEditor,
      editing,
      total
    };

    return {
      success: true,
      data: {
        counts,
        epics: workflowEpics,
        registeredCameramen: cameramen,
        registeredEditors: editors,
        recentNotifications: notificationResult.logs,
        notificationLogStatus: {
          status: notificationResult.status,
          available: notificationResult.available,
          reason: notificationResult.reason,
          notice: notificationResult.notice
        }
      }
    };
  } catch (error: any) {
    console.error('Error fetching production workflow dashboard data:', error);
    return { success: false, error: error.message };
  }
}

/**
 * Assign Cameraman to an EPIC using registered User ID
 */
export async function assignCameramanToEpic(params: {
  epicId: string;
  cameramanUserId: string;
  sendNotification?: boolean;
}): Promise<{ success: boolean; message?: string; error?: string; notificationNotice?: string }> {
  const auth = await checkAuth(['ADMIN']);
  if (!auth.success) return auth;

  const adminEmail = await getEmail();

  try {
    const entry = await prisma.sMEWorkEntry.findUnique({
      where: { id: params.epicId },
      include: {
        sme: true,
        shootingSchedules: true,
        videoLibraries: true
      }
    });

    if (!entry) {
      return { success: false, error: 'Target EPIC record not found.' };
    }
    assertWorkflowDbRecord(entry, 'load target EPIC');

    // Validate that selected user is an active registered CAMERAMAN
    const cameraman = await prisma.user.findUnique({
      where: { id: params.cameramanUserId }
    });

    if (!cameraman || cameraman.role !== 'CAMERAMAN' || cameraman.status !== 'ACTIVE') {
      return {
        success: false,
        error: 'Validation Error: Selected user must be an active registered Cameraman.'
      };
    }
    assertWorkflowDbRecord(cameraman, 'verify cameraman account');

    // Persist assignment
    await prisma.$transaction(async (tx: any) => {
      // 1. Update SMEWorkEntry with canonical cameramanId
      const updatedEntry = await tx.sMEWorkEntry.update({
        where: { id: entry.id },
        data: {
          cameramanId: cameraman.id,
          cameramanAssignedAt: new Date()
        }
      });
      assertWorkflowDbRecord(updatedEntry, 'assign cameraman to EPIC');

      // 2. Synchronize existing ShootingSchedules
      if (entry.shootingSchedules.length > 0) {
        await tx.shootingSchedule.updateMany({
          where: { workEntryId: entry.id },
          data: {
            cameramanId: cameraman.id,
            cameraman: cameraman.name || cameraman.email
          }
        });
      } else {
        // Create initial shooting schedules for each topic
        const topics = entry.videoLibraries.length > 0
          ? entry.videoLibraries.map((vl: any) => vl.title)
          : [entry.topic];

        for (let i = 0; i < topics.length; i++) {
          await tx.shootingSchedule.create({
            data: {
              workEntryId: entry.id,
              videoTitle: topics[i],
              cameramanId: cameraman.id,
              cameraman: cameraman.name || cameraman.email,
              status: 'Yet to Shoot'
            }
          });
        }
      }

      // 3. Update Cameraman sequence department for instant portal access
      try {
        let currentSeqs: number[] = [];
        if (cameraman.department && cameraman.department.startsWith('[')) {
          currentSeqs = JSON.parse(cameraman.department);
        }
        if (!currentSeqs.includes(entry.epicSequence)) {
          currentSeqs.push(entry.epicSequence);
          currentSeqs.sort((a, b) => a - b);
          await tx.user.update({
            where: { id: cameraman.id },
            data: { department: JSON.stringify(currentSeqs) }
          });
        }
      } catch (_) {}

      // 4. Log Audit
      await tx.auditLog.create({
        data: {
          action: 'ASSIGN_CAMERAMAN',
          entity: 'SME_WORK_ENTRY',
          entityId: entry.id,
          userId: cameraman.id,
          newData: JSON.stringify({
            epicSequence: entry.epicSequence,
            cameramanId: cameraman.id,
            cameramanName: cameraman.name,
            cameramanEmail: cameraman.email,
            assignedBy: adminEmail,
            timestamp: new Date().toISOString()
          })
        }
      });
    });

    let notifNotice = 'No notification requested.';
    if (params.sendNotification !== false && cameraman.email) {
      const notifRes = await queueNotification({
        epicId: entry.id,
        epicCode: formatEpicCode(entry.epicSequence),
        type: 'CAMERAMAN_ASSIGNMENT',
        recipientEmail: cameraman.email,
        recipientName: cameraman.name || 'Cameraman',
        subject: `[PM e-Vidya] Video Shooting Assignment — ${formatEpicCode(entry.epicSequence)} (${entry.trade})`,
        message: `Dear ${cameraman.name || 'Cameraman'},\n\nYou have been assigned to conduct video shooting for the following EPIC:\n\n• EPIC ID: ${formatEpicCode(entry.epicSequence)}\n• Trade: ${entry.trade}\n• SME / Resource Person: ${entry.sme?.name || 'SME'}\n• Primary Topic: ${entry.topic}\n\nPlease sign in to the PM e-Vidya Portal to access your shooting entry dashboard and enter shooting dates.\n\nPortal Link: https://pmevidyanimi.online/video-production?tab=SHOOTING_ENTRY`
      });
      notifNotice = notifRes.notice;
    }

    invalidateVideoAndProductionCaches();
    revalidatePath('/production-workflow');
    revalidatePath('/video-production');

    return {
      success: true,
      message: `EPIC-${entry.epicSequence} successfully assigned to Cameraman ${cameraman.name} (${cameraman.email}).`,
      notificationNotice: notifNotice
    };
  } catch (error: any) {
    console.error('Error assigning cameraman:', error);
    return { success: false, error: error.message };
  }
}

/**
 * Assign Editor to an EPIC using registered User ID (Enforces all shooting completed first)
 */
export async function assignEditorToEpic(params: {
  epicId: string;
  editorUserId: string;
  sendNotification?: boolean;
}): Promise<{ success: boolean; message?: string; error?: string; notificationNotice?: string }> {
  const auth = await checkAuth(['ADMIN']);
  if (!auth.success) return auth;

  const adminEmail = await getEmail();

  try {
    const entry = await prisma.sMEWorkEntry.findUnique({
      where: { id: params.epicId },
      include: {
        sme: true,
        cameraman: true,
        shootingSchedules: true,
        videoEditorRecords: true,
        videoLibraries: true
      }
    });

    if (!entry) {
      return { success: false, error: 'Target EPIC record not found.' };
    }
    assertWorkflowDbRecord(entry, 'load target EPIC');

    // Verify that all shooting schedules are marked Completed
    const schedules = entry.shootingSchedules;
    if (schedules.length === 0) {
      return {
        success: false,
        error: 'Validation Error: No shooting schedules found. Shooting must be completed before Editor assignment.'
      };
    }

    const uncompletedShoots = schedules.filter((s: any) =>
      (s.status || '').toLowerCase() !== 'completed'
    );

    if (uncompletedShoots.length > 0) {
      return {
        success: false,
        error: `Validation Error: Cannot assign Editor. ${uncompletedShoots.length} of ${schedules.length} shooting topics are not yet completed.`
      };
    }

    // Validate that selected user is an active registered EDITOR
    const editor = await prisma.user.findUnique({
      where: { id: params.editorUserId }
    });

    if (!editor || editor.role !== 'EDITOR' || editor.status !== 'ACTIVE') {
      return {
        success: false,
        error: 'Validation Error: Selected user must be an active registered Editor.'
      };
    }
    assertWorkflowDbRecord(editor, 'verify editor account');

    // Persist assignment
    await prisma.$transaction(async (tx: any) => {
      // 1. Update SMEWorkEntry with canonical editorId
      const updatedEntry = await tx.sMEWorkEntry.update({
        where: { id: entry.id },
        data: {
          editorId: editor.id,
          editorAssignedAt: new Date()
        }
      });
      assertWorkflowDbRecord(updatedEntry, 'assign editor to EPIC');

      // 2. Synchronize existing VideoEditorRecords
      if (entry.videoEditorRecords.length > 0) {
        await tx.videoEditorRecord.updateMany({
          where: { workEntryId: entry.id },
          data: {
            editorId: editor.id,
            editorName: editor.name || editor.email
          }
        });
      } else {
        // Create initial editor records for each topic
        const topics = entry.videoLibraries.length > 0
          ? entry.videoLibraries.map((vl: any) => vl.title)
          : schedules.map((s: any) => s.videoTitle || entry.topic);

        for (let i = 0; i < topics.length; i++) {
          await tx.videoEditorRecord.create({
            data: {
              workEntryId: entry.id,
              assignedVideo: topics[i],
              editorId: editor.id,
              editorName: editor.name || editor.email,
              status: 'Pending'
            }
          });
        }
      }

      // 3. Update Editor sequence department for instant portal access
      try {
        let currentSeqs: number[] = [];
        if (editor.department && editor.department.startsWith('[')) {
          currentSeqs = JSON.parse(editor.department);
        }
        if (!currentSeqs.includes(entry.epicSequence)) {
          currentSeqs.push(entry.epicSequence);
          currentSeqs.sort((a, b) => a - b);
          await tx.user.update({
            where: { id: editor.id },
            data: { department: JSON.stringify(currentSeqs) }
          });
        }
      } catch (_) {}

      // 4. Log Audit
      await tx.auditLog.create({
        data: {
          action: 'ASSIGN_EDITOR',
          entity: 'SME_WORK_ENTRY',
          entityId: entry.id,
          userId: editor.id,
          newData: JSON.stringify({
            epicSequence: entry.epicSequence,
            editorId: editor.id,
            editorName: editor.name,
            editorEmail: editor.email,
            assignedBy: adminEmail,
            timestamp: new Date().toISOString()
          })
        }
      });
    });

    let notifNotice = 'No notification requested.';
    if (params.sendNotification !== false && editor.email) {
      const notifRes = await queueNotification({
        epicId: entry.id,
        epicCode: formatEpicCode(entry.epicSequence),
        type: 'EDITOR_ASSIGNMENT',
        recipientEmail: editor.email,
        recipientName: editor.name || 'Editor',
        subject: `[PM e-Vidya] Post-Production Assignment — ${formatEpicCode(entry.epicSequence)} (${entry.trade})`,
        message: `Dear ${editor.name || 'Editor'},\n\nYou have been assigned to edit the recorded video footage for the following completed shoot:\n\n• EPIC ID: ${formatEpicCode(entry.epicSequence)}\n• Trade: ${entry.trade}\n• SME: ${entry.sme?.name || 'SME'}\n• Cameraman: ${entry.cameraman?.name || 'Cameraman'}\n• Primary Topic: ${entry.topic}\n\nPlease sign in to the PM e-Vidya Portal to access your Post-Production workspace and submit the final video links.\n\nPortal Link: https://pmevidyanimi.online/video-production?tab=POST_PRODUCTION_ENTRY`
      });
      notifNotice = notifRes.notice;
    }

    invalidateVideoAndProductionCaches();
    revalidatePath('/production-workflow');
    revalidatePath('/video-production');

    return {
      success: true,
      message: `EPIC-${entry.epicSequence} successfully assigned to Editor ${editor.name} (${editor.email}).`,
      notificationNotice: notifNotice
    };
  } catch (error: any) {
    console.error('Error assigning editor:', error);
    return { success: false, error: error.message };
  }
}

/**
 * Publish Completed EPIC to Video Content Library
 */
export async function publishEpicToLibrary(params: {
  epicId: string;
}): Promise<{ success: boolean; message?: string; error?: string }> {
  const auth = await checkAuth(['ADMIN']);
  if (!auth.success) return auth;

  const adminEmail = await getEmail();

  try {
    const entry = await prisma.sMEWorkEntry.findUnique({
      where: { id: params.epicId },
      include: {
        sme: true,
        cameraman: true,
        editor: true,
        shootingSchedules: true,
        videoEditorRecords: true,
        videoLibraries: true,
        finalVideoRecords: true
      }
    });

    if (!entry) {
      return { success: false, error: 'Target EPIC record not found.' };
    }
    assertWorkflowDbRecord(entry, 'load target EPIC');

    // Idempotency: If already published, confirm status
    if (entry.isPublished) {
      return {
        success: true,
        message: `EPIC-${entry.epicSequence} is already published in the Video Content Library.`
      };
    }

    // Validate that all post-production editor records are completed with final links
    const editorRecs = entry.videoEditorRecords;
    if (editorRecs.length === 0) {
      return {
        success: false,
        error: 'Validation Error: No editing records found. Video editing must be completed before publication.'
      };
    }

    const incompleteEdits = editorRecs.filter((e: any) => {
      const s = (e.status || '').toLowerCase().trim();
      const isCompleted = s.startsWith('completed') || s === 'na' || s === 'received';
      const matchingLib = entry.videoLibraries.find((vl: any) =>
        vl.id === e.id.replace(/^ed-/, '') ||
        vl.title.trim().toLowerCase() === (e.assignedVideo || entry.topic).trim().toLowerCase()
      );
      const hasLink = Boolean(e.finalVideoFile || e.finalCutLink || matchingLib?.videoLink);
      return !isCompleted || !hasLink;
    });

    if (incompleteEdits.length > 0) {
      return {
        success: false,
        error: `Validation Error: Cannot publish. ${incompleteEdits.length} of ${editorRecs.length} topics are missing completion status or final video links.`
      };
    }

    await prisma.$transaction(async (tx: any) => {
      // 1. Mark SMEWorkEntry as published
      const updatedEntry = await tx.sMEWorkEntry.update({
        where: { id: entry.id },
        data: {
          isPublished: true,
          publishedAt: new Date(),
          publishedBy: adminEmail || 'Admin',
          status: 'COMPLETED'
        }
      });
      assertWorkflowDbRecord(updatedEntry, 'publish EPIC to library');

      // 2. Ensure each deliverable is synchronized into VideoLibrary
      for (const ed of editorRecs) {
        const topicTitle = ed.assignedVideo || entry.topic;
        const matchingLib = entry.videoLibraries.find((vl: any) =>
          vl.id === ed.id.replace(/^ed-/, '') ||
          vl.title.trim().toLowerCase() === topicTitle.trim().toLowerCase()
        );

        if (matchingLib) {
          await tx.videoLibrary.update({
            where: { id: matchingLib.id },
            data: {
              epicId: entry.id,
              videoLink: ed.finalVideoFile || matchingLib.videoLink,
              duration: ed.duration || matchingLib.duration,
              smeName: entry.sme?.name || matchingLib.smeName,
              trade: entry.trade || matchingLib.trade
            }
          });
        } else {
          await tx.videoLibrary.create({
            data: {
              epicId: entry.id,
              title: topicTitle,
              smeName: entry.sme?.name || 'SME',
              trade: entry.trade || 'General',
              duration: ed.duration || null,
              videoLink: ed.finalVideoFile || ''
            }
          });
        }
      }

      // 3. Mark FinalVideoRecord approved
      await tx.finalVideoRecord.upsert({
        where: { workEntryId: entry.id },
        update: {
          finalVideoStatus: 'APPROVED',
          finalApproval: 'Admin Approved',
          approvalDate: new Date(),
          telecastStatus: 'READY_TO_BROADCAST'
        },
        create: {
          workEntryId: entry.id,
          finalVideoStatus: 'APPROVED',
          finalApproval: 'Admin Approved',
          approvalDate: new Date(),
          telecastStatus: 'READY_TO_BROADCAST',
          telecastEpisode: `EP-${entry.epicSequence}`,
          telecastChannel: 'PM eVidya Channel'
        }
      });

      // 4. Log Audit
      await tx.auditLog.create({
        data: {
          action: 'PUBLISH_TO_LIBRARY',
          entity: 'SME_WORK_ENTRY',
          entityId: entry.id,
          newData: JSON.stringify({
            epicSequence: entry.epicSequence,
            publishedBy: adminEmail,
            totalVideos: editorRecs.length,
            timestamp: new Date().toISOString()
          })
        }
      });
    });

    // Queue Publication Notification
    await queueNotification({
      epicId: entry.id,
      epicCode: formatEpicCode(entry.epicSequence),
      type: 'LIBRARY_PUBLISHED',
      recipientEmail: adminEmail || 'admin@nimi.org',
      recipientName: 'Administrator',
      subject: `[PM e-Vidya] Published to Video Library — ${formatEpicCode(entry.epicSequence)} (${entry.trade})`,
      message: `EPIC ${formatEpicCode(entry.epicSequence)} has been successfully reviewed and published to the Video Content Library.\n\n• SME: ${entry.sme?.name || 'SME'}\n• Trade: ${entry.trade}\n• Cameraman: ${entry.cameraman?.name || 'Cameraman'}\n• Editor: ${entry.editor?.name || 'Editor'}\n• Published Videos: ${editorRecs.length}\n\nView Library: https://pmevidyanimi.online/content`
    });

    revalidatePath('/content');
    invalidateVideoAndProductionCaches();
    revalidatePath('/production-workflow');
    revalidatePath('/video-production');

    return {
      success: true,
      message: `${formatEpicCode(entry.epicSequence)} published to Video Content Library successfully!`
    };
  } catch (error: any) {
    console.error('Error publishing to library:', error);
    return { success: false, error: error.message };
  }
}

/**
 * Retry sending an existing notification from Outbox
 */
export async function retryNotificationAction(notificationId: string) {
  const auth = await checkAuth(['ADMIN']);
  if (!auth.success) return auth;

  return await retryNotification(notificationId);
}

/**
 * Admin Review & Approval for Editor Submissions
 */
export async function reviewEditorSubmission(params: {
  workEntryId: string;
  videoId: string;
  action: 'APPROVE' | 'REQUEST_REVISION';
  adminComments?: string;
}): Promise<{ success: boolean; message?: string; error?: string }> {
  const auth = await checkAuth(['ADMIN']);
  if (!auth.success) {
    return { success: false, error: auth.error || 'Unauthorized: Only Admin can review editor submissions.' };
  }

  const adminEmail = await getEmail();

  try {
    const workEntry = await prisma.sMEWorkEntry.findUnique({
      where: { id: params.workEntryId },
      include: { videoEditorRecords: true, videoLibraries: true }
    });

    if (!workEntry) {
      return { success: false, error: 'EPIC record not found in database.' };
    }
    assertWorkflowDbRecord(workEntry, 'load target EPIC');

    const cleanVidId = (params.videoId || '').replace(/^(ed-|shoot-)/, '');
    let matchingEditor = workEntry.videoEditorRecords.find((e: any) =>
      e.id === params.videoId ||
      e.id === cleanVidId ||
      e.id === `ed-${cleanVidId}` ||
      (cleanVidId && workEntry.videoLibraries.some((vl: any) => (vl.id === cleanVidId || vl.id === params.videoId) && vl.title === e.assignedVideo))
    );

    if (!matchingEditor && workEntry.videoEditorRecords.length === 1) {
      matchingEditor = workEntry.videoEditorRecords[0];
    }

    if (!matchingEditor) {
      return { success: false, error: 'Post-production editor record not found for this topic.' };
    }

    let meta: any = {};
    if (matchingEditor.reviewComments && matchingEditor.reviewComments.startsWith('{')) {
      try {
        meta = JSON.parse(matchingEditor.reviewComments);
      } catch (_) {}
    } else if (matchingEditor.reviewComments) {
      meta.legacyRemarks = matchingEditor.reviewComments;
    }

    const now = new Date().toISOString();
    if (params.action === 'APPROVE') {
      meta.submissionStatus = 'Admin Approved';
      meta.adminReviewComments = params.adminComments || 'Approved by Admin';
      meta.adminReviewedAt = now;
      meta.adminReviewedBy = adminEmail;

      const updatedEditorRec = await prisma.videoEditorRecord.update({
        where: { id: matchingEditor.id },
        data: {
          status: 'Completed',
          reviewComments: JSON.stringify(meta)
        }
      });
      assertWorkflowDbRecord(updatedEditorRec, 'approve editor submission');
    } else {
      meta.submissionStatus = 'Revision Required';
      meta.adminReviewComments = params.adminComments || 'Corrections requested by Admin.';
      meta.adminReviewedAt = now;
      meta.adminReviewedBy = adminEmail;

      const updatedEditorRec = await prisma.videoEditorRecord.update({
        where: { id: matchingEditor.id },
        data: {
          reviewComments: JSON.stringify(meta)
        }
      });
      assertWorkflowDbRecord(updatedEditorRec, 'request submission revision');
    }

    await prisma.auditLog.create({
      data: {
        action: params.action === 'APPROVE' ? 'ADMIN_APPROVE_SUBMISSION' : 'ADMIN_REQUEST_REVISION',
        entity: 'VIDEO_EDITOR_RECORD',
        entityId: matchingEditor.id,
        newData: JSON.stringify({
          action: params.action,
          submissionStatus: meta.submissionStatus,
          adminComments: params.adminComments,
          adminEmail
        })
      }
    });

    invalidateVideoAndProductionCaches();
    invalidateVideoAndProductionCaches();
    revalidatePath('/production-workflow');
    revalidatePath('/video-production');
    revalidatePath('/content');

    return {
      success: true,
      message: params.action === 'APPROVE'
        ? '✓ Video deliverable successfully approved! Status updated to Admin Approved.'
        : '⚠️ Revision requested from Editor with your feedback.'
    };
  } catch (error: any) {
    console.error('Error in reviewEditorSubmission:', error);
    return { success: false, error: error.message };
  }
}

/**
 * Assign Cameraman to an individual Video / Topic
 */
export async function assignCameramanToVideo(params: {
  workEntryId: string;
  videoId: string;
  cameramanUserId: string;
  sendNotification?: boolean;
}): Promise<{ success: boolean; message?: string; error?: string; notificationNotice?: string }> {
  const auth = await checkAuth(['ADMIN']);
  if (!auth.success) return auth;

  const adminEmail = await getEmail();

  try {
    const entry = await prisma.sMEWorkEntry.findUnique({
      where: { id: params.workEntryId },
      include: {
        sme: true,
        shootingSchedules: true,
        videoLibraries: true
      }
    });

    if (!entry) {
      return { success: false, error: 'Target EPIC record not found.' };
    }
    assertWorkflowDbRecord(entry, 'load target EPIC');

    const cameraman = await prisma.user.findUnique({
      where: { id: params.cameramanUserId }
    });

    if (!cameraman || cameraman.role !== 'CAMERAMAN' || cameraman.status !== 'ACTIVE') {
      return {
        success: false,
        error: 'Validation Error: Selected user must be an active registered Cameraman.'
      };
    }
    assertWorkflowDbRecord(cameraman, 'verify cameraman account');

    const cleanVidId = (params.videoId || '').replace(/^shoot-/, '');
    const matchingLib = entry.videoLibraries.find((vl: any) => vl.id === cleanVidId || vl.id === params.videoId);
    const targetTitle = matchingLib?.title || entry.topic;

    let targetSchedule = entry.shootingSchedules.find((s: any) =>
      s.id === params.videoId ||
      s.id === cleanVidId ||
      s.id === `shoot-${cleanVidId}` ||
      (targetTitle && (s.videoTitle || '').trim().toLowerCase() === targetTitle.trim().toLowerCase())
    );

    await prisma.$transaction(async (tx: any) => {
      if (targetSchedule) {
        const updatedSchedule = await tx.shootingSchedule.update({
          where: { id: targetSchedule.id },
          data: {
            cameramanId: cameraman.id,
            cameraman: cameraman.name || cameraman.email
          }
        });
        assertWorkflowDbRecord(updatedSchedule, 'assign cameraman to topic');
      } else {
        const createdSchedule = await tx.shootingSchedule.create({
          data: {
            workEntryId: entry.id,
            videoTitle: targetTitle,
            cameramanId: cameraman.id,
            cameraman: cameraman.name || cameraman.email,
            status: 'Yet to Shoot'
          }
        });
        assertWorkflowDbRecord(createdSchedule, 'assign cameraman to topic');
      }

      if (!entry.cameramanId) {
        const updatedEntry = await tx.sMEWorkEntry.update({
          where: { id: entry.id },
          data: {
            cameramanId: cameraman.id,
            cameramanAssignedAt: new Date()
          }
        });
        assertWorkflowDbRecord(updatedEntry, 'assign cameraman to topic');
      }

      await tx.auditLog.create({
        data: {
          action: 'ASSIGN_CAMERAMAN_TOPIC',
          entity: 'SHOOTING_SCHEDULE',
          entityId: targetSchedule ? targetSchedule.id : entry.id,
          userId: cameraman.id,
          newData: JSON.stringify({
            epicSequence: entry.epicSequence,
            topic: targetTitle,
            cameramanId: cameraman.id,
            cameramanName: cameraman.name,
            cameramanEmail: cameraman.email,
            assignedBy: adminEmail,
            timestamp: new Date().toISOString()
          })
        }
      });
    });

    let notifNotice = 'No notification requested.';
    if (params.sendNotification !== false && cameraman.email) {
      const notifRes = await queueNotification({
        epicId: entry.id,
        epicCode: formatEpicCode(entry.epicSequence),
        type: 'CAMERAMAN_ASSIGNMENT',
        recipientEmail: cameraman.email,
        recipientName: cameraman.name || 'Cameraman',
        subject: `[PM e-Vidya] Video Shooting Assignment — ${formatEpicCode(entry.epicSequence)}: ${targetTitle}`,
        message: `Dear ${cameraman.name || 'Cameraman'},\n\nYou have been assigned to shoot the video for topic:\n\n• Video Topic: ${targetTitle}\n• EPIC ID: ${formatEpicCode(entry.epicSequence)}\n• Trade: ${entry.trade}\n• SME: ${entry.sme?.name || 'SME'}\n\nPlease sign in to enter shooting schedule and dates.\n\nPortal: https://pmevidyanimi.online/video-production?tab=SHOOTING_ENTRY`
      });
      notifNotice = notifRes.notice;
    }

    invalidateVideoAndProductionCaches();
    revalidatePath('/production-workflow');
    revalidatePath('/video-production');

    return {
      success: true,
      message: `Topic "${targetTitle}" successfully assigned to Cameraman ${cameraman.name}.`,
      notificationNotice: notifNotice
    };
  } catch (error: any) {
    console.error('Error in assignCameramanToVideo:', error);
    return { success: false, error: error.message };
  }
}

/**
 * Assign Editor to an individual Video / Topic (Shooting for this topic must be completed)
 */
export async function assignEditorToVideo(params: {
  workEntryId: string;
  videoId: string;
  editorUserId: string;
  sendNotification?: boolean;
}): Promise<{ success: boolean; message?: string; error?: string; notificationNotice?: string }> {
  const auth = await checkAuth(['ADMIN']);
  if (!auth.success) return auth;

  const adminEmail = await getEmail();

  try {
    const entry = await prisma.sMEWorkEntry.findUnique({
      where: { id: params.workEntryId },
      include: {
        sme: true,
        cameraman: true,
        shootingSchedules: true,
        videoEditorRecords: true,
        videoLibraries: true
      }
    });

    if (!entry) {
      return { success: false, error: 'Target EPIC record not found.' };
    }
    assertWorkflowDbRecord(entry, 'load target EPIC');

    const editor = await prisma.user.findUnique({
      where: { id: params.editorUserId }
    });

    if (!editor || editor.role !== 'EDITOR' || editor.status !== 'ACTIVE') {
      return {
        success: false,
        error: 'Validation Error: Selected user must be an active registered Editor.'
      };
    }
    assertWorkflowDbRecord(editor, 'verify editor account');

    const cleanVidId = (params.videoId || '').replace(/^(ed-|shoot-)/, '');
    const matchingLib = entry.videoLibraries.find((vl: any) => vl.id === cleanVidId || vl.id === params.videoId);
    const matchingShoot = entry.shootingSchedules.find((s: any) =>
      s.id === params.videoId ||
      s.id === cleanVidId ||
      s.id === `shoot-${cleanVidId}` ||
      (matchingLib && (s.videoTitle || '').trim().toLowerCase() === matchingLib.title.trim().toLowerCase())
    );

    const targetTitle = matchingLib?.title || matchingShoot?.videoTitle || entry.topic;

    // Verify shooting is completed for this specific topic
    if (matchingShoot) {
      const shootStatus = (matchingShoot.status || '').toLowerCase().trim();
      const isShootDone = shootStatus.includes('completed') || shootStatus.includes('received');
      if (!isShootDone) {
        return {
          success: false,
          error: `Validation Error: Shooting for "${targetTitle}" is currently "${matchingShoot.status}". Shooting must be completed before Editor assignment.`
        };
      }
    }

    let targetEditorRecord = entry.videoEditorRecords.find((ed: any) =>
      ed.id === params.videoId ||
      ed.id === cleanVidId ||
      ed.id === `ed-${cleanVidId}` ||
      (targetTitle && (ed.assignedVideo || '').trim().toLowerCase() === targetTitle.trim().toLowerCase())
    );

    await prisma.$transaction(async (tx: any) => {
      if (targetEditorRecord) {
        const updatedEditorRecord = await tx.videoEditorRecord.update({
          where: { id: targetEditorRecord.id },
          data: {
            editorId: editor.id,
            editorName: editor.name || editor.email,
            status: targetEditorRecord.status === 'NOT_STARTED' ? 'Pending' : targetEditorRecord.status
          }
        });
        assertWorkflowDbRecord(updatedEditorRecord, 'assign editor to topic');
      } else {
        const createdEditorRecord = await tx.videoEditorRecord.create({
          data: {
            workEntryId: entry.id,
            assignedVideo: targetTitle,
            editorId: editor.id,
            editorName: editor.name || editor.email,
            status: 'Pending'
          }
        });
        assertWorkflowDbRecord(createdEditorRecord, 'assign editor to topic');
      }

      if (!entry.editorId) {
        const updatedEntry = await tx.sMEWorkEntry.update({
          where: { id: entry.id },
          data: {
            editorId: editor.id,
            editorAssignedAt: new Date()
          }
        });
        assertWorkflowDbRecord(updatedEntry, 'assign editor to topic');
      }

      await tx.auditLog.create({
        data: {
          action: 'ASSIGN_EDITOR_TOPIC',
          entity: 'VIDEO_EDITOR_RECORD',
          entityId: targetEditorRecord ? targetEditorRecord.id : entry.id,
          userId: editor.id,
          newData: JSON.stringify({
            epicSequence: entry.epicSequence,
            topic: targetTitle,
            editorId: editor.id,
            editorName: editor.name,
            editorEmail: editor.email,
            assignedBy: adminEmail,
            timestamp: new Date().toISOString()
          })
        }
      });
    });

    let notifNotice = 'No notification requested.';
    if (params.sendNotification !== false && editor.email) {
      const notifRes = await queueNotification({
        epicId: entry.id,
        epicCode: formatEpicCode(entry.epicSequence),
        type: 'EDITOR_ASSIGNMENT',
        recipientEmail: editor.email,
        recipientName: editor.name || 'Editor',
        subject: `[PM e-Vidya] Video Editing Assignment — ${formatEpicCode(entry.epicSequence)}: ${targetTitle}`,
        message: `Dear ${editor.name || 'Editor'},\n\nYou have been assigned to edit footage for topic:\n\n• Video Topic: ${targetTitle}\n• EPIC ID: ${formatEpicCode(entry.epicSequence)}\n• Trade: ${entry.trade}\n• SME: ${entry.sme?.name || 'SME'}\n\nPlease sign in to PM e-Vidya to enter post-production details and submit deliverables.\n\nPortal: https://pmevidyanimi.online/video-production?tab=POST_PRODUCTION_ENTRY`
      });
      notifNotice = notifRes.notice;
    }

    invalidateVideoAndProductionCaches();
    revalidatePath('/production-workflow');
    revalidatePath('/video-production');

    return {
      success: true,
      message: `Topic "${targetTitle}" successfully assigned to Editor ${editor.name}.`,
      notificationNotice: notifNotice
    };
  } catch (error: any) {
    console.error('Error in assignEditorToVideo:', error);
    return { success: false, error: error.message };
  }
}

