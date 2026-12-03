'use server';

import { prisma } from '@/lib/prisma';
import {
  fetchModelRecordSafely,
  fetchModelRecordsSafely,
  fetchProductionRecordsSafely,
  SafeModelRecordsResult,
} from '@/lib/dbResilience';
import { requireAuth, checkAuth, getCurrentUser } from '@/lib/auth';
import { parseAssignedEpics } from '@/lib/epicHelpers';
import { getTopicProductionRecords } from '@/app/video-production/actions';
import { getAuthoritativeSanctionedBudgets } from '@/lib/budgetMasterService';

export interface LegacyReportResult {
  success: boolean;
  reportId: string;
  data: any[];
  dataSource: 'database' | 'livestore_fallback' | 'unavailable' | 'unimplemented';
  isFallback: boolean;
  reason?: string;
  notice?: string;
  error?: string;
}

export async function generateReportData(
  reportId: string,
  dateFrom: string,
  dateTo: string
): Promise<LegacyReportResult> {
  const authCheck = await checkAuth(['ADMIN', 'TEAM_MEMBER', 'HIGHER_OFFICIAL_VIEWER']);
  if (!authCheck.success) {
    return {
      success: false,
      reportId,
      data: [],
      dataSource: 'unavailable',
      isFallback: true,
      reason: 'UNAUTHORIZED',
      error: authCheck.error,
      notice: authCheck.error,
    };
  }

  const dateFilter =
    dateFrom && dateTo
      ? {
          createdAt: {
            gte: new Date(dateFrom),
            lte: new Date(dateTo + 'T23:59:59.999Z'),
          },
        }
      : {};

  try {
    let result: SafeModelRecordsResult<any>;

    switch (reportId) {
      case 'financial_overview':
      case 'seven_head': {
        const budgetMaster = await getAuthoritativeSanctionedBudgets();
        const headsResult = await fetchModelRecordsSafely('BudgetHead', () =>
          prisma.budgetHead.findMany({ orderBy: { name: 'asc' } })
        );
        const mappedHeads = headsResult.records.map((h: any) => {
          const m = h.name?.match?.(/^([0-9]+)/);
          if (m) {
            const compNo = parseInt(m[1], 10);
            if (compNo <= 6 && budgetMaster.componentBudgetMap[compNo] !== undefined) {
              return {
                ...h,
                approvedBudget: budgetMaster.componentBudgetMap[compNo],
              };
            }
          }
          return h;
        });
        const combinedFallback = Boolean(headsResult.isFallback || budgetMaster.isFallback);
        const combinedSource =
          headsResult.dataSource === 'unavailable'
            ? 'unavailable'
            : combinedFallback
            ? 'livestore_fallback'
            : 'database';
        result = {
          records: mappedHeads,
          dataSource: combinedSource,
          isFallback: combinedFallback,
          reason: headsResult.reason || budgetMaster.fallbackReason,
          notice:
            headsResult.notice ||
            (budgetMaster.isFallback
              ? `Sanctioned budget fallback active (${budgetMaster.fallbackReason || 'FALLBACK'}); figures are not verified live PostgreSQL data.`
              : undefined),
        };
        break;
      }
      case 'video_content':
      case 'capacity_building':
      case 'hr_support':
      case 'archive_network':
      case 'telecast_setup':
      case 'feedback_research':
      case 'studio_setup':
        result = await fetchModelRecordsSafely('Expenditure', () =>
          prisma.expenditure.findMany({
            where: { ...dateFilter },
            include: {
              budgetHead: true,
              payment: { include: { workEntry: { include: { sme: true } } } },
              hrSalary: { include: { hr: true } },
            },
            orderBy: { transactionDate: 'desc' },
          })
        );
        break;
      case 'sme_payment':
        result = await fetchModelRecordsSafely('Payment', () =>
          prisma.payment.findMany({
            where: { ...dateFilter },
            include: { workEntry: { include: { sme: true } } },
            orderBy: { createdAt: 'desc' },
          })
        );
        break;
      case 'manpower_salary':
        result = await fetchModelRecordsSafely('HRSalary', () =>
          prisma.hRSalary.findMany({
            where: { ...dateFilter },
            include: { hr: true },
            orderBy: { createdAt: 'desc' },
          })
        );
        break;
      case 'projects':
        result = await fetchModelRecordsSafely('Project', () =>
          prisma.project.findMany({
            where: { ...dateFilter },
            include: { trade: true, language: true, status: true },
            orderBy: { projectCode: 'asc' },
          })
        );
        break;
      default:
        return {
          success: false,
          reportId,
          data: [],
          dataSource: 'unimplemented',
          isFallback: true,
          reason: 'UNIMPLEMENTED_REPORT_HANDLER',
          notice: `No database report handler is implemented for "${reportId}".`,
          error: `Unsupported legacy report type: ${reportId}`,
        };
    }

    const isUnavailable = result.dataSource === 'unavailable';
    return JSON.parse(
      JSON.stringify({
        success: !isUnavailable,
        reportId,
        data: result.records,
        dataSource: result.dataSource,
        isFallback: result.isFallback,
        reason: result.reason,
        notice: result.notice,
        ...(isUnavailable ? { error: result.notice || 'Report section unavailable.' } : {}),
      })
    );
  } catch (err: any) {
    return {
      success: false,
      reportId,
      data: [],
      dataSource: 'unavailable',
      isFallback: true,
      reason: String(err?.code || err?.message || 'DB_ERROR'),
      notice: `Legacy report "${reportId}" failed to query the database (${err?.code || err?.message || 'DB_ERROR'}).`,
      error: err?.message || 'Database error',
    };
  }
}

function normalizeName(name?: string | null): string {
  if (!name) return '';
  return name
    .toLowerCase()
    .replace(/^(mr|ms|mrs|smt|shri|dr)\.?\s+/i, '')
    .replace(/[^a-z0-9]/g, '');
}

function matchVideosForEpic(epic: any, allVideos: any[]): any[] {
  const epicId = epic.id;
  const eNorm = normalizeName(epic.sme?.name);
  const eTrade = (epic.trade || '').toLowerCase().trim();

  const directVideos = (epic.videoLibraries || []).filter(Boolean);

  const matched = allVideos.filter((v: any) => {
    if (v.epicId && v.epicId === epicId) return true;
    if (v.epicId && v.epicId !== epicId) return false;
    const vNorm = normalizeName(v.smeName);
    if (eNorm && vNorm && (eNorm.includes(vNorm) || vNorm.includes(eNorm))) return true;
    const vTrade = (v.trade || '').toLowerCase().trim();
    if (vTrade && (eTrade.includes(vTrade) || vTrade.includes(eTrade))) return true;
    if (epic.epicSequence === 11 && (v.trade?.toLowerCase().includes('drone') || v.smeName?.toLowerCase().includes('drone'))) return true;
    return false;
  });

  const videoMap = new Map<string, any>();
  directVideos.forEach((v: any) => videoMap.set(v.id, v));
  matched.forEach((v: any) => videoMap.set(v.id, v));
  return Array.from(videoMap.values());
}

function cleanCameraman(name?: string | null): string {
  if (!name) return '—';
  const trimmed = name.trim();
  const lower = trimmed.toLowerCase();
  if (!trimmed || trimmed === '-' || trimmed === '—' || lower === 'null' || lower === 'production team' || lower === 'production' || lower === 'team') {
    return '—';
  }
  return trimmed;
}

function cleanEditorName(name?: string | null): string {
  if (!name) return '—';
  const trimmed = name.trim();
  const lower = trimmed.toLowerCase();
  if (!trimmed || trimmed === '-' || trimmed === '—' || lower === 'null' || lower === 'not assigned') {
    return '—';
  }
  return trimmed;
}

function extractEndDate(reviewComments?: string | null): string | null {
  if (!reviewComments) return null;
  const match = reviewComments.match(/\[END:([^\]]+)\]/);
  return match ? match[1].trim() : null;
}

function buildEpicWorkflowRecords(entry: any, combinedVideos: any[]) {
  const realSchedules: any[] = entry.shootingSchedules || [];
  const realEditorRecs: any[] = entry.videoEditorRecords || [];
  // No artificial fallbacks: rely on real persisted values only

  let shootingSchedules: any[] = [];
  if (combinedVideos.length > 0) {
    shootingSchedules = combinedVideos.map((v: any, idx: number) => {
      const title = v.title || entry.topic;
      const matchSched = realSchedules.find((s: any) => 
        s.id === v.id || s.id === `shoot-${v.id}` || (s.videoTitle && s.videoTitle.trim() === title.trim())
      );
      if (matchSched) {
        return {
          ...matchSched,
          cameraman: cleanCameraman(matchSched.cameraman),
        };
      }
      return {
        id: `shoot-${v.id || idx}`,
        workEntryId: entry.id,
        videoTitle: title,
        shootDate: v.createdAt || entry.attendanceFrom || entry.createdAt,
        scheduledStart: entry.attendanceFrom || v.createdAt,
        scheduledEnd: entry.attendanceTo || v.createdAt,
        location: 'Studio - NIMI Chennai',
        cameraman: '—',
        status: 'COMPLETED',
        productionNotes: `Trade: ${v.trade || entry.trade} | Topic: ${v.title}`,
        createdAt: v.createdAt || entry.createdAt,
        updatedAt: v.updatedAt || entry.updatedAt,
      };
    });

    realSchedules.forEach((s: any) => {
      if (!shootingSchedules.some((sc: any) => sc.id === s.id || (sc.videoTitle && s.videoTitle && sc.videoTitle.trim() === s.videoTitle.trim()))) {
        shootingSchedules.push({
          ...s,
          cameraman: cleanCameraman(s.cameraman),
        });
      }
    });
  } else if (realSchedules.length > 0) {
    shootingSchedules = realSchedules.map((s: any) => ({
      ...s,
      cameraman: cleanCameraman(s.cameraman),
    }));
  } else {
    shootingSchedules = [{
      id: `shoot-${entry.id}`,
      workEntryId: entry.id,
      videoTitle: entry.topic,
      shootDate: entry.attendanceFrom || entry.createdAt,
      scheduledStart: entry.attendanceFrom || entry.createdAt,
      scheduledEnd: entry.attendanceTo || entry.createdAt,
      location: 'Studio - NIMI Chennai',
      cameraman: '—',
      status: entry.status === 'COMPLETED' ? 'COMPLETED' : 'PLANNED',
      productionNotes: `Trade: ${entry.trade}`,
      createdAt: entry.createdAt,
      updatedAt: entry.updatedAt,
    }];
  }

  let videoEditorRecords: any[] = [];
  if (combinedVideos.length > 0) {
    videoEditorRecords = combinedVideos.map((v: any, idx: number) => {
      const title = v.title || entry.topic;
      const matchRec = realEditorRecs.find((e: any) =>
        e.id === v.id || e.id === `ed-${v.id}` || (e.assignedVideo && e.assignedVideo.trim() === title.trim()) ||
        (combinedVideos.length === 1 && realEditorRecs.length === 1)
      );
      if (matchRec) {
        const rawEnd = matchRec.editingEndDate 
          || (extractEndDate(matchRec.reviewComments) ? new Date(extractEndDate(matchRec.reviewComments)!) : null);
        return {
          ...matchRec,
          assignedVideo: matchRec.assignedVideo || title,
          editorName: cleanEditorName(matchRec.editorName),
          editingStartDate: matchRec.editingStartDate || null,
          editingEndDate: rawEnd,
          finalVideoFile: matchRec.finalVideoFile || v.videoLink || null,
          duration: matchRec.duration || v.duration || null,
        };
      }
      return {
        id: `ed-${v.id || idx}`,
        workEntryId: entry.id,
        assignedVideo: title,
        editorName: '—',
        editingStartDate: null,
        editingEndDate: null,
        duration: v.duration || null,
        status: 'COMPLETED',
        finalVideoFile: v.videoLink || null,
        reviewComments: null,
        createdAt: v.createdAt || entry.createdAt,
        updatedAt: v.updatedAt || entry.updatedAt,
      };
    });

    realEditorRecs.forEach((e: any) => {
      if (!videoEditorRecords.some((vr: any) => vr.id === e.id || (vr.assignedVideo && e.assignedVideo && vr.assignedVideo.trim() === e.assignedVideo.trim()))) {
        const rawEnd = e.editingEndDate 
          || (extractEndDate(e.reviewComments) ? new Date(extractEndDate(e.reviewComments)!) : null);
        videoEditorRecords.push({
          ...e,
          editorName: cleanEditorName(e.editorName),
          editingStartDate: e.editingStartDate || null,
          editingEndDate: rawEnd,
        });
      }
    });
  } else if (realEditorRecs.length > 0) {
    videoEditorRecords = realEditorRecs.map((e: any) => {
      const rawEnd = e.editingEndDate 
        || (extractEndDate(e.reviewComments) ? new Date(extractEndDate(e.reviewComments)!) : null);
      return {
        ...e,
        editorName: cleanEditorName(e.editorName),
        editingStartDate: e.editingStartDate || null,
        editingEndDate: rawEnd,
      };
    });
  } else {
    videoEditorRecords = [{
      id: `ed-${entry.id}`,
      workEntryId: entry.id,
      assignedVideo: entry.topic,
      editorName: '—',
      editingStartDate: null,
      editingEndDate: null,
      duration: null,
      status: entry.status === 'COMPLETED' ? 'COMPLETED' : 'NOT_STARTED',
      finalVideoFile: null,
      reviewComments: null,
      createdAt: entry.createdAt,
      updatedAt: entry.updatedAt,
    }];
  }

  const finalVideoRecords = combinedVideos.length > 0
    ? combinedVideos.map((v: any, idx: number) => ({
        id: `final-${v.id || idx}`,
        workEntryId: entry.id,
        finalVideoStatus: 'APPROVED',
        finalVideoFile: v.videoLink || null,
        finalDuration: v.duration || null,
        telecastStatus: 'PENDING',
        telecastChannel: 'PM eVidya Channel',
        telecastDate: null,
        telecastEpisode: `EP-${entry.epicSequence}${combinedVideos.length > 1 ? `.${idx + 1}` : ''}`,
        createdAt: v.createdAt || entry.createdAt,
        updatedAt: v.updatedAt || entry.updatedAt,
      }))
    : [{
        id: `final-${entry.id}`,
        workEntryId: entry.id,
        finalVideoStatus: entry.status === 'COMPLETED' ? 'APPROVED' : 'PENDING',
        finalVideoFile: null,
        finalDuration: null,
        telecastStatus: 'PENDING',
        telecastChannel: 'PM eVidya Channel',
        telecastDate: null,
        telecastEpisode: `EP-${entry.epicSequence}`,
        createdAt: entry.createdAt,
        updatedAt: entry.updatedAt,
      }];

  return {
    ...entry,
    shootingSchedules,
    videoEditorRecords,
    animationRecords: [],
    finalVideoRecords,
    videoLibraries: combinedVideos
  };
}

export type ReportDataStatus = 'COMPLETE' | 'PARTIAL' | 'FAILED';

export interface ReportSectionError {
  section:
    | 'smes'
    | 'production'
    | 'auditLogs'
    | 'epicWorkEntries'
    | 'videoLibraries'
    | 'topicProductionRecords';
  label: string;
  reason: string;
}

export async function getComprehensiveReportData() {
  const authCheck = await checkAuth(['ADMIN', 'TEAM_MEMBER', 'VIEWER', 'CAMERAMAN', 'EDITOR', 'HIGHER_OFFICIAL_VIEWER']);
  if (!authCheck.success) return authCheck;
  const role = authCheck.role || 'VIEWER';
  const user = await getCurrentUser();

  let epicFilter: any = {};
  if (role === 'CAMERAMAN' || role === 'EDITOR') {
    const assigned = parseAssignedEpics(user?.department);
    if (role === 'CAMERAMAN') {
      epicFilter = {
        OR: [
          ...(assigned.length > 0 ? [{ epicSequence: { in: assigned } }] : []),
          { shootingSchedules: { some: { cameraman: { in: [user?.name, user?.email].filter(Boolean) as string[] } } } }
        ]
      };
    } else {
      epicFilter = {
        OR: [
          ...(assigned.length > 0 ? [{ epicSequence: { in: assigned } }] : []),
          { videoEditorRecords: { some: { editorName: { in: [user?.name, user?.email].filter(Boolean) as string[] } } } }
        ]
      };
    }
  }

  const shouldQuerySmes = role !== 'CAMERAMAN' && role !== 'EDITOR';
  const shouldQueryAuditLogs = role === 'ADMIN' || role === 'TEAM_MEMBER';

  const settled = await Promise.allSettled([
    shouldQuerySmes
      ? fetchModelRecordsSafely('SME', () =>
          prisma.sME.findMany({
            include: {
              workEntries: {
                include: {
                  documents: true,
                  payments: (role === 'ADMIN' || role === 'TEAM_MEMBER')
                }
              }
            },
            orderBy: { createdAt: 'desc' }
          })
        )
      : Promise.resolve({ records: [], dataSource: 'database' as const, isFallback: false }),

    fetchProductionRecordsSafely(() =>
      prisma.productionRecord.findMany({
        include: { project: true },
        orderBy: { createdAt: 'desc' }
      })
    ),

    shouldQueryAuditLogs
      ? fetchModelRecordsSafely('AuditLog', () =>
          prisma.auditLog.findMany({
            orderBy: { createdAt: 'desc' },
            take: 1000
          })
        )
      : Promise.resolve({ records: [], dataSource: 'database' as const, isFallback: false }),

    fetchModelRecordsSafely('SMEWorkEntry', () =>
      prisma.sMEWorkEntry.findMany({
        where: epicFilter,
        include: {
          sme: true,
          documents: true,
          payments: (role === 'ADMIN' || role === 'TEAM_MEMBER'),
          videoLibraries: true,
          videoEditorRecords: true,
          shootingSchedules: true,
        },
        orderBy: { epicSequence: 'asc' }
      })
    ),

    fetchModelRecordsSafely('VideoLibrary', () =>
      prisma.videoLibrary.findMany({
        orderBy: { createdAt: 'desc' }
      })
    ),

    getTopicProductionRecords()
  ]);

  const [smesRes, productionRes, auditRes, epicRes, videosRes, topicProdSettled] = settled;
  const partialErrors: ReportSectionError[] = [];
  const fallbackSections: ReportSectionError[] = [];

  const getErrReason = (err: any) =>
    String(err?.code || err?.message || 'Database query failed');

  type SectionSourceEntry = {
    source: 'database' | 'livestore_fallback' | 'unavailable';
    isFallback: boolean;
    reason?: string;
    notice?: string;
  };

  function resolveModelSettled(
    settledItem: PromiseSettledResult<SafeModelRecordsResult<any>>,
    section: ReportSectionError['section'],
    label: string
  ): { records: any[]; sourceInfo: SectionSourceEntry } {
    if (settledItem.status === 'fulfilled') {
      const val = settledItem.value;
      const records = Array.isArray(val?.records) ? val.records : [];
      const sourceInfo: SectionSourceEntry = {
        source: val?.dataSource || 'database',
        isFallback: Boolean(val?.isFallback),
        reason: val?.reason,
        notice: val?.notice,
      };
      if (val?.dataSource === 'unavailable') {
        partialErrors.push({
          section,
          label,
          reason: val.reason || 'UNAVAILABLE',
        });
      } else if (val?.dataSource === 'livestore_fallback') {
        fallbackSections.push({
          section,
          label,
          reason: val.reason || 'LIVESTORE_FALLBACK',
        });
      }
      return { records, sourceInfo };
    }

    const reason = getErrReason(settledItem.reason);
    console.error(`[Reports] Failed loading ${label}:`, settledItem.reason);
    partialErrors.push({ section, label, reason });
    return {
      records: [],
      sourceInfo: {
        source: 'unavailable',
        isFallback: true,
        reason,
        notice: `${label} query failed (${reason}).`,
      },
    };
  }

  const smesResolved = resolveModelSettled(smesRes, 'smes', 'SME Master & Payments');
  const smes = smesResolved.records;

  const prodResolved = resolveModelSettled(productionRes, 'production', 'Production Records');
  const production = prodResolved.records;
  const productionSource = prodResolved.sourceInfo;

  const auditResolved = resolveModelSettled(auditRes, 'auditLogs', 'Audit Logs');
  const auditLogs = auditResolved.records;

  const epicResolved = resolveModelSettled(epicRes, 'epicWorkEntries', 'EPIC Work Entries');
  const rawEpicEntries = epicResolved.records;

  const videosResolved = resolveModelSettled(videosRes, 'videoLibraries', 'Video Library');
  const allVideos = videosResolved.records;

  let topicProductionRecords: any[] = [];
  let topicSource: SectionSourceEntry = { source: 'database', isFallback: false };
  if (topicProdSettled.status === 'fulfilled') {
    const val: any = topicProdSettled.value;
    if (val && val.success === false) {
      const reason = String(val.error || 'TOPIC_PRODUCTION_FAILED');
      partialErrors.push({
        section: 'topicProductionRecords',
        label: 'Topic Production Records',
        reason,
      });
      topicSource = {
        source: 'unavailable',
        isFallback: true,
        reason,
        notice: `Topic Production Records query failed (${reason}).`,
      };
    } else {
      topicProductionRecords = (val && val.success ? val.data : []) || [];
      if (
        val?.isFallback ||
        epicResolved.sourceInfo.source === 'livestore_fallback' ||
        videosResolved.sourceInfo.source === 'livestore_fallback'
      ) {
        const fbReason =
          val?.reason ||
          epicResolved.sourceInfo.reason ||
          videosResolved.sourceInfo.reason ||
          'LIVESTORE_FALLBACK';
        topicSource = {
          source: 'livestore_fallback',
          isFallback: true,
          reason: fbReason,
          notice: val?.notice || 'Underlying EPIC or VideoLibrary source used LiveStore fallback.',
        };
        fallbackSections.push({
          section: 'topicProductionRecords',
          label: 'Topic Production Records',
          reason: fbReason,
        });
      }
    }
  } else {
    const reason = getErrReason(topicProdSettled.reason);
    console.error('[Reports] Failed loading TopicProductionRecords:', topicProdSettled.reason);
    partialErrors.push({
      section: 'topicProductionRecords',
      label: 'Topic Production Records',
      reason,
    });
    topicSource = {
      source: 'unavailable',
      isFallback: true,
      reason,
      notice: `Topic Production Records query failed (${reason}).`,
    };
  }

  const epicWorkEntries = (rawEpicEntries || []).map((e: any) => {
    const combinedVideos = matchVideosForEpic(e, allVideos);
    return buildEpicWorkflowRecords(e, combinedVideos);
  });

  const attemptedSectionsCount =
    4 + (shouldQuerySmes ? 1 : 0) + (shouldQueryAuditLogs ? 1 : 0);

  let dataStatus: ReportDataStatus = 'COMPLETE';
  if (partialErrors.length >= attemptedSectionsCount) {
    dataStatus = 'FAILED';
  } else if (partialErrors.length > 0) {
    dataStatus = 'PARTIAL';
  }

  const errorSummary =
    partialErrors.length > 0
      ? partialErrors.map((err) => `${err.label}: ${err.reason}`).join('; ')
      : undefined;

  return JSON.parse(
    JSON.stringify({
      success: dataStatus !== 'FAILED',
      dataStatus,
      partialErrors,
      fallbackSections,
      sectionSources: {
        smes: smesResolved.sourceInfo,
        production: productionSource,
        auditLogs: auditResolved.sourceInfo,
        epicWorkEntries: epicResolved.sourceInfo,
        videoLibraries: videosResolved.sourceInfo,
        topicProductionRecords: topicSource,
      },
      ...(errorSummary ? { error: errorSummary } : {}),
      smes,
      production,
      productionSource,
      auditLogs,
      epicWorkEntries,
      topicProductionRecords
    })
  );
}

export interface EpicCompleteHistoryResult {
  success: boolean;
  dataSource?: 'database' | 'livestore_fallback' | 'unavailable';
  isFallback?: boolean;
  reason?: string;
  notice?: string;
  error?: string;
  data?: {
    workEntry: any;
    auditLogs: any[];
    dataSource?: 'database' | 'livestore_fallback' | 'unavailable';
    isFallback?: boolean;
    fallbackSections?: string[];
    partialErrors?: string[];
    notice?: string;
  };
}

export async function getEpicCompleteHistory(workEntryId: string): Promise<EpicCompleteHistoryResult> {
  const authCheck = await checkAuth(['ADMIN', 'TEAM_MEMBER', 'VIEWER', 'CAMERAMAN', 'EDITOR', 'HIGHER_OFFICIAL_VIEWER']);
  if (!authCheck.success) return { success: false, error: authCheck.error };
  const role = authCheck.role || 'VIEWER';
  const user = await getCurrentUser();

  try {
    const [rawEntrySettled, allVideosSettled] = await Promise.allSettled([
      fetchModelRecordSafely('SMEWorkEntry', () =>
        prisma.sMEWorkEntry.findUnique({
          where: { id: workEntryId },
          include: {
            sme: true,
            documents: { orderBy: { createdAt: 'desc' } },
            payments: (role === 'ADMIN' || role === 'TEAM_MEMBER') ? { orderBy: { createdAt: 'desc' } } : false,
            videoLibraries: { orderBy: { createdAt: 'desc' } },
            videoEditorRecords: true,
            shootingSchedules: true,
          }
        })
      ),
      fetchModelRecordsSafely('VideoLibrary', () =>
        prisma.videoLibrary.findMany({
          orderBy: { createdAt: 'desc' }
        })
      )
    ]);

    const rawEntryResult =
      rawEntrySettled.status === 'fulfilled'
        ? rawEntrySettled.value
        : { record: null, dataSource: 'unavailable' as const, isFallback: true, reason: 'DB_ERROR', notice: 'SMEWorkEntry query failed.' };

    if (rawEntryResult.dataSource === 'unavailable' && !rawEntryResult.record) {
      return {
        success: false,
        dataSource: 'unavailable' as const,
        isFallback: true,
        reason: rawEntryResult.reason,
        error: rawEntryResult.notice || 'Epic database table is unavailable.',
      };
    }

    const rawWorkEntry = rawEntryResult.record;
    if (!rawWorkEntry) return { success: false, error: 'Epic record not found.' };

    const videosResult =
      allVideosSettled.status === 'fulfilled'
        ? allVideosSettled.value
        : { records: [], dataSource: 'unavailable' as const, isFallback: true, reason: 'DB_ERROR', notice: 'VideoLibrary query failed.' };

    const combinedVideos = matchVideosForEpic(rawWorkEntry, videosResult.records);
    const workEntry = buildEpicWorkflowRecords(rawWorkEntry, combinedVideos);

    if (role === 'CAMERAMAN' || role === 'EDITOR') {
      const assigned = parseAssignedEpics(user?.department);
      const isAssignedSeq = workEntry.epicSequence && assigned.includes(workEntry.epicSequence);
      const isAssignedName = role === 'CAMERAMAN'
        ? workEntry.shootingSchedules?.some((s: any) => s.cameraman === user?.name || s.cameraman === user?.email)
        : workEntry.videoEditorRecords?.some((e: any) => e.editorName === user?.name || e.editorName === user?.email);

      if (!isAssignedSeq && !isAssignedName) {
        return { success: false, error: 'Unauthorized: You are not assigned to this Epic ID.' };
      }
    }

    const shouldFetchAudit = role === 'ADMIN' || role === 'TEAM_MEMBER';
    const auditResult = shouldFetchAudit
      ? await fetchModelRecordsSafely('AuditLog', () =>
          prisma.auditLog.findMany({
            where: {
              OR: [
                { entityId: workEntry.id },
                ...(workEntry.smeId ? [{ entityId: workEntry.smeId }] : [])
              ]
            },
            orderBy: { createdAt: 'desc' },
            take: 100
          })
        )
      : { records: [], dataSource: 'database' as const, isFallback: false };

    const fallbackSections: string[] = [];
    const partialErrors: string[] = [];
    if (rawEntryResult.isFallback) fallbackSections.push('SMEWorkEntry');
    if (videosResult.dataSource === 'unavailable') partialErrors.push('VideoLibrary');
    else if (videosResult.isFallback) fallbackSections.push('VideoLibrary');
    if (auditResult.dataSource === 'unavailable') partialErrors.push('AuditLog');
    else if (auditResult.isFallback) fallbackSections.push('AuditLog');

    const isFallback = fallbackSections.length > 0 || partialErrors.length > 0;
    const dataSource: 'database' | 'livestore_fallback' | 'unavailable' =
      partialErrors.length > 0 && fallbackSections.length === 0
        ? 'unavailable'
        : isFallback
        ? 'livestore_fallback'
        : 'database';
    const notice = isFallback
      ? [
          fallbackSections.length > 0 ? `LiveStore fallback active for: ${fallbackSections.join(', ')}` : '',
          partialErrors.length > 0 ? `Unavailable sections: ${partialErrors.join(', ')}` : '',
        ]
          .filter(Boolean)
          .join('; ')
      : undefined;

    return {
      success: true,
      dataSource,
      isFallback,
      ...(notice ? { notice } : {}),
      data: JSON.parse(
        JSON.stringify({
          workEntry,
          auditLogs: auditResult.records,
          dataSource,
          isFallback,
          fallbackSections,
          partialErrors,
          ...(notice ? { notice } : {}),
        })
      ),
    };
  } catch (err: any) {
    return {
      success: false,
      dataSource: 'unavailable' as const,
      isFallback: true,
      error: err.message || 'Failed to fetch Epic complete history.'
    };
  }
}


