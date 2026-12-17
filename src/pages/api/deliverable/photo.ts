import { waitUntil } from '@vercel/functions';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { FieldValue } from 'firebase-admin/firestore';
import type { DocumentSnapshot, Firestore } from 'firebase-admin/firestore';
import type { NextApiRequest, NextApiResponse } from 'next';
import {
  PHOTO_CONTENT_TYPE,
  PHOTO_DELIVERABLE_PARAM,
  PHOTO_FILE_EXTENSION,
  PHOTO_ID_PARAM,
  PHOTO_MAX_BYTES,
  PHOTO_MAX_COUNT,
  PHOTO_OWNER_PARAM,
} from '../../../data/deliverable/photo';
import type { SubmissionPhoto } from '../../../data/deliverable/types';
import {
  DeliverableApiError,
  displayNameOf,
  isTeacher,
  queryText,
  requiredDocId,
  routeErrorOf,
  storedPhotosOf,
  studentFolderId,
  submissionRef,
  submittablePhotoDeliverable,
  verifiedCaller,
} from '../../../lib/deliverableApi';
import { createDriveFile, isDriveConfigured, readDriveFile, trashDriveFile } from '../../../lib/drive';
import type { DriveFileContent } from '../../../lib/drive';
import { getAdminDb, isFirebaseAdminConfigured } from '../../../lib/firebaseAdmin';
import { isAiConfigured, transcribedPhoto } from '../../../lib/proposalAi';
import { refreshSummaryFile, reservedUploadTranscription, storeTranscription } from '../../../lib/proposalStore';

/* The photos of a photo deliverable (docs/deliverables.md). They are files in the teacher's
   Google Drive, in `<deliverable>/<student>/`, and the submission lists them: this route is the
   only writer of that list, because the Firestore rules refuse it to the student's browser.
     POST    the body is one photo, already scaled down and encoded as JPEG by the browser
     DELETE  takes a photo off the submission and sends its file to Drive's trash
     GET     the bytes of a photo, for its owner and for teachers
   POST and DELETE answer the submission's photos as they are afterwards. With a key for Claude's
   API on the server, POST also has the photo transcribed once it has answered. */

// POST: the body is the file itself, not JSON. GET: a photo may weigh as much as the upload limit.
// The seconds are for the transcription, which runs after the answer and counts against them.
export const config = { api: { bodyParser: false, responseLimit: '5mb' }, maxDuration: 120 };

const JPEG_FIRST_BYTES: readonly number[] = [0xff, 0xd8, 0xff];
const PHOTO_NAME_PREFIX: string = 'foto-';
const PHOTO_NUMBER_DIGITS: number = 2;
const PHOTO_NUMBER_PATTERN: RegExp = /^foto-(\d+)\./;
/* A photo never changes under its id, and only its owner's browser may keep it. */
const PHOTO_CACHE_CONTROL: string = 'private, max-age=86400, immutable';
/* What a submission holds besides its photos, for the one the route has to create. */
const EMPTY_SUBMISSION_FIELDS = { answers: {}, choices: {}, url: '', typing: null };

function contentTypeOf(req: NextApiRequest): string {
  return (req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
}

function isJpeg(bytes: Buffer): boolean {
  return JPEG_FIRST_BYTES.every((byte, index) => bytes[index] === byte);
}

/** The photo the request carries: a JPEG no heavier than the limit. */
async function photoBytesOf(req: NextApiRequest): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let byteCount: number = 0;
  if (contentTypeOf(req) !== PHOTO_CONTENT_TYPE) throw new DeliverableApiError('unsupportedType');
  for await (const chunk of req) {
    const chunkBytes: Buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    byteCount += chunkBytes.length;
    if (byteCount > PHOTO_MAX_BYTES) throw new DeliverableApiError('tooLarge');
    chunks.push(chunkBytes);
  }
  const bytes = Buffer.concat(chunks);
  if (bytes.length === 0) throw new DeliverableApiError('badRequest');
  if (!isJpeg(bytes)) throw new DeliverableApiError('unsupportedType');
  return bytes;
}

/** `foto-03.jpg` after `foto-02.jpg`: the folder in Drive lists the photos in the order they came. */
function nextPhotoName(storedPhotos: readonly SubmissionPhoto[]): string {
  const usedNumbers = storedPhotos.map((photo) => Number(PHOTO_NUMBER_PATTERN.exec(photo.name)?.[1] ?? 0));
  const nextNumber = Math.max(0, ...usedNumbers) + 1;
  return `${PHOTO_NAME_PREFIX}${String(nextNumber).padStart(PHOTO_NUMBER_DIGITS, '0')}.${PHOTO_FILE_EXTENSION}`;
}

/** What every change of the photos writes: the list, and the server's clock as the save time,
    which is what says whether the submission came late. */
function photosChange(student: DecodedIdToken, photos: SubmissionPhoto[]) {
  return {
    displayName: displayNameOf(student),
    email: student.email ?? '',
    photos,
    savedAt: FieldValue.serverTimestamp(),
  };
}

async function submissionWithAddedPhoto(
  db: Firestore,
  deliverableId: string,
  student: DecodedIdToken,
  folderId: string,
  addedPhoto: SubmissionPhoto
): Promise<SubmissionPhoto[]> {
  const submissionDoc = submissionRef(db, deliverableId, student.uid);
  return db.runTransaction(async (transaction) => {
    const stored = await transaction.get(submissionDoc);
    const storedPhotos = storedPhotosOf(stored);
    // Checked again here: two uploads at once both passed the check made before storing the file.
    if (storedPhotos.length >= PHOTO_MAX_COUNT) throw new DeliverableApiError('tooManyPhotos');
    const photos = [...storedPhotos, addedPhoto];
    const firstSaveFields = stored.exists ? {} : { ...EMPTY_SUBMISSION_FIELDS, firstSavedAt: FieldValue.serverTimestamp() };
    transaction.set(submissionDoc, { ...firstSaveFields, ...photosChange(student, photos), driveFolderId: folderId }, { merge: true });
    return photos;
  });
}

async function submissionWithoutPhoto(db: Firestore, deliverableId: string, student: DecodedIdToken, removedPhotoId: string): Promise<SubmissionPhoto[]> {
  const submissionDoc = submissionRef(db, deliverableId, student.uid);
  return db.runTransaction(async (transaction) => {
    const storedPhotos = storedPhotosOf(await transaction.get(submissionDoc));
    const photos = storedPhotos.filter((photo) => photo.id !== removedPhotoId);
    if (photos.length === storedPhotos.length) throw new DeliverableApiError('notFound');
    transaction.set(submissionDoc, photosChange(student, photos), { merge: true });
    return photos;
  });
}

/** Has Claude read a photo that was just stored, and keeps the text for the teacher: in the
    proposal and in the summary file of the student's folder. It runs after the upload answered,
    so a failure here is logged and costs the student nothing: the teacher's page can still ask
    for the text later. */
async function transcribeUploadedPhoto(db: Firestore, deliverableDoc: DocumentSnapshot, uid: string, photo: SubmissionPhoto, bytes: Buffer): Promise<void> {
  try {
    if (!(await reservedUploadTranscription(db, deliverableDoc.id, uid))) return;
    const transcription = await transcribedPhoto({ bytes, contentType: PHOTO_CONTENT_TYPE });
    await storeTranscription(db, deliverableDoc.id, uid, photo.id, transcription.value);
    await refreshSummaryFile(db, deliverableDoc, uid);
  } catch (error) {
    console.error('Could not transcribe an uploaded photo', error);
  }
}

async function uploadPhoto(req: NextApiRequest, db: Firestore, student: DecodedIdToken): Promise<SubmissionPhoto[]> {
  const deliverableId = requiredDocId(req, PHOTO_DELIVERABLE_PARAM);
  const deliverableDoc = await submittablePhotoDeliverable(db, deliverableId, student);
  const storedPhotos = storedPhotosOf(await submissionRef(db, deliverableId, student.uid).get());
  if (storedPhotos.length >= PHOTO_MAX_COUNT) throw new DeliverableApiError('tooManyPhotos');
  const bytes = await photoBytesOf(req);
  const folderId = await studentFolderId(db, deliverableDoc, student);
  const name = nextPhotoName(storedPhotos);
  const fileId = await createDriveFile({ folderId, name, contentType: PHOTO_CONTENT_TYPE, bytes });
  const addedPhoto: SubmissionPhoto = { id: fileId, name, sizeBytes: bytes.length, uploadedAtMs: Date.now() };
  let photos: SubmissionPhoto[];
  try {
    photos = await submissionWithAddedPhoto(db, deliverableId, student, folderId, addedPhoto);
  } catch (error) {
    // The file is stored and no submission lists it: nobody would ever see it on the platform.
    await trashDriveFile(fileId).catch((trashError) => console.error('Could not trash an unlisted photo', trashError));
    throw error;
  }
  // Not awaited: the student's next photo does not wait for Claude to read this one.
  if (isAiConfigured()) waitUntil(transcribeUploadedPhoto(db, deliverableDoc, student.uid, addedPhoto, bytes));
  return photos;
}

async function removePhoto(req: NextApiRequest, db: Firestore, student: DecodedIdToken): Promise<SubmissionPhoto[]> {
  const deliverableId = requiredDocId(req, PHOTO_DELIVERABLE_PARAM);
  const removedPhotoId = requiredDocId(req, PHOTO_ID_PARAM);
  await submittablePhotoDeliverable(db, deliverableId, student);
  const photos = await submissionWithoutPhoto(db, deliverableId, student, removedPhotoId);
  // The submission no longer lists it, which is what the student asked for; a file left in the
  // folder is for the teacher to see there, not a reason to tell the student it failed.
  await trashDriveFile(removedPhotoId).catch((trashError) => console.error('Could not trash a removed photo', trashError));
  return photos;
}

/** A photo's file, for the student it belongs to or for a teacher. */
async function readablePhoto(req: NextApiRequest, db: Firestore, caller: DecodedIdToken): Promise<DriveFileContent> {
  const deliverableId = requiredDocId(req, PHOTO_DELIVERABLE_PARAM);
  const photoId = requiredDocId(req, PHOTO_ID_PARAM);
  const ownerUid = queryText(req, PHOTO_OWNER_PARAM) || caller.uid;
  if (ownerUid.includes('/')) throw new DeliverableApiError('badRequest');
  if (ownerUid !== caller.uid && !(await isTeacher(db, caller.uid))) throw new DeliverableApiError('forbidden');
  const submissionDoc = await submissionRef(db, deliverableId, ownerUid).get();
  // Only a file that submission lists: the Drive token reaches every file the platform ever stored.
  if (!storedPhotosOf(submissionDoc).some((photo) => photo.id === photoId)) throw new DeliverableApiError('notFound');
  return readDriveFile(photoId);
}

export default async function deliverablePhotoRoute(req: NextApiRequest, res: NextApiResponse): Promise<void> {
  try {
    if (!isFirebaseAdminConfigured() || !isDriveConfigured()) throw new DeliverableApiError('serverNotConfigured');
    const db = getAdminDb();
    const caller = await verifiedCaller(req);
    if (req.method === 'POST') {
      res.status(200).json({ photos: await uploadPhoto(req, db, caller) });
    } else if (req.method === 'DELETE') {
      res.status(200).json({ photos: await removePhoto(req, db, caller) });
    } else if (req.method === 'GET') {
      const photo = await readablePhoto(req, db, caller);
      res.setHeader('Content-Type', PHOTO_CONTENT_TYPE);
      res.setHeader('Cache-Control', PHOTO_CACHE_CONTROL);
      res.status(200).send(photo.bytes);
    } else {
      throw new DeliverableApiError('badRequest');
    }
  } catch (error) {
    const routeError = routeErrorOf(error, 'Deliverable photo route');
    res.status(routeError.status).json({ error: routeError.code });
  }
}
