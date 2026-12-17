import {
  DELIVERABLE_PHOTO_API_PATH,
  PHOTO_CONTENT_TYPE,
  PHOTO_DELIVERABLE_PARAM,
  PHOTO_ID_PARAM,
  PHOTO_MAX_BYTES,
  PHOTO_MAX_SIDE_PX,
  photoApiUrl,
} from '../../data/deliverable/photo';
import type { DeliverableApiErrorCode } from '../../data/deliverable/photo';
import type { SubmissionPhoto } from '../../data/deliverable/types';
import { getFirebaseAuth } from '../../lib/firebase';

/* The browser's side of the photo route (src/pages/api/deliverable/photo.ts): it prepares each
   photo before sending it, and reads a stored one with the account's token. The request made as
   the signed-in account is shared with the proposal route's side (proposalRequest.ts). */

/** Tried from the best down, until the photo fits in what the route takes. */
const JPEG_QUALITIES: readonly number[] = [0.85, 0.7, 0.55];
const PAYLOAD_TOO_LARGE_STATUS: number = 413;
const PAGE_COLOR: string = '#fff';

export class DeliverableRequestError extends Error {
  code: DeliverableApiErrorCode;

  constructor(code: DeliverableApiErrorCode) {
    super(code);
    this.code = code;
  }
}

export function requestErrorCodeOf(error: unknown): DeliverableApiErrorCode {
  return error instanceof DeliverableRequestError ? error.code : 'internal';
}

function loadedImage(address: string): Promise<HTMLImageElement> {
  const image = new Image();
  return new Promise((resolve, reject) => {
    image.onload = () => resolve(image);
    image.onerror = () => reject(new DeliverableRequestError('unreadable'));
    image.src = address;
  });
}

/** The picture drawn no larger than the route's limit on its long side, turned the way the
    camera held it: the browser applies the orientation the file declares when it decodes it. */
async function scaledCanvasOf(file: File): Promise<HTMLCanvasElement> {
  const fileAddress = URL.createObjectURL(file);
  try {
    const image = await loadedImage(fileAddress);
    const scale = Math.min(1, PHOTO_MAX_SIDE_PX / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');
    if (!context) throw new DeliverableRequestError('unreadable');
    canvas.width = Math.round(image.naturalWidth * scale);
    canvas.height = Math.round(image.naturalHeight * scale);
    // JPEG has no transparency: without a page under it, a transparent picture would come out black.
    context.fillStyle = PAGE_COLOR;
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas;
  } finally {
    URL.revokeObjectURL(fileAddress);
  }
}

function jpegOf(canvas: HTMLCanvasElement, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, PHOTO_CONTENT_TYPE, quality));
}

/** The photo as it travels: scaled down and encoded as JPEG, whatever the camera made. A phone
    photo weighs more than Vercel lets a request carry, so the browser makes it fit. */
async function photoForUpload(file: File): Promise<Blob> {
  const canvas = await scaledCanvasOf(file);
  for (const quality of JPEG_QUALITIES) {
    const jpeg = await jpegOf(canvas, quality);
    if (jpeg && jpeg.size <= PHOTO_MAX_BYTES) return jpeg;
  }
  throw new DeliverableRequestError('tooLarge');
}

/** The answer of the route to a request made as the signed-in account; an answer that is not a
    success becomes the error it names. */
export async function authorizedFetch(address: string, init: RequestInit = {}): Promise<Response> {
  const user = getFirebaseAuth().currentUser;
  let response: Response;
  if (!user) throw new DeliverableRequestError('unauthenticated');
  try {
    response = await fetch(address, { ...init, headers: { ...init.headers, Authorization: `Bearer ${await user.getIdToken()}` } });
  } catch {
    throw new DeliverableRequestError('network');
  }
  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    // Vercel itself refuses a body over its limit, before the route runs, and names no error.
    throw new DeliverableRequestError(payload.error ?? (response.status === PAYLOAD_TOO_LARGE_STATUS ? 'tooLarge' : 'internal'));
  }
  return response;
}

async function photosIn(response: Response): Promise<SubmissionPhoto[]> {
  const payload = await response.json().catch(() => ({}));
  if (!Array.isArray(payload.photos)) throw new DeliverableRequestError('internal');
  return payload.photos;
}

/** Sends one photo and returns the submission's photos as they are afterwards. */
export async function uploadDeliverablePhoto(deliverableId: string, file: File): Promise<SubmissionPhoto[]> {
  const photo = await photoForUpload(file);
  const params = new URLSearchParams({ [PHOTO_DELIVERABLE_PARAM]: deliverableId });
  const response = await authorizedFetch(`${DELIVERABLE_PHOTO_API_PATH}?${params.toString()}`, {
    method: 'POST',
    headers: { 'Content-Type': PHOTO_CONTENT_TYPE },
    body: photo,
  });
  return photosIn(response);
}

/** Takes a photo off the caller's submission and returns the ones that stay. */
export async function removeDeliverablePhoto(deliverableId: string, photoId: string): Promise<SubmissionPhoto[]> {
  const params = new URLSearchParams({ [PHOTO_DELIVERABLE_PARAM]: deliverableId, [PHOTO_ID_PARAM]: photoId });
  return photosIn(await authorizedFetch(`${DELIVERABLE_PHOTO_API_PATH}?${params.toString()}`, { method: 'DELETE' }));
}

/** A stored photo as an address this page can show. The caller revokes it when it is done. */
export async function fetchPhotoObjectUrl(deliverableId: string, ownerUid: string, photoId: string): Promise<string> {
  const response = await authorizedFetch(photoApiUrl(deliverableId, ownerUid, photoId));
  return URL.createObjectURL(await response.blob());
}
