import { FieldValue } from 'firebase-admin/firestore';
import type { DocumentReference, DocumentSnapshot, Firestore } from 'firebase-admin/firestore';
import { PHOTO_MAX_COUNT } from '../data/deliverable/photo';
import type { Proposal } from '../data/deliverable/proposal';
import { PROPOSALS_SUBCOLLECTION } from '../data/deliverable/types';
import { deliverableRef, storedPhotosOf, submissionRef } from './deliverableApi';
import { createDriveFile, replaceDriveFileContent, trashDriveFile } from './drive';
import type { DriveFileContent } from './drive';

/* Server only (API routes). What the routes keep of what Claude read and proposed for a photo
   submission: the proposal document, which only teachers read, and its copy as a Markdown file in
   the student's folder of the teacher's Drive, beside the photos. deliverables/scripts/
   import-proposals.js writes the same two things from a session. See docs/deliverables.md. */

/* A student can upload, remove and upload again without end, and each photo costs a request to
   Claude: past this many, a submission's new photos wait for the teacher to ask for them. */
const TRANSCRIPTIONS_MAX_PER_SUBMISSION: number = PHOTO_MAX_COUNT * 2;
const SUMMARY_FILE = { name: 'transcripcion-y-propuesta.md', contentType: 'text/markdown' };
/* A transcription may land while the file is being written: the file is written again until it
   says what the proposal says, this many times at most. */
const SUMMARY_WRITE_ATTEMPTS: number = 3;
const MINUTE_LENGTH: number = 'YYYY-MM-DD HH:MM'.length;

type StoredCriterion = { name?: unknown; score?: unknown; maxScore?: unknown; reason?: unknown };

export function proposalRef(db: Firestore, deliverableId: string, uid: string): DocumentReference {
  return deliverableRef(db, deliverableId).collection(PROPOSALS_SUBCOLLECTION).doc(uid);
}

/** Counts one more transcription asked for a submission's uploads, unless it already reached its
    limit: false then, and the photo stays without text. */
export async function reservedUploadTranscription(db: Firestore, deliverableId: string, uid: string): Promise<boolean> {
  const proposalDoc = proposalRef(db, deliverableId, uid);
  return db.runTransaction(async (transaction) => {
    const askedCount = Number((await transaction.get(proposalDoc)).get('uploadTranscriptionCount')) || 0;
    if (askedCount >= TRANSCRIPTIONS_MAX_PER_SUBMISSION) return false;
    transaction.set(proposalDoc, { uploadTranscriptionCount: askedCount + 1 }, { merge: true });
    return true;
  });
}

/** Keeps what was read in one photo and leaves the rest of the proposal as it is. */
export async function storeTranscription(db: Firestore, deliverableId: string, uid: string, photoId: string, transcription: string): Promise<void> {
  await proposalRef(db, deliverableId, uid).set({ transcriptions: { [photoId]: transcription } }, { merge: true });
}

/** What the platform itself proposes for a submission, as it is kept. */
export type PlatformProposal = Pick<Proposal, 'score' | 'maxScore' | 'criteria' | 'comment' | 'teacherNotes' | 'scoredPhotoIds' | 'model'>;

/** Keeps a score proposed by the platform over whichever one was there, and leaves the
    transcriptions as they are. */
export async function storePlatformProposal(db: Firestore, deliverableId: string, uid: string, proposal: PlatformProposal): Promise<void> {
  await proposalRef(db, deliverableId, uid).set({ ...proposal, source: 'api', proposedAt: FieldValue.serverTimestamp() }, { merge: true });
}

function textOf(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/** A text inside a cell of a Markdown table: on one line, and with no bar that would split it. */
function cellText(text: string): string {
  return text.replace(/\n+/g, ' ').replace(/\|/g, '\\|');
}

function criterionRow(criterion: StoredCriterion): string {
  const score = typeof criterion.score === 'number' ? String(criterion.score) : '–';
  const scoreText = typeof criterion.maxScore === 'number' ? `${score} / ${criterion.maxScore}` : score;
  return `| ${cellText(textOf(criterion.name))} | ${scoreText} | ${cellText(textOf(criterion.reason))} |`;
}

function madeByLine(proposalDoc: DocumentSnapshot): string {
  const model = textOf(proposalDoc.get('model'));
  const maker = proposalDoc.get('source') === 'api' ? 'hecha por la plataforma' : 'hecha en una sesión de Claude Code';
  const writtenAt = new Date().toISOString().replace('T', ' ').slice(0, MINUTE_LENGTH);
  return `- Propuesta: ${maker}${model === '' ? '' : ` (${model})`} · archivo escrito el ${writtenAt} UTC`;
}

/** The file left in the student's folder: the proposed score with its reasons and what was read
    on each page, in the order of the photos. In Spanish, like everything the teacher keeps in
    Drive; the same text import-proposals.js writes. */
function summaryMarkdown(title: string, submissionDoc: DocumentSnapshot, proposalDoc: DocumentSnapshot): string {
  const photos = storedPhotosOf(submissionDoc);
  const transcriptions: Record<string, unknown> = proposalDoc.get('transcriptions') ?? {};
  const criteria: StoredCriterion[] = Array.isArray(proposalDoc.get('criteria')) ? proposalDoc.get('criteria') : [];
  const score: unknown = proposalDoc.get('score');
  const studentName = textOf(submissionDoc.get('displayName')) || textOf(submissionDoc.get('email')) || submissionDoc.id;
  const lines: string[] = [`# ${title} · ${studentName}`, ''];
  lines.push('Propuesta hecha por la IA para el docente. La nota del estudiante es la que el docente guarda en la plataforma.', '');
  lines.push(`- Correo: ${textOf(submissionDoc.get('email')) || '-'}`, `- Fotos: ${photos.length}`, madeByLine(proposalDoc));
  lines.push('', `## Nota propuesta: ${typeof score === 'number' ? `${score} / ${proposalDoc.get('maxScore')}` : 'sin nota todavía'}`);
  if (criteria.length > 0) lines.push('', '| Criterio | Nota | Razón |', '| --- | --- | --- |', ...criteria.map(criterionRow));
  if (textOf(proposalDoc.get('teacherNotes')) !== '') lines.push('', '### Notas para el docente', '', textOf(proposalDoc.get('teacherNotes')));
  if (textOf(proposalDoc.get('comment')) !== '') lines.push('', '### Comentario propuesto para el estudiante', '', textOf(proposalDoc.get('comment')));
  lines.push('', '## Transcripción');
  photos.forEach((photo, index) => {
    lines.push('', `### Foto ${index + 1} (${photo.name})`, '', textOf(transcriptions[photo.id]) || '_Sin transcribir_');
  });
  return `${lines.join('\n')}\n`;
}

/** Two requests may make the summary of the same submission at once: the first to store its file's
    id keeps it, and the other writes into that one and sends its own to the trash. */
async function claimedSummaryFileId(db: Firestore, proposalDoc: DocumentReference, madeFileId: string): Promise<string> {
  return db.runTransaction(async (transaction) => {
    const storedFileId = textOf((await transaction.get(proposalDoc)).get('summaryFileId'));
    if (storedFileId !== '') return storedFileId;
    transaction.set(proposalDoc, { summaryFileId: madeFileId }, { merge: true });
    return madeFileId;
  });
}

async function storeSummary(db: Firestore, proposalDoc: DocumentSnapshot, folderId: string, summary: DriveFileContent): Promise<void> {
  const storedFileId = textOf(proposalDoc.get('summaryFileId'));
  if (storedFileId !== '') {
    await replaceDriveFileContent(storedFileId, summary);
    return;
  }
  const madeFileId = await createDriveFile({ folderId, name: SUMMARY_FILE.name, ...summary });
  const keptFileId = await claimedSummaryFileId(db, proposalDoc.ref, madeFileId);
  if (keptFileId === madeFileId) return;
  await replaceDriveFileContent(keptFileId, summary);
  await trashDriveFile(madeFileId);
}

/** Writes the summary of a submission's proposal into the student's folder again, so the file in
    Drive says what the platform shows. Nothing to do while the student has no folder or no proposal. */
export async function refreshSummaryFile(db: Firestore, deliverableDoc: DocumentSnapshot, uid: string): Promise<void> {
  const proposalDoc = proposalRef(db, deliverableDoc.id, uid);
  for (let attempt = 0; attempt < SUMMARY_WRITE_ATTEMPTS; attempt += 1) {
    const [submission, proposal] = await Promise.all([submissionRef(db, deliverableDoc.id, uid).get(), proposalDoc.get()]);
    const folderId = textOf(submission.get('driveFolderId'));
    if (folderId === '' || !proposal.exists) return;
    const markdown = summaryMarkdown(textOf(deliverableDoc.get('title')), submission, proposal);
    await storeSummary(db, proposal, folderId, { contentType: SUMMARY_FILE.contentType, bytes: Buffer.from(markdown) });
    const proposalAfterwards = await proposalDoc.get();
    // Unchanged while the file was written: the file is up to date. Storing the file's own id the
    // first time counts as a change, and costs one more round.
    if (proposal.updateTime && proposalAfterwards.updateTime?.isEqual(proposal.updateTime)) return;
  }
}
