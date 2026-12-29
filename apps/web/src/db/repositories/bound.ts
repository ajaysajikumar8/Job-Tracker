import { receiveClip } from "../../clips/receive";
import { backupFolder } from "../../data-dir";
import { parseEnv } from "../../env";
import { getDb } from "../client";
import { runnableSources, type ScraperSettings } from "../validation";
import {
  aiResultsVisible,
  describeAiConfig,
  getAiConfig,
  resetAiField,
  saveAiOverrides,
  saveByokApiKey,
  setAllowCloudPii,
} from "./ai-config";
import {
  changeStage,
  closeAsNoResponse,
  listStageHistory,
  recordFollowUp,
  setRecruiter,
} from "./applications";
import {
  acceptBacklogItem,
  acceptBacklogItems,
  countBacklog,
  findDuplicateGroups,
  getBacklogItem,
  keepBoth,
  listBacklog,
  rejectBacklogItems,
  updateTrackedFromItem,
} from "./backlog";
import { getBackupTask, getRestoreTask, requestBackup, requestRestore } from "./backups";
import { dismissReminder, getDashboard } from "./dashboard";
import { setEligibilityOverride } from "./eligibility";
import {
  confirmReembed,
  embedMissing,
  getEmbeddingStatus,
  reconcileEmbeddings,
  retryEmbedding,
  retryJobFit,
} from "./embeddings";
import { getJobFitStatus, isProfileThin, isWorkingOnJob } from "./fit";
import {
  createJob,
  deleteJob,
  describeJobDeletion,
  getJob,
  getJobChain,
  listJobHistory,
  listJobs,
  listOrganizations,
  repostJob,
  updateJob,
} from "./jobs";
import { listLookups } from "./lookups";
import { getJobPreparedness, listPreparedness, setJobSyllabus } from "./preparedness";
import {
  addProfileSkill,
  getProfile,
  listSkillSuggestions,
  removeFocusSkill,
  saveProfileAndRequestRecompute,
} from "./profile";
import { getResumeInfo, removeResume, saveResume } from "./resume";
import { getUndoableRevision, reviseTopics, setTopicDone, undoLatestRevision } from "./revision";
import { getScrapeTasks, heldUntil, requestManualScrape, requestScrape } from "./scraper";
import {
  confirmRecoveryKey,
  createClipToken,
  getClipTokenCreatedAt,
  getScheduledBackup,
  getScraperRun,
  getScraperSettings,
  isRecoveryKeyConfirmed,
  revokeClipToken,
  setScraperSettings,
} from "./settings";
/**
 * Repository functions bound to the app's database, for pages and Server Actions. They may not
 * import `db/client` (Biome), so this is the one place that does. It exposes functions, never `db`.
 */
import {
  dismissResumeSuggestions,
  getJobSkillStatus,
  getResumeSkillStatus,
  getSkillGap,
  requestResumeParse,
  requestSkillExtraction,
} from "./skills";
import {
  addSyllabusNode,
  deleteSyllabusNode,
  forkTemplate,
  listSyllabusNodes,
  moveSyllabusNode,
  shiftSyllabusNode,
  updateSyllabusNode,
} from "./syllabus";

export const loadProfile = async () => getProfile((await getDb()).db);
export const storeProfile = async (data: Parameters<typeof saveProfileAndRequestRecompute>[1]) =>
  saveProfileAndRequestRecompute((await getDb()).db, data);
export const storeProfileSkill = async (skill: string) =>
  addProfileSkill((await getDb()).db, skill);
export const storeFocusSkillRemoval = async (skill: string) =>
  removeFocusSkill((await getDb()).db, skill);
export const loadSkillGap = async () => getSkillGap((await getDb()).db);
export const loadSkillSuggestions = async () => listSkillSuggestions((await getDb()).db);
export const loadLookups = async () => listLookups((await getDb()).db);
export const loadKeyConfirmed = async () => isRecoveryKeyConfirmed((await getDb()).db);
export const storeKeyConfirmed = async () => confirmRecoveryKey((await getDb()).db);
export const storeResume = async (resume: Parameters<typeof saveResume>[1]) =>
  saveResume((await getDb()).db, resume);
export const deleteResume = async () => removeResume((await getDb()).db);
export const loadResumeInfo = async () => getResumeInfo((await getDb()).db);
export const loadJob = async (id: string) => getJob((await getDb()).db, id);
export const loadJobs = async (sector: Parameters<typeof listJobs>[1]) =>
  listJobs((await getDb()).db, sector);
export const loadOrganizations = async () => listOrganizations((await getDb()).db);
export const loadJobDeletion = async (id: string) => describeJobDeletion((await getDb()).db, id);
export const storeNewJob = async (data: Parameters<typeof createJob>[1]) =>
  createJob((await getDb()).db, data);
export const storeJobEdit = async (id: string, data: Parameters<typeof updateJob>[2]) =>
  updateJob((await getDb()).db, id, data);
export const removeJob = async (id: string) => deleteJob((await getDb()).db, id);
export const storeOverride = async (
  applicationId: string,
  input: Parameters<typeof setEligibilityOverride>[2],
) => setEligibilityOverride((await getDb()).db, applicationId, input);
export const loadJobHistory = async (id: string) => listJobHistory((await getDb()).db, id);
export const storeStageChange = async (
  applicationId: string,
  change: Parameters<typeof changeStage>[2],
) => changeStage((await getDb()).db, applicationId, change);
export const loadStageHistory = async (applicationId: string) =>
  listStageHistory((await getDb()).db, applicationId);
/** `undefined` leaves the backup reminder out (the demo has no backups). */
export const loadDashboard = async (lastBackupAt?: number | null) =>
  getDashboard((await getDb()).db, new Date(), { lastBackupAt, backupFolder: backupFolder() });
export const loadScheduledBackup = async () => getScheduledBackup((await getDb()).db);
export const storeDismissal = async (input: Parameters<typeof dismissReminder>[1]) =>
  dismissReminder((await getDb()).db, input);
export const storeRecruiter = async (
  applicationId: string,
  data: Parameters<typeof setRecruiter>[2],
) => setRecruiter((await getDb()).db, applicationId, data);
export const storeFollowUp = async (
  applicationId: string,
  data: Parameters<typeof recordFollowUp>[2],
) => recordFollowUp((await getDb()).db, applicationId, data);
export const closeStale = async (applicationIds: string[]) =>
  closeAsNoResponse((await getDb()).db, applicationIds);
export const loadJobChain = async (id: string) => getJobChain((await getDb()).db, id);
export const storeRepost = async (id: string) => repostJob((await getDb()).db, id);
export const loadBackupTask = async () => getBackupTask((await getDb()).db);
export const startBackup = async () => requestBackup((await getDb()).db);
export const loadRestoreTask = async () => getRestoreTask((await getDb()).db);
export const startRestore = async (payload: Parameters<typeof requestRestore>[1]) =>
  requestRestore((await getDb()).db, payload);
export const loadAiConfigView = async () => describeAiConfig((await getDb()).db);
export const loadAiConfig = async () => getAiConfig((await getDb()).db);
/** What the resume's skills look like on the profile page, or null with AI off (no AI is shown then). */
export const loadResumeSkills = async () => {
  const { db } = await getDb();
  return (await getAiConfig(db)).mode === "none" ? null : getResumeSkillStatus(db);
};
/** A private job's skills, with no waiting or failed notice when AI is off. */
export const loadJobSkills = async (jobId: string) => {
  const { db } = await getDb();
  const status = await getJobSkillStatus(db, jobId);
  return status && !(await aiResultsVisible(db)) ? { ...status, task: null, reason: null } : status;
};
/** A private job's fit, or null when AI is off or the job never has one. */
export const loadJobFit = async (jobId: string) => {
  const { db } = await getDb();
  return (await aiResultsVisible(db)) ? ((await getJobFitStatus(db, jobId)) ?? null) : null;
};
export const loadWorkingOnJob = async (jobId: string) => isWorkingOnJob((await getDb()).db, jobId);
/** True when AI is on and the profile has no resume text, so scores are rough. */
export const loadThinProfile = async () => {
  const { db } = await getDb();
  return (await getAiConfig(db)).mode !== "none" && (await isProfileThin(db));
};
export const retryFit = async (jobId: string) => retryJobFit((await getDb()).db, jobId);
export const retryJobSkills = async (jobId: string) =>
  requestSkillExtraction((await getDb()).db, jobId);
export const dismissResumeSkills = async () => dismissResumeSuggestions((await getDb()).db);
export const retryResumeSkills = async () => requestResumeParse((await getDb()).db);
export const storeAiOverrides = async (patch: Parameters<typeof saveAiOverrides>[1]) =>
  saveAiOverrides((await getDb()).db, patch);
export const storeByokApiKey = async (key: string) => saveByokApiKey((await getDb()).db, key);
export const removeAiField = async (field: Parameters<typeof resetAiField>[1]) =>
  resetAiField((await getDb()).db, field);
export const storeCloudConsent = async (allowed: boolean) =>
  setAllowCloudPii((await getDb()).db, allowed);
export const loadEmbeddingStatus = async () => getEmbeddingStatus((await getDb()).db);
export const syncEmbeddings = async () => reconcileEmbeddings((await getDb()).db);
export const startReembed = async () => confirmReembed((await getDb()).db);
export const startEmbedMissing = async () => embedMissing((await getDb()).db);
export const startEmbeddingRetry = async () => retryEmbedding((await getDb()).db);
export const loadBacklog = async () => listBacklog((await getDb()).db);
export const loadBacklogCount = async () => countBacklog((await getDb()).db);
export const loadBacklogItem = async (id: string) => getBacklogItem((await getDb()).db, id);
export const storeBacklogAccepts = async (ids: string[]) =>
  acceptBacklogItems((await getDb()).db, ids);
export const storeBacklogAccept = async (
  id: string,
  data: Parameters<typeof acceptBacklogItem>[2],
) => acceptBacklogItem((await getDb()).db, id, data);
export const storeBacklogRejects = async (ids: string[]) =>
  rejectBacklogItems((await getDb()).db, ids);
export const loadDuplicateGroups = async () => findDuplicateGroups((await getDb()).db);
export const storeKeepBoth = async (pairs: Parameters<typeof keepBoth>[1]) =>
  keepBoth((await getDb()).db, pairs);
export const storeTrackedUpdate = async (shown: Parameters<typeof updateTrackedFromItem>[1]) =>
  updateTrackedFromItem((await getDb()).db, shown);

export const loadClipTokenCreatedAt = async () => getClipTokenCreatedAt((await getDb()).db);
export const storeClipToken = async () => createClipToken((await getDb()).db);
export const removeClipToken = async () => revokeClipToken((await getDb()).db);

export const handleClipRequest = async (request: Request) =>
  receiveClip((await getDb()).db, request);
export const loadScraper = async () => {
  const { db } = await getDb();
  const [settings, latest] = await Promise.all([getScraperSettings(db), getScrapeTasks(db)]);
  const now = Date.now();
  const runs = await Promise.all(
    (settings?.sources ?? []).map(async (source) => {
      const last = await getScraperRun(db, source);
      return { source, last, held: heldUntil(last, now, ignoresHold()) };
    }),
  );
  const runnable = settings ? runnableSources(settings) : [];
  const able = runs.filter(({ source }) => runnable.includes(source));
  const holds = able.flatMap(({ held }) => held ?? []);
  // A run can still start while any one source is free; it is held only when every source is.
  const heldUntilAll = able.length > 0 && holds.length === able.length ? Math.min(...holds) : null;
  return { settings, runs, latest, heldUntil: heldUntilAll };
};
const ignoresHold = () => parseEnv(process.env).SCRAPER_IGNORE_HOLD === true;
export const startScrape = async () => requestManualScrape((await getDb()).db, ignoresHold());
/** Saves the switch and keywords, and queues a run at once if one is due. */
export const storeScraper = async (settings: ScraperSettings) => {
  const { db } = await getDb();
  await setScraperSettings(db, settings);
  return requestScrape(db);
};

export const loadSyllabus = async () => listSyllabusNodes((await getDb()).db);
export const storeSyllabusNode = async (
  parentId: string | null,
  data: Parameters<typeof addSyllabusNode>[2],
) => addSyllabusNode((await getDb()).db, parentId, data);
export const storeSyllabusEdit = async (
  id: string,
  data: Parameters<typeof updateSyllabusNode>[2],
) => updateSyllabusNode((await getDb()).db, id, data);
export const storeSyllabusShift = async (id: string, direction: "up" | "down") =>
  shiftSyllabusNode((await getDb()).db, id, direction);
export const storeSyllabusMove = async (id: string, newParentId: string | null) =>
  moveSyllabusNode((await getDb()).db, id, newParentId);
export const storeTemplateFork = async (template: Parameters<typeof forkTemplate>[1]) =>
  forkTemplate((await getDb()).db, template);
export const removeSyllabusNode = async (id: string) => deleteSyllabusNode((await getDb()).db, id);
export const storeTick = async (id: string, done: boolean) =>
  setTopicDone((await getDb()).db, id, done);
export const storeRevision = async (id: string) => reviseTopics((await getDb()).db, id);
export const storeUndoRevision = async () => undoLatestRevision((await getDb()).db);
export const loadUndoableRevision = async () => getUndoableRevision((await getDb()).db);
export const loadPreparedness = async () => listPreparedness((await getDb()).db);
export const loadJobPreparedness = async (jobId: string) =>
  getJobPreparedness((await getDb()).db, jobId);
export const storeJobSyllabus = async (jobId: string, subjectId: string | null) =>
  setJobSyllabus((await getDb()).db, jobId, subjectId);
