import {
  Timestamp,
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import type { DocumentData, Unsubscribe } from 'firebase/firestore';
import { assignmentOf, storedAssignment } from '../../data/course/assignment';
import {
  ANSWER_KEY_DOC_ID,
  DEFAULT_DURATION_MINUTES,
  DEFAULT_MAX_SCORE,
  DEFAULT_QUESTION_POINTS,
  DELIVERABLES_COLLECTION,
  PRIVATE_SUBCOLLECTION,
  REVIEWS_SUBCOLLECTION,
  SUBMISSIONS_SUBCOLLECTION,
  emptyTypingSignals,
  isDeliverableKind,
  isDeliverableRole,
  questionsTotal,
  roundScore,
} from '../../data/deliverable/types';
import type {
  AnswerKey,
  ChoiceOption,
  Deliverable,
  DeliverableQuestion,
  DeliverableSettings,
  QuestionComments,
  QuestionScores,
  Review,
  Submission,
  SubmissionAnswers,
  SubmissionChoices,
  TypingJump,
  TypingSample,
  TypingSignals,
} from '../../data/deliverable/types';
import type { Dictionary } from '../../i18n/useT';
import { getFirestoreDb } from '../../lib/firebase';
import { subscribeAssignedTo } from '../course/assignedQuery';

/* Firestore layout (rules in firebase/firestore.rules, model in docs/deliverables.md):
   deliverables/{id}                   settings, status, openedAt, closesAt; teachers write it all
   deliverables/{id}/private/answerKey the correct option of each choice question; teachers write it,
                                       and a student reads it once the deliverable is over and reviewed
   deliverables/{id}/submissions/{uid} what the student saved, stamped by the server; the owner writes
   deliverables/{id}/reviews/{uid}     score and comment, written by a teacher, read by the owner */

function millisOf(value: unknown): number | null {
  return value && typeof (value as Timestamp).toMillis === 'function' ? (value as Timestamp).toMillis() : null;
}

function isPoints(value: unknown): value is number {
  return typeof value === 'number' && value > 0;
}

function toLocalizedText(value: unknown): Dictionary<string> {
  const stored: DocumentData = typeof value === 'object' && value !== null ? value : {};
  return { en: typeof stored.en === 'string' ? stored.en : '', es: typeof stored.es === 'string' ? stored.es : '' };
}

function toChoiceOptions(value: unknown): ChoiceOption[] {
  const stored: unknown[] = Array.isArray(value) ? value : [];
  return stored
    .filter((option): option is DocumentData => typeof option === 'object' && option !== null && typeof (option as DocumentData).id === 'string')
    .map((option) => ({ id: option.id, text: toLocalizedText(option.text) }));
}

/** A question saved before the types existed has a text and no type: it is a written one. */
function isStoredQuestion(question: DocumentData): boolean {
  if (typeof question.id !== 'string') return false;
  return question.type === 'choice' ? typeof question.bankQuestionId === 'string' : typeof question.text === 'string';
}

/** Questions saved before they had points share the deliverable's maximum evenly, so an old
    review still reads against the same total. */
function toQuestions(value: unknown, storedMaxScore: number): DeliverableQuestion[] {
  const stored: unknown[] = Array.isArray(value) ? value : [];
  const valid = stored
    .filter((question): question is DocumentData => typeof question === 'object' && question !== null)
    .filter(isStoredQuestion);
  const hasPoints = valid.some((question) => isPoints(question.points));
  const legacyPoints = valid.length > 0 ? roundScore(storedMaxScore / valid.length) : DEFAULT_QUESTION_POINTS;
  return valid.map((question) => {
    const points: number = isPoints(question.points) ? question.points : hasPoints ? DEFAULT_QUESTION_POINTS : legacyPoints;
    if (question.type === 'choice') {
      return {
        id: question.id,
        type: 'choice',
        points,
        bankQuestionId: question.bankQuestionId,
        prompt: toLocalizedText(question.prompt),
        options: toChoiceOptions(question.options),
      };
    }
    return {
      id: question.id,
      type: 'written',
      points,
      text: question.text,
      maxChars: typeof question.maxChars === 'number' && question.maxChars > 0 ? question.maxChars : null,
    };
  });
}

function toDeliverable(id: string, data: DocumentData): Deliverable {
  const kind = isDeliverableKind(data.kind) ? data.kind : 'text';
  const storedMaxScore = Number(data.maxScore) || DEFAULT_MAX_SCORE;
  const questions = toQuestions(data.questions, storedMaxScore);
  return {
    id,
    title: data.title ?? '',
    courseSlug: data.courseSlug ?? '',
    role: isDeliverableRole(data.role) ? data.role : 'homework',
    kind,
    guideUrl: typeof data.guideUrl === 'string' ? data.guideUrl : '',
    instructions: typeof data.instructions === 'string' ? data.instructions : '',
    questions,
    maxScore: kind === 'text' && questions.length > 0 ? questionsTotal(questions) : storedMaxScore,
    durationMinutes: Number(data.durationMinutes) || DEFAULT_DURATION_MINUTES,
    deadlineMs: millisOf(data.deadline),
    ...assignmentOf(data),
    status: data.status === 'opened' ? 'opened' : 'draft',
    createdAtMs: millisOf(data.createdAt),
    openedAtMs: millisOf(data.openedAt),
    closesAtMs: millisOf(data.closesAt),
  };
}

/** A stored map of question id → text, keeping only the entries that are text. */
function toTextByQuestion(value: unknown): Record<string, string> {
  if (typeof value !== 'object' || value === null) return {};
  const textByQuestion: Record<string, string> = {};
  for (const [questionId, text] of Object.entries(value)) {
    if (typeof text === 'string') textByQuestion[questionId] = text;
  }
  return textByQuestion;
}

function toJumps(value: unknown): TypingJump[] {
  const stored: unknown[] = Array.isArray(value) ? value : [];
  return stored
    .filter((jump): jump is DocumentData => typeof jump === 'object' && jump !== null)
    .map((jump) => ({
      atSeconds: Number(jump.atSeconds) || 0,
      chars: Number(jump.chars) || 0,
      questionId: typeof jump.questionId === 'string' ? jump.questionId : '',
    }));
}

function toSamples(value: unknown): TypingSample[] {
  const stored: unknown[] = Array.isArray(value) ? value : [];
  return stored
    .filter((sample): sample is DocumentData => typeof sample === 'object' && sample !== null)
    .map((sample) => ({ atSeconds: Number(sample.atSeconds) || 0, chars: Number(sample.chars) || 0 }));
}

function toTypingSignals(value: unknown): TypingSignals | null {
  if (typeof value !== 'object' || value === null) return null;
  const data = value as DocumentData;
  return {
    ...emptyTypingSignals(),
    pasteAttempts: Number(data.pasteAttempts) || 0,
    dropAttempts: Number(data.dropAttempts) || 0,
    focusLosses: Number(data.focusLosses) || 0,
    jumps: toJumps(data.jumps),
    samples: toSamples(data.samples),
    elapsedSeconds: Number(data.elapsedSeconds) || 0,
    activeSeconds: Number(data.activeSeconds) || 0,
    maxCharsPerMinute: Number(data.maxCharsPerMinute) || 0,
  };
}

function toSubmission(uid: string, data: DocumentData): Submission {
  return {
    uid,
    displayName: data.displayName ?? '',
    email: data.email ?? '',
    answers: toTextByQuestion(data.answers),
    choices: toTextByQuestion(data.choices),
    url: typeof data.url === 'string' ? data.url : '',
    typing: toTypingSignals(data.typing),
    firstSavedAtMs: millisOf(data.firstSavedAt),
    savedAtMs: millisOf(data.savedAt),
  };
}

function toQuestionScores(value: unknown): QuestionScores {
  if (typeof value !== 'object' || value === null) return {};
  const scores: QuestionScores = {};
  for (const [questionId, score] of Object.entries(value)) {
    if (typeof score === 'number' || score === null) scores[questionId] = score;
  }
  return scores;
}

function toQuestionComments(value: unknown): QuestionComments {
  if (typeof value !== 'object' || value === null) return {};
  const comments: QuestionComments = {};
  for (const [questionId, comment] of Object.entries(value)) {
    if (typeof comment === 'string' && comment !== '') comments[questionId] = comment;
  }
  return comments;
}

function toReview(uid: string, data: DocumentData): Review {
  return {
    uid,
    score: typeof data.score === 'number' ? data.score : null,
    maxScore: Number(data.maxScore) || DEFAULT_MAX_SCORE,
    comment: typeof data.comment === 'string' ? data.comment : '',
    scores: toQuestionScores(data.scores),
    comments: toQuestionComments(data.comments),
    reviewedAtMs: millisOf(data.reviewedAt),
    reviewedBy: typeof data.reviewedBy === 'string' ? data.reviewedBy : '',
  };
}

function newestFirst(a: Deliverable, b: Deliverable): number {
  return (b.openedAtMs ?? b.createdAtMs ?? Infinity) - (a.openedAtMs ?? a.createdAtMs ?? Infinity);
}

function deliverableRef(deliverableId: string) {
  return doc(getFirestoreDb(), DELIVERABLES_COLLECTION, deliverableId);
}

function submissionRef(deliverableId: string, uid: string) {
  return doc(deliverableRef(deliverableId), SUBMISSIONS_SUBCOLLECTION, uid);
}

function reviewRef(deliverableId: string, uid: string) {
  return doc(deliverableRef(deliverableId), REVIEWS_SUBCOLLECTION, uid);
}

function answerKeyRef(deliverableId: string) {
  return doc(deliverableRef(deliverableId), PRIVATE_SUBCOLLECTION, ANSWER_KEY_DOC_ID);
}

/** Firestore refuses `undefined` and a `deadline` of null is a value; the form always sends every field. */
function toStoredSettings(settings: DeliverableSettings): DocumentData {
  return {
    title: settings.title,
    courseSlug: settings.courseSlug,
    role: settings.role,
    kind: settings.kind,
    guideUrl: settings.guideUrl,
    instructions: settings.instructions,
    questions: settings.questions.map((question) => ({ ...question })),
    maxScore: settings.maxScore,
    durationMinutes: settings.durationMinutes,
    deadline: settings.deadlineMs === null ? null : Timestamp.fromMillis(settings.deadlineMs),
    ...storedAssignment(settings.assignedUids),
  };
}

/** Teacher only: every deliverable, drafts included. */
export function subscribeAllDeliverables(
  onDeliverables: (deliverables: Deliverable[]) => void,
  onError: (error: unknown) => void
): Unsubscribe {
  return onSnapshot(
    collection(getFirestoreDb(), DELIVERABLES_COLLECTION),
    (snapshot) =>
      onDeliverables(snapshot.docs.map((item) => toDeliverable(item.id, item.data())).sort(newestFirst)),
    onError
  );
}

/** The opened deliverables of a course that are for this student: the rules only let a student
    read what is for them, so the query names the course and the status and splits in two
    (`subscribeAssignedTo`). */
export function subscribeStudentDeliverables(
  courseSlug: string,
  uid: string,
  onDeliverables: (deliverables: Deliverable[]) => void,
  onError: (error: unknown) => void
): Unsubscribe {
  const opened = query(
    collection(getFirestoreDb(), DELIVERABLES_COLLECTION),
    where('status', '==', 'opened'),
    where('courseSlug', '==', courseSlug)
  );
  return subscribeAssignedTo(opened, uid, toDeliverable, (deliverables) => onDeliverables(deliverables.sort(newestFirst)), onError);
}

export function subscribeDeliverable(
  deliverableId: string,
  onDeliverable: (deliverable: Deliverable | null) => void,
  onError: (error: unknown) => void
): Unsubscribe {
  return onSnapshot(
    deliverableRef(deliverableId),
    (snapshot) => onDeliverable(snapshot.exists() ? toDeliverable(snapshot.id, snapshot.data()) : null),
    onError
  );
}

/** Returns the new deliverable's id: the teacher is taken to its own page. */
export async function createDeliverable(settings: DeliverableSettings): Promise<string> {
  const created = await addDoc(collection(getFirestoreDb(), DELIVERABLES_COLLECTION), {
    ...toStoredSettings(settings),
    status: 'draft',
    createdAt: serverTimestamp(),
  });
  return created.id;
}

export async function updateDeliverable(deliverableId: string, settings: DeliverableSettings): Promise<void> {
  await updateDoc(deliverableRef(deliverableId), toStoredSettings(settings));
}

/** Whether Firestore refused a write: the published rules are older than the repository's, or the
    caller is not who the rules expect. */
export function isPermissionDenied(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 'permission-denied';
}

/** The deliverable with every submission, every review and the answer key under it: nothing of it
    is left behind. What hangs under it goes first, in one batch, and the deliverable itself only
    once the server accepted that: the SDK applies a write locally before the server answers, so
    deleting the document first would make it vanish from every list and come back if the rules
    refused the rest. The rules let a teacher delete a submission for this alone. A deliverable
    without choice questions never had a key, and is deleted without touching that path, so it
    does not depend on the rules that name it being published. */
export async function deleteDeliverable(deliverableId: string, hasAnswerKey: boolean): Promise<void> {
  const [submissions, reviews] = await Promise.all([
    getDocs(collection(deliverableRef(deliverableId), SUBMISSIONS_SUBCOLLECTION)),
    getDocs(collection(deliverableRef(deliverableId), REVIEWS_SUBCOLLECTION)),
  ]);
  const batch = writeBatch(getFirestoreDb());
  for (const item of [...submissions.docs, ...reviews.docs]) batch.delete(item.ref);
  if (hasAnswerKey) batch.delete(answerKeyRef(deliverableId));
  await batch.commit();
  await deleteDoc(deliverableRef(deliverableId));
}

/** Opens for every student at once, with the settings as they are on screen and the key of the
    choice questions, if it has any, in one write: an opened deliverable never lacks its key.
    `closesAtMs` is the teacher's clock, which the rules then enforce. */
export async function openDeliverable(
  deliverableId: string,
  settings: DeliverableSettings,
  answerKey: AnswerKey,
  closesAtMs: number
): Promise<void> {
  const batch = writeBatch(getFirestoreDb());
  batch.update(deliverableRef(deliverableId), {
    ...toStoredSettings(settings),
    status: 'opened',
    openedAt: serverTimestamp(),
    closesAt: Timestamp.fromMillis(closesAtMs),
  });
  if (Object.keys(answerKey).length > 0) batch.set(answerKeyRef(deliverableId), { correctOptionIds: answerKey });
  await batch.commit();
}

/** The correct option of each choice question, or null when there is none to read: the rules
    refuse it to a student until the deliverable is over and their review exists. */
export async function fetchAnswerKey(deliverableId: string): Promise<AnswerKey | null> {
  try {
    const snapshot = await getDoc(answerKeyRef(deliverableId));
    return snapshot.exists() ? toTextByQuestion(snapshot.data().correctOptionIds) : null;
  } catch (error) {
    if (isPermissionDenied(error)) return null;
    throw error;
  }
}

export async function closeDeliverableNow(deliverableId: string): Promise<void> {
  await updateDoc(deliverableRef(deliverableId), { closesAt: serverTimestamp() });
}

export async function setDeliverableClose(deliverableId: string, closesAtMs: number): Promise<void> {
  await updateDoc(deliverableRef(deliverableId), { closesAt: Timestamp.fromMillis(closesAtMs) });
}

export function subscribeSubmissions(
  deliverableId: string,
  onSubmissions: (submissions: Submission[]) => void,
  onError: (error: unknown) => void
): Unsubscribe {
  return onSnapshot(
    collection(deliverableRef(deliverableId), SUBMISSIONS_SUBCOLLECTION),
    (snapshot) => onSubmissions(snapshot.docs.map((item) => toSubmission(item.id, item.data()))),
    onError
  );
}

export function subscribeReviews(
  deliverableId: string,
  onReviews: (reviews: Review[]) => void,
  onError: (error: unknown) => void
): Unsubscribe {
  return onSnapshot(
    collection(deliverableRef(deliverableId), REVIEWS_SUBCOLLECTION),
    (snapshot) => onReviews(snapshot.docs.map((item) => toReview(item.id, item.data()))),
    onError
  );
}

/** One student's submission: their own, or anybody's for a teacher (the rules decide). */
export async function fetchSubmission(deliverableId: string, uid: string): Promise<Submission | null> {
  const snapshot = await getDoc(submissionRef(deliverableId, uid));
  return snapshot.exists() ? toSubmission(uid, snapshot.data()) : null;
}

export async function fetchReview(deliverableId: string, uid: string): Promise<Review | null> {
  const snapshot = await getDoc(reviewRef(deliverableId, uid));
  return snapshot.exists() ? toReview(uid, snapshot.data()) : null;
}

export function subscribeReview(
  deliverableId: string,
  uid: string,
  onReview: (review: Review | null) => void,
  onError: (error: unknown) => void
): Unsubscribe {
  return onSnapshot(
    reviewRef(deliverableId, uid),
    (snapshot) => onReview(snapshot.exists() ? toReview(uid, snapshot.data()) : null),
    onError
  );
}

export type SubmissionPayload = {
  displayName: string;
  email: string;
  answers: SubmissionAnswers;
  choices: SubmissionChoices;
  url: string;
  typing: TypingSignals | null;
};

/** The server stamps `savedAt`; the rules refuse any other value, so lateness is never the device's word.
    `firstSavedAt` is set with the first save only: the rules keep it from changing afterwards. */
export async function saveSubmission(
  deliverableId: string,
  uid: string,
  payload: SubmissionPayload,
  isFirstSave: boolean
): Promise<void> {
  await setDoc(
    submissionRef(deliverableId, uid),
    {
      ...payload,
      savedAt: serverTimestamp(),
      ...(isFirstSave ? { firstSavedAt: serverTimestamp() } : {}),
    },
    { merge: true }
  );
}

export type ReviewPayload = {
  score: number | null;
  maxScore: number;
  comment: string;
  scores: QuestionScores;
  comments: QuestionComments;
  reviewedBy: string;
};

export async function saveReview(deliverableId: string, uid: string, payload: ReviewPayload): Promise<void> {
  await setDoc(reviewRef(deliverableId, uid), { ...payload, reviewedAt: serverTimestamp() });
}
