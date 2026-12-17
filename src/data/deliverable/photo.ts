/* The photos of a photo deliverable (docs/deliverables.md): what the browser and the route
   src/pages/api/deliverable/photo.ts agree on. Shared by both, so it holds neither Firebase nor
   Node types. */

export const DELIVERABLE_PHOTO_API_PATH: string = '/api/deliverable/photo';
export const PHOTO_DELIVERABLE_PARAM: string = 'deliverable';
export const PHOTO_ID_PARAM: string = 'photo';
/** Whose submission a photo is read from; left out, the caller's own. */
export const PHOTO_OWNER_PARAM: string = 'uid';

export const PHOTO_MAX_COUNT: number = 20;
/** The photo travels as the request body, and Vercel refuses a function body over 4.5 MB. */
export const PHOTO_MAX_BYTES: number = 4 * 1024 * 1024;
/** The browser scales a photo down to this on its long side before sending it: handwriting stays
    readable, and it is the most Claude's vision takes in at full detail. */
export const PHOTO_MAX_SIDE_PX: number = 2576;
/** Whatever the camera made, the browser re-encodes it to this before sending it. */
export const PHOTO_CONTENT_TYPE: string = 'image/jpeg';
export const PHOTO_FILE_EXTENSION: string = 'jpg';

/** Where the route keeps the ids of a deliverable's folders in the teacher's Drive: a document of
    the deliverable's `private` subcollection, which no student reads. */
export const DRIVE_FOLDERS_DOC_ID: string = 'drive';

/** What the deliverable routes answer when they refuse: the photo route and the one that asks
    Claude for a proposal. `network` only exists in the browser: the request never reached the
    route. `unreadable` too: the browser could not decode the file it was given. */
export type DeliverableApiErrorCode =
  | 'unauthenticated'
  | 'forbidden'
  | 'notEnrolled'
  | 'notOpened'
  | 'badRequest'
  | 'unsupportedType'
  | 'tooLarge'
  | 'tooManyPhotos'
  | 'notFound'
  | 'serverNotConfigured'
  | 'driveFailed'
  | 'noPhotos'
  | 'aiNotConfigured'
  | 'aiRefused'
  | 'aiFailed'
  | 'unreadable'
  | 'network'
  | 'internal';

/** The address a photo is read from. It answers only to its owner and to teachers, so the page
    asks for it with the account's token and cannot hand it to an `<img>` as it is. */
export function photoApiUrl(deliverableId: string, ownerUid: string, photoId: string): string {
  const params = new URLSearchParams({
    [PHOTO_DELIVERABLE_PARAM]: deliverableId,
    [PHOTO_OWNER_PARAM]: ownerUid,
    [PHOTO_ID_PARAM]: photoId,
  });
  return `${DELIVERABLE_PHOTO_API_PATH}?${params.toString()}`;
}
