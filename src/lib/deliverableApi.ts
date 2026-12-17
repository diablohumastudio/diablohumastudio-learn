import Anthropic from '@anthropic-ai/sdk';
import type { DecodedIdToken } from 'firebase-admin/auth';
import type { DocumentReference, DocumentSnapshot, Firestore } from 'firebase-admin/firestore';
import type { NextApiRequest } from 'next';
import { assignmentOf, isAssignedTo } from '../data/course/assignment';
import { COURSES_COLLECTION, MEMBERS_SUBCOLLECTION } from '../data/course/types';
import { DRIVE_FOLDERS_DOC_ID } from '../data/deliverable/photo';
import type { DeliverableApiErrorCode } from '../data/deliverable/photo';
import { DELIVERABLES_COLLECTION, PRIVATE_SUBCOLLECTION, SUBMISSIONS_SUBCOLLECTION } from '../data/deliverable/types';
import type { SubmissionPhoto } from '../data/deliverable/types';
import { callerOf, teacherRef } from './apiAuth';
import { DriveError, createDriveFolder, driveRootFolderId, trashDriveFile } from './drive';
import { AiOutputError, AiRefusedError } from './proposalAi';

/* What the deliverable API routes share. Server only: the routes write with the admin SDK, which
   skips the Firestore rules, so who may do what is checked here. See docs/deliverables.md. */

type RouteErrorCode = Exclude<DeliverableApiErrorCode, 'network' | 'unreadable'>;

const STATUS_BY_ERROR: Record<RouteErrorCode, number> = {
  unauthenticated: 401,
  forbidden: 403,
  notEnrolled: 403,
  notOpened: 409,
  badRequest: 400,
  unsupportedType: 415,
  tooLarge: 413,
  tooManyPhotos: 409,
  notFound: 404,
  serverNotConfigured: 503,
  driveFailed: 502,
  noPhotos: 409,
  aiNotConfigured: 503,
  aiRefused: 422,
  aiFailed: 502,
  internal: 500,
};
const FOLDER_NAME_MAX_LENGTH: number = 120;

/** The ids of a deliverable's folders in the teacher's Drive: its own, and one per student. */
type DriveFolders = { folderId: string; studentFolderIds: Record<string, string> };

export class DeliverableApiError extends Error {
  code: RouteErrorCode;

  constructor(code: RouteErrorCode) {
    super(code);
    this.code = code;
  }
}

/** What went wrong outside the route's own checks: Drive or Claude refusing or failing is not a
    bug of the route, so each gets its own code. */
function outsideErrorCodeOf(error: unknown): RouteErrorCode {
  if (error instanceof DriveError) return 'driveFailed';
  if (error instanceof AiRefusedError) return 'aiRefused';
  if (error instanceof AiOutputError || error instanceof Anthropic.APIError) return 'aiFailed';
  return 'internal';
}

/** The error a route answers with, and its HTTP status. Anything the route did not decide itself is logged. */
export function routeErrorOf(error: unknown, routeName: string): { code: RouteErrorCode; status: number } {
  if (error instanceof DeliverableApiError) return { code: error.code, status: STATUS_BY_ERROR[error.code] };
  console.error(`${routeName} failed`, error);
  const code = outsideErrorCodeOf(error);
  return { code, status: STATUS_BY_ERROR[code] };
}

export function queryText(req: NextApiRequest, name: string): string {
  const value = req.query[name];
  return typeof value === 'string' ? value : '';
}

/** A document id taken from the request: never empty, never a path. */
export function requiredDocId(req: NextApiRequest, paramName: string): string {
  const docId = queryText(req, paramName);
  if (docId === '' || docId.includes('/')) throw new DeliverableApiError('badRequest');
  return docId;
}

export async function verifiedCaller(req: NextApiRequest): Promise<DecodedIdToken> {
  const caller = await callerOf(req);
  if (!caller) throw new DeliverableApiError('unauthenticated');
  return caller;
}

export async function isTeacher(db: Firestore, uid: string): Promise<boolean> {
  return (await teacherRef(db, uid).get()).exists;
}

export function deliverableRef(db: Firestore, deliverableId: string): DocumentReference {
  return db.collection(DELIVERABLES_COLLECTION).doc(deliverableId);
}

export function submissionRef(db: Firestore, deliverableId: string, uid: string): DocumentReference {
  return deliverableRef(db, deliverableId).collection(SUBMISSIONS_SUBCOLLECTION).doc(uid);
}

function driveFoldersRef(db: Firestore, deliverableId: string): DocumentReference {
  return deliverableRef(db, deliverableId).collection(PRIVATE_SUBCOLLECTION).doc(DRIVE_FOLDERS_DOC_ID);
}

/** The opened photo deliverable the caller may hand photos in to: enrolled in its course and
    among the students it is for, which is what the rules ask of a submission written by the
    browser (`canSubmit`). The close is not checked: a photo that arrives after it is kept and
    shows as late, like any other save. */
export async function submittablePhotoDeliverable(db: Firestore, deliverableId: string, caller: DecodedIdToken): Promise<DocumentSnapshot> {
  const deliverableDoc = await deliverableRef(db, deliverableId).get();
  if (!deliverableDoc.exists || deliverableDoc.get('status') !== 'opened') throw new DeliverableApiError('notOpened');
  if (deliverableDoc.get('kind') !== 'photos') throw new DeliverableApiError('badRequest');
  const courseSlug: unknown = deliverableDoc.get('courseSlug');
  if (typeof courseSlug !== 'string' || courseSlug === '') throw new DeliverableApiError('notEnrolled');
  const memberDoc = await db.collection(COURSES_COLLECTION).doc(courseSlug).collection(MEMBERS_SUBCOLLECTION).doc(caller.uid).get();
  if (!memberDoc.exists || !isAssignedTo(assignmentOf(deliverableDoc.data() ?? {}), caller.uid)) {
    throw new DeliverableApiError('notEnrolled');
  }
  return deliverableDoc;
}

/** The photos a submission lists, as stored; empty when the student has none. */
export function storedPhotosOf(submissionDoc: DocumentSnapshot): SubmissionPhoto[] {
  const stored: unknown = submissionDoc.get('photos');
  return Array.isArray(stored) ? stored.filter((photo) => typeof photo === 'object' && photo !== null && typeof photo.id === 'string') : [];
}

function driveFoldersOf(driveFoldersDoc: DocumentSnapshot): DriveFolders {
  const folderId: unknown = driveFoldersDoc.get('folderId');
  const studentFolderIds: unknown = driveFoldersDoc.get('studentFolderIds');
  return {
    folderId: typeof folderId === 'string' ? folderId : '',
    studentFolderIds: typeof studentFolderIds === 'object' && studentFolderIds !== null ? (studentFolderIds as Record<string, string>) : {},
  };
}

function folderNameOf(...parts: string[]): string {
  return parts.join(' ').trim().slice(0, FOLDER_NAME_MAX_LENGTH);
}

/** Two requests may make the same folder at the same moment: the first to store its id keeps the
    folder, and the other sends its own, still empty, to the trash. Answers the id that stays. */
async function claimedFolderId(
  db: Firestore,
  driveFoldersDoc: DocumentReference,
  madeFolderId: string,
  storedFolderIdOf: (folders: DriveFolders) => string,
  changeStoring: (folderId: string) => Partial<DriveFolders>
): Promise<string> {
  const keptFolderId = await db.runTransaction(async (transaction) => {
    const storedFolderId = storedFolderIdOf(driveFoldersOf(await transaction.get(driveFoldersDoc)));
    if (storedFolderId !== '') return storedFolderId;
    transaction.set(driveFoldersDoc, changeStoring(madeFolderId), { merge: true });
    return madeFolderId;
  });
  if (keptFolderId !== madeFolderId) await trashDriveFile(madeFolderId);
  return keptFolderId;
}

/** The deliverable's folder under the root one, made the first time a student hands a photo in. */
async function deliverableFolderId(db: Firestore, deliverableDoc: DocumentSnapshot): Promise<string> {
  const driveFoldersDoc = driveFoldersRef(db, deliverableDoc.id);
  const storedFolderId = driveFoldersOf(await driveFoldersDoc.get()).folderId;
  if (storedFolderId !== '') return storedFolderId;
  // The id keeps two deliverables with the same title apart.
  const folderName = folderNameOf(String(deliverableDoc.get('title') ?? ''), `[${deliverableDoc.id}]`);
  const madeFolderId = await createDriveFolder(driveRootFolderId(), folderName);
  return claimedFolderId(db, driveFoldersDoc, madeFolderId, (folders) => folders.folderId, (folderId) => ({ folderId }));
}

/** The student's folder inside the deliverable's, made with their first photo. */
export async function studentFolderId(db: Firestore, deliverableDoc: DocumentSnapshot, student: DecodedIdToken): Promise<string> {
  const driveFoldersDoc = driveFoldersRef(db, deliverableDoc.id);
  const storedFolderId = driveFoldersOf(await driveFoldersDoc.get()).studentFolderIds[student.uid] ?? '';
  if (storedFolderId !== '') return storedFolderId;
  const folderName = folderNameOf(displayNameOf(student) || student.email || student.uid);
  const madeFolderId = await createDriveFolder(await deliverableFolderId(db, deliverableDoc), folderName);
  return claimedFolderId(
    db,
    driveFoldersDoc,
    madeFolderId,
    (folders) => folders.studentFolderIds[student.uid] ?? '',
    (folderId) => ({ studentFolderIds: { [student.uid]: folderId } })
  );
}

/** The name the account signed in with, as its ID token carries it; empty when it has none. */
export function displayNameOf(account: DecodedIdToken): string {
  return typeof account.name === 'string' ? account.name : '';
}
