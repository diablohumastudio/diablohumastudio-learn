import type { DocumentSnapshot, Firestore } from 'firebase-admin/firestore';
import type { NextApiRequest, NextApiResponse } from 'next';
import { PROPOSE_DELIVERABLE_PARAM, PROPOSE_STUDENT_PARAM } from '../../../data/deliverable/proposal';
import type { ProposalCriterion } from '../../../data/deliverable/proposal';
import {
  DEFAULT_MAX_SCORE,
  GRADING_GUIDE_DOC_ID,
  PRIVATE_SUBCOLLECTION,
  roundScore,
} from '../../../data/deliverable/types';
import type { GradingGuide, SubmissionPhoto } from '../../../data/deliverable/types';
import {
  DeliverableApiError,
  deliverableRef,
  isTeacher,
  requiredDocId,
  routeErrorOf,
  storedPhotosOf,
  submissionRef,
  verifiedCaller,
} from '../../../lib/deliverableApi';
import { isDriveConfigured, readDriveFile } from '../../../lib/drive';
import { getAdminDb, isFirebaseAdminConfigured } from '../../../lib/firebaseAdmin';
import { isAiConfigured, proposedGrade, transcribedPhoto } from '../../../lib/proposalAi';
import type { ProposedGrade } from '../../../lib/proposalAi';
import { proposalRef, refreshSummaryFile, storePlatformProposal, storeTranscription } from '../../../lib/proposalStore';

/* A teacher asks the platform to propose a score for one student's photos (docs/deliverables.md):
   Claude reads the photos nobody read yet, then grades what was read against the rubric and the
   reference text. The answer goes to `proposals/{uid}`, which only teachers read, and to the
   summary file of the student's folder in Drive. It is never a grade: the review a teacher saves is.
     POST ?deliverable=<id>&uid=<student>   answers { ok: true } once the proposal is stored */

// A submission of twenty photos nobody read yet takes several requests to Claude, one after another.
export const config = { maxDuration: 300 };

/* Photos sent to Claude at the same time: enough to finish a long submission within the route's
   time, few enough to stay clear of the API's rate limits. */
const TRANSCRIPTIONS_AT_ONCE: number = 4;

type Transcriptions = Record<string, string>;

async function requireTeacherCaller(req: NextApiRequest, db: Firestore): Promise<void> {
  const caller = await verifiedCaller(req);
  if (!(await isTeacher(db, caller.uid))) throw new DeliverableApiError('forbidden');
}

async function photoDeliverable(db: Firestore, deliverableId: string): Promise<DocumentSnapshot> {
  const deliverableDoc = await deliverableRef(db, deliverableId).get();
  if (!deliverableDoc.exists) throw new DeliverableApiError('notFound');
  if (deliverableDoc.get('kind') !== 'photos') throw new DeliverableApiError('badRequest');
  return deliverableDoc;
}

async function gradingGuideOf(deliverableDoc: DocumentSnapshot): Promise<GradingGuide> {
  const gradingGuideDoc = await deliverableDoc.ref.collection(PRIVATE_SUBCOLLECTION).doc(GRADING_GUIDE_DOC_ID).get();
  const rubric: unknown = gradingGuideDoc.get('rubric');
  const referenceText: unknown = gradingGuideDoc.get('referenceText');
  return { rubric: typeof rubric === 'string' ? rubric : '', referenceText: typeof referenceText === 'string' ? referenceText : '' };
}

function storedTranscriptionsOf(proposalDoc: DocumentSnapshot): Transcriptions {
  const stored: unknown = proposalDoc.get('transcriptions');
  const transcriptions: Transcriptions = {};
  for (const [photoId, transcription] of Object.entries(typeof stored === 'object' && stored !== null ? stored : {})) {
    if (typeof transcription === 'string' && transcription !== '') transcriptions[photoId] = transcription;
  }
  return transcriptions;
}

/** Has Claude read one photo and keeps the text at once, so a later photo that fails does not
    lose the ones already read. */
async function readPhoto(db: Firestore, deliverableId: string, uid: string, photo: SubmissionPhoto): Promise<[string, string]> {
  const transcription = await transcribedPhoto(await readDriveFile(photo.id));
  await storeTranscription(db, deliverableId, uid, photo.id, transcription.value);
  return [photo.id, transcription.value];
}

/** What was read in every photo of the submission: what the proposal already had, plus the photos
    nobody read yet, which Claude reads now, a few at a time. */
async function completeTranscriptions(db: Firestore, deliverableId: string, uid: string, photos: readonly SubmissionPhoto[]): Promise<Transcriptions> {
  const transcriptions = storedTranscriptionsOf(await proposalRef(db, deliverableId, uid).get());
  const unreadPhotos = photos.filter((photo) => transcriptions[photo.id] === undefined);
  for (let start = 0; start < unreadPhotos.length; start += TRANSCRIPTIONS_AT_ONCE) {
    const readTogether = unreadPhotos.slice(start, start + TRANSCRIPTIONS_AT_ONCE);
    const read = await Promise.all(readTogether.map((photo) => readPhoto(db, deliverableId, uid, photo)));
    for (const [photoId, transcription] of read) transcriptions[photoId] = transcription;
  }
  return transcriptions;
}

/** Whatever Claude answers, the proposal's score stays between zero and the deliverable's maximum. */
function scoreWithin(score: number, maxScore: number): number {
  return roundScore(Math.min(Math.max(score, 0), maxScore));
}

/** The criteria as the proposal keeps them: one the rubric gave no number has a null maximum. */
function criteriaOf(grade: ProposedGrade): ProposalCriterion[] {
  return grade.criteria.map((criterion) => ({
    name: criterion.name,
    score: criterion.score,
    maxScore: criterion.maxScore ?? null,
    reason: criterion.reason,
  }));
}

async function proposeForStudent(req: NextApiRequest, db: Firestore): Promise<void> {
  const deliverableId = requiredDocId(req, PROPOSE_DELIVERABLE_PARAM);
  const uid = requiredDocId(req, PROPOSE_STUDENT_PARAM);
  const deliverableDoc = await photoDeliverable(db, deliverableId);
  const photos = storedPhotosOf(await submissionRef(db, deliverableId, uid).get());
  if (photos.length === 0) throw new DeliverableApiError('noPhotos');
  const maxScore = Number(deliverableDoc.get('maxScore')) || DEFAULT_MAX_SCORE;
  const gradingGuide = await gradingGuideOf(deliverableDoc);
  const transcriptions = await completeTranscriptions(db, deliverableId, uid, photos);
  const grade = await proposedGrade({
    ...gradingGuide,
    maxScore,
    transcriptions: photos.map((photo) => transcriptions[photo.id] ?? ''),
  });
  await storePlatformProposal(db, deliverableId, uid, {
    score: scoreWithin(grade.value.score, maxScore),
    maxScore,
    criteria: criteriaOf(grade.value),
    comment: grade.value.comment.trim(),
    teacherNotes: grade.value.teacherNotes.trim(),
    scoredPhotoIds: photos.map((photo) => photo.id),
    model: grade.model,
  });
  await refreshSummaryFile(db, deliverableDoc, uid);
}

export default async function deliverableProposeRoute(req: NextApiRequest, res: NextApiResponse): Promise<void> {
  try {
    if (req.method !== 'POST') throw new DeliverableApiError('badRequest');
    if (!isFirebaseAdminConfigured() || !isDriveConfigured()) throw new DeliverableApiError('serverNotConfigured');
    if (!isAiConfigured()) throw new DeliverableApiError('aiNotConfigured');
    const db = getAdminDb();
    await requireTeacherCaller(req, db);
    await proposeForStudent(req, db);
    res.status(200).json({ ok: true });
  } catch (error) {
    const routeError = routeErrorOf(error, 'Deliverable propose route');
    res.status(routeError.status).json({ error: routeError.code });
  }
}
