import type { SubmissionPhoto } from './types';

/* What the AI proposes for one submission of a photo deliverable (docs/deliverables.md): what it
   read in each photo, a score with its reasons and a comment. It is a proposal and never a grade:
   only teachers read it, and the student sees nothing until a teacher saves a review. Shared by
   the browser and the API routes, so it holds no Firebase types. */

/** The route a teacher's page asks for a proposal through (src/pages/api/deliverable/propose.ts). */
export const DELIVERABLE_PROPOSE_API_PATH: string = '/api/deliverable/propose';
export const PROPOSE_DELIVERABLE_PARAM: string = 'deliverable';
export const PROPOSE_STUDENT_PARAM: string = 'uid';

/** Who made a proposal: a Claude Code session, through the scripts, or the platform, through the API. */
export const PROPOSAL_SOURCES = ['session', 'api'] as const;
export type ProposalSource = (typeof PROPOSAL_SOURCES)[number];

export type ProposalCriterion = {
  /** The criterion as the rubric names it. */
  name: string;
  score: number | null;
  /** What the rubric says the criterion is worth; null when it gives it no number. */
  maxScore: number | null;
  reason: string;
};

export type Proposal = {
  uid: string;
  /** Photo id → what is written on that page, as literally as it could be read. */
  transcriptions: Record<string, string>;
  /** Null while there is a transcription and no score yet. */
  score: number | null;
  maxScore: number;
  criteria: ProposalCriterion[];
  /** Written for the student: what the review's comment starts as. */
  comment: string;
  /** For the teacher alone: doubts, what could not be read, what to check by eye. */
  teacherNotes: string;
  /** The photos the score was proposed from. */
  scoredPhotoIds: string[];
  source: ProposalSource;
  /** The model that made it, as its source names it. */
  model: string;
  proposedAtMs: number | null;
};

export function isProposalSource(value: unknown): value is ProposalSource {
  return PROPOSAL_SOURCES.includes(value as ProposalSource);
}

export function hasProposedScore(proposal: Proposal | null): proposal is Proposal {
  return proposal !== null && proposal.score !== null;
}

/** Whether the score was proposed from exactly the photos the submission has now: a photo added
    or taken off since then leaves the proposal out of date. */
export function isProposalCurrent(proposal: Proposal, photos: readonly SubmissionPhoto[]): boolean {
  return proposal.scoredPhotoIds.length === photos.length && photos.every((photo) => proposal.scoredPhotoIds.includes(photo.id));
}
