import {
  DELIVERABLE_IMAGE_API_PATH,
  IMAGE_FILE_NAME_PARAM,
  IMAGE_MAX_BYTES,
  isUploadableImageType,
} from '../../data/deliverable/image';
import type { ImageUploadErrorCode } from '../../data/deliverable/image';
import { getFirebaseAuth } from '../../lib/firebase';

/* The browser's side of the image upload route (src/pages/api/deliverable/image.ts). */

const FILE_EXTENSION: RegExp = /\.[^.]+$/;

export class ImageUploadRequestError extends Error {
  code: ImageUploadErrorCode;

  constructor(code: ImageUploadErrorCode) {
    super(code);
    this.code = code;
  }
}

/** What a file is called without its extension: the description an image starts with. */
export function fileBaseName(file: File): string {
  return file.name.replace(FILE_EXTENSION, '');
}

/** Uploads the image and returns its public address. Teachers only: the route checks it. */
export async function uploadDeliverableImage(file: File): Promise<string> {
  const user = getFirebaseAuth().currentUser;
  if (!user) throw new ImageUploadRequestError('unauthenticated');
  if (!isUploadableImageType(file.type)) throw new ImageUploadRequestError('unsupportedType');
  if (file.size > IMAGE_MAX_BYTES) throw new ImageUploadRequestError('tooLarge');
  const params = new URLSearchParams({ [IMAGE_FILE_NAME_PARAM]: file.name });
  let response: Response;
  try {
    response = await fetch(`${DELIVERABLE_IMAGE_API_PATH}?${params.toString()}`, {
      method: 'POST',
      headers: { 'Content-Type': file.type, Authorization: `Bearer ${await user.getIdToken()}` },
      body: file,
    });
  } catch {
    throw new ImageUploadRequestError('network');
  }
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || typeof payload.url !== 'string') throw new ImageUploadRequestError(payload.error ?? 'internal');
  return payload.url;
}
