import type { Dictionary } from '../../i18n/useT';
import { isAssignedTo } from '../course/assignment';
import { SUBMIT_GRACE_MS } from '../exam/types';

/* A deliverable is a homework or an exam the student hands in as something other than multiple
   choice: text written on the platform, a link to a repository, a link to a document, or photos
   of work done by hand. Shared by the browser, the API routes and the scripts' documentation, so
   it holds no Firebase types: every moment is a number of milliseconds since the epoch. See
   docs/deliverables.md. */

export const DELIVERABLES_COLLECTION: string = 'deliverables';
export const SUBMISSIONS_SUBCOLLECTION: string = 'submissions';
export const REVIEWS_SUBCOLLECTION: string = 'reviews';
/** What a student must not read while the deliverable runs: the rules keep it for teachers. */
export const PRIVATE_SUBCOLLECTION: string = 'private';
export const ANSWER_KEY_DOC_ID: string = 'answerKey';
/** What the photos of a deliverable are graded against. Teachers only, also once it is over. */
export const GRADING_GUIDE_DOC_ID: string = 'gradingGuide';
/** What the AI proposes for each submission of a photo deliverable. Teachers only. */
export const PROPOSALS_SUBCOLLECTION: string = 'proposals';

/** Where a deliverable is listed and graded: with the specific homeworks or with the exams. */
export const DELIVERABLE_ROLES = ['homework', 'exam'] as const;
export type DeliverableRole = (typeof DELIVERABLE_ROLES)[number];

/** What the student hands in. */
export const DELIVERABLE_KINDS = ['text', 'repo', 'docLink', 'photos'] as const;
export type DeliverableKind = (typeof DELIVERABLE_KINDS)[number];

export type DeliverableStatus = 'draft' | 'opened';

/** A save that reaches the server this long after the close still counts as on time (slow networks). */
export const SAVE_GRACE_MS: number = SUBMIT_GRACE_MS;
/** The student's text is saved by itself this often while it changes. */
export const AUTOSAVE_MS: number = 60_000;
/** A failed save is tried again this often while the page stays open. */
export const SAVE_RETRY_MS: number = 5000;
/** The maximum of a link deliverable, which has no questions to add up. */
export const DEFAULT_MAX_SCORE: number = 10;
export const DEFAULT_QUESTION_POINTS: number = 1;
export const DEFAULT_DURATION_MINUTES: number = 90;
/** Scores and points keep at most two decimals: half points are the usual case. */
const SCORE_DECIMALS: number = 100;

/* Typing signals. Pasting and dropping are refused by the page, which is friction and not
   security: what tells a copied text apart is the record of how it was typed. */
/** Characters added to a field in one input event from this count up are recorded as a jump. */
export const JUMP_CHARS: number = 20;
export const SAMPLE_INTERVAL_MS: number = 10_000;
/** The sampled timeline stops growing here (over five hours at one sample every ten seconds). */
export const MAX_SAMPLES: number = 2000;
export const MAX_JUMPS: number = 200;

const QUESTION_ID_LENGTH: number = 6;
const MS_PER_SECOND: number = 1000;
const REPO_HOSTS: readonly string[] = ['gitlab.com', 'www.gitlab.com', 'github.com', 'www.github.com'];
/** `owner/repo` at least: a bare host is not a repository. */
const REPO_PATH_MIN_SEGMENTS: number = 2;

/** What the student does with a question: writes an answer, or picks one option. */
export const QUESTION_TYPES = ['written', 'choice'] as const;
export type QuestionType = (typeof QUESTION_TYPES)[number];

type QuestionBase = {
  /** Opaque and permanent within its deliverable: the answers are keyed by it. */
  id: string;
  /** What a full answer is worth; the questions add up to the deliverable's maximum. */
  points: number;
};

export type WrittenQuestion = QuestionBase & {
  type: 'written';
  text: string;
  /** The answer is cut here; null for no limit. */
  maxChars: number | null;
};

/** One option of a multiple choice question. Nothing in it says whether it is the correct one. */
export type ChoiceOption = {
  id: string;
  text: Dictionary<string>;
};

/** A question of the bank (docs/practice.md) asked inside a deliverable. */
export type ChoiceQuestion = QuestionBase & {
  type: 'choice';
  bankQuestionId: string;
  /** Copied from the bank when the question is added, and again when the deliverable is opened. */
  prompt: Dictionary<string>;
  /** Drawn from the bank when the deliverable is opened and frozen there; empty in a draft. */
  options: ChoiceOption[];
};

export type DeliverableQuestion = WrittenQuestion | ChoiceQuestion;

/** Choice question id → the id of its correct option. It lives apart from the deliverable, in
    `private/answerKey`, because every student the deliverable is for reads the deliverable itself. */
export type AnswerKey = Record<string, string>;

/** What the submissions of a photo deliverable are graded against. It lives apart from the
    deliverable, in `private/gradingGuide`, for the same reason as the key. */
export type GradingGuide = {
  /** The criteria and what each one is worth, in the teacher's words. */
  rubric: string;
  /** What a full submission says: the text the students had to copy by hand, for instance. Empty for none. */
  referenceText: string;
};

/** What a teacher sets. */
export type DeliverableSettings = {
  title: string;
  courseSlug: string;
  role: DeliverableRole;
  kind: DeliverableKind;
  /** Link to the guide (a PDF in Google Drive, for instance); empty for none. */
  guideUrl: string;
  /** Shown above the form; empty for none. */
  instructions: string;
  /** Only for `kind === 'text'`; empty otherwise. */
  questions: DeliverableQuestion[];
  /** For text, the sum of the questions' points; for a link or photos, what the form says. */
  maxScore: number;
  /** Exam role: Open fixes the close this many minutes ahead. */
  durationMinutes: number;
  /** Homework role: the close Open will fix, chosen in the form; null until chosen. */
  deadlineMs: number | null;
  /** The accounts it is for; empty for everybody enrolled in the course (`Assignment`). */
  assignedUids: string[];
};

export type Deliverable = DeliverableSettings & {
  id: string;
  status: DeliverableStatus;
  /** Stored beside `assignedUids` so a student's query can ask for it by equality (`Assignment`). */
  forEveryone: boolean;
  createdAtMs: number | null;
  openedAtMs: number | null;
  /** Fixed when the teacher opens the deliverable; Close now moves it to that moment. */
  closesAtMs: number | null;
};

/** Written question id → the student's text. */
export type SubmissionAnswers = Record<string, string>;
/** Choice question id → the id of the option the student picked. */
export type SubmissionChoices = Record<string, string>;

export type TypingJump = {
  /** Seconds of the timeline (`TypingSignals.elapsedSeconds`) when it happened. */
  atSeconds: number;
  chars: number;
  questionId: string;
};

export type TypingSample = {
  atSeconds: number;
  /** Characters in every answer together at that moment. */
  chars: number;
};

export type TypingSignals = {
  pasteAttempts: number;
  dropAttempts: number;
  /** Times the window lost focus after the student started typing. */
  focusLosses: number;
  jumps: TypingJump[];
  samples: TypingSample[];
  /** Seconds the page was visible since the first keystroke, over every visit. */
  elapsedSeconds: number;
  /** Seconds of sample windows with at least one keystroke. */
  activeSeconds: number;
  /** The fastest sample window, in characters per minute. */
  maxCharsPerMinute: number;
};

/** One photo of a submission, stored as a file in the teacher's Google Drive (src/lib/drive.ts). */
export type SubmissionPhoto = {
  /** The id of the file in Drive. Permanent: what a proposal read in each photo is keyed by it. */
  id: string;
  name: string;
  sizeBytes: number;
  /** The server's clock when the photo arrived. */
  uploadedAtMs: number;
};

export type Submission = {
  uid: string;
  displayName: string;
  email: string;
  answers: SubmissionAnswers;
  choices: SubmissionChoices;
  url: string;
  typing: TypingSignals | null;
  /** Photo deliverables only, in the order they arrived. The server alone writes them. */
  photos: SubmissionPhoto[];
  /** The student's folder in the teacher's Drive; empty until their first photo. */
  driveFolderId: string;
  firstSavedAtMs: number | null;
  /** The server's clock at the last save: what says whether it came late. */
  savedAtMs: number | null;
};

/** Question id → the score of that answer; null while the teacher has not scored it. */
export type QuestionScores = Record<string, number | null>;
/** Question id → a remark on that answer; absent or empty for none. */
export type QuestionComments = Record<string, string>;

export type Review = {
  uid: string;
  /** For text, the sum of the question scores given; for a link, the one score. Null until scored. */
  score: number | null;
  maxScore: number;
  /** On the whole submission. */
  comment: string;
  scores: QuestionScores;
  comments: QuestionComments;
  reviewedAtMs: number | null;
  reviewedBy: string;
};

export function emptyGradingGuide(): GradingGuide {
  return { rubric: '', referenceText: '' };
}

export function emptyTypingSignals(): TypingSignals {
  return {
    pasteAttempts: 0,
    dropAttempts: 0,
    focusLosses: 0,
    jumps: [],
    samples: [],
    elapsedSeconds: 0,
    activeSeconds: 0,
    maxCharsPerMinute: 0,
  };
}

/** Two decimals at most, so sums of halves do not show floating-point noise. */
export function roundScore(value: number): number {
  return Math.round(value * SCORE_DECIMALS) / SCORE_DECIMALS;
}

/** What the questions add up to: the maximum of a text deliverable. */
export function questionsTotal(questions: readonly DeliverableQuestion[]): number {
  return roundScore(questions.reduce((sum, question) => sum + question.points, 0));
}

/** The sum of the scores given so far, or null while none has been. */
export function scoresTotal(scores: QuestionScores): number | null {
  const given = Object.values(scores).filter((score): score is number => score !== null);
  return given.length === 0 ? null : roundScore(given.reduce((sum, score) => sum + score, 0));
}

/** Whether the review says anything the student should see. */
export function hasReviewContent(review: Review | null): review is Review {
  if (review === null) return false;
  return (
    review.score !== null ||
    review.comment !== '' ||
    Object.values(review.scores).some((score) => score !== null) ||
    Object.values(review.comments).some((comment) => comment !== '')
  );
}

export function newQuestionId(): string {
  return Array.from({ length: QUESTION_ID_LENGTH }, () => Math.floor(Math.random() * 36).toString(36)).join('');
}

export function isDeliverableRole(value: unknown): value is DeliverableRole {
  return DELIVERABLE_ROLES.includes(value as DeliverableRole);
}

export function isDeliverableKind(value: unknown): value is DeliverableKind {
  return DELIVERABLE_KINDS.includes(value as DeliverableKind);
}

export function isDeliverableRunning(deliverable: Deliverable, nowMs: number): boolean {
  return deliverable.status === 'opened' && deliverable.closesAtMs !== null && nowMs < deliverable.closesAtMs;
}

export function isDeliverableOver(deliverable: Deliverable, nowMs: number): boolean {
  return deliverable.status === 'opened' && deliverable.closesAtMs !== null && nowMs >= deliverable.closesAtMs;
}

/** A save stamped by the server after the close and its grace. */
export function isSavedLate(submission: Submission, deliverable: Deliverable): boolean {
  if (submission.savedAtMs === null || deliverable.closesAtMs === null) return false;
  return submission.savedAtMs > deliverable.closesAtMs + SAVE_GRACE_MS;
}

export function lateBySeconds(submission: Submission, deliverable: Deliverable): number {
  if (submission.savedAtMs === null || deliverable.closesAtMs === null) return 0;
  return Math.max(0, Math.round((submission.savedAtMs - deliverable.closesAtMs) / MS_PER_SECOND));
}

function parseUrl(value: string): URL | null {
  try {
    return new URL(value.trim());
  } catch {
    return null;
  }
}

export function isHttpUrl(value: string): boolean {
  const url = parseUrl(value);
  return url !== null && (url.protocol === 'https:' || url.protocol === 'http:');
}

/** A repository, a branch or anything under one, on gitlab.com or github.com. */
export function isRepoUrl(value: string): boolean {
  const url = parseUrl(value);
  if (!url || !isHttpUrl(value) || !REPO_HOSTS.includes(url.hostname.toLowerCase())) return false;
  return url.pathname.split('/').filter(Boolean).length >= REPO_PATH_MIN_SEGMENTS;
}

/** What the student's link must be, by kind; text and photo deliverables have no link. */
export function isValidSubmissionUrl(kind: DeliverableKind, value: string): boolean {
  if (kind === 'repo') return isRepoUrl(value);
  if (kind === 'docLink') return isHttpUrl(value);
  return value === '';
}

/** Whether a deliverable is for this account: for everybody, or listed (docs/courses.md). */
export function isDeliverableFor(deliverable: Deliverable, uid: string): boolean {
  return isAssignedTo(deliverable, uid);
}

export function hasContent(submission: Submission): boolean {
  return (
    submission.url !== '' ||
    Object.values(submission.answers).some((answer) => answer.trim() !== '') ||
    Object.keys(submission.choices).length > 0 ||
    submission.photos.length > 0
  );
}
