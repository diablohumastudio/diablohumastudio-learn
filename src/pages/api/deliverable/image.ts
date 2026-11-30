import { put, putImage } from '@vercel/blob';
import type { NextApiRequest, NextApiResponse } from 'next';
import {
  IMAGE_FILE_NAME_PARAM,
  IMAGE_MAX_BYTES,
  IMAGE_MAX_WIDTH,
  OPTIMIZED_IMAGE_TYPES,
  isUploadableImageType,
} from '../../../data/deliverable/image';
import type { ImageUploadErrorCode } from '../../../data/deliverable/image';
import { callerOf, teacherRef } from '../../../lib/apiAuth';
import { getAdminDb, isFirebaseAdminConfigured } from '../../../lib/firebaseAdmin';

/* A teacher uploads an image for the text of a deliverable (docs/deliverables.md). The file is
   the request body; the answer is the public address of the stored image. A raster image is
   scaled down and re-encoded here, once: the page then shows the stored file with a plain <img>,
   so showing it never spends Image Optimization. */

// The body is the file itself, not JSON: the route reads the stream.
export const config = { api: { bodyParser: false } };

type RouteErrorCode = Exclude<ImageUploadErrorCode, 'network'>;

const STATUS_BY_ERROR: Record<RouteErrorCode, number> = {
  unauthenticated: 401,
  notTeacher: 403,
  badRequest: 400,
  unsupportedType: 415,
  tooLarge: 413,
  serverNotConfigured: 503,
  internal: 500,
};
const IMAGE_FOLDER: string = 'deliverables';
const OPTIMIZED_FORMAT = 'webp';
const OPTIMIZED_QUALITY: number = 80;
const UNTOUCHED_EXTENSIONS: Record<string, string> = { 'image/svg+xml': 'svg', 'image/gif': 'gif' };
const DEFAULT_BASE_NAME: string = 'image';
const BASE_NAME_MAX_LENGTH: number = 60;
const FILE_EXTENSION: RegExp = /\.[^.]+$/;
const DIACRITICS: RegExp = /[̀-ͯ]/g;
const UNSAFE_NAME_CHARS: RegExp = /[^a-z0-9]+/g;
const OUTER_DASHES: RegExp = /^-+|-+$/g;

class ImageUploadError extends Error {
  code: RouteErrorCode;

  constructor(code: RouteErrorCode) {
    super(code);
    this.code = code;
  }
}

/** `putImage` only takes the store's OIDC connection, which Vercel adds with this variable. */
function isBlobConfigured(): boolean {
  return Boolean(process.env.BLOB_STORE_ID);
}

async function requireTeacherCaller(req: NextApiRequest): Promise<void> {
  const caller = await callerOf(req);
  if (!caller) throw new ImageUploadError('unauthenticated');
  const teacherDoc = await teacherRef(getAdminDb(), caller.uid).get();
  if (!teacherDoc.exists) throw new ImageUploadError('notTeacher');
}

function queryText(req: NextApiRequest, name: string): string {
  const value = req.query[name];
  return typeof value === 'string' ? value : '';
}

function contentTypeOf(req: NextApiRequest): string {
  return (req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
}

/** The file's own name, reduced to what is safe in an address; the store adds a random suffix. */
function baseNameOf(fileName: string): string {
  const baseName = fileName
    .replace(FILE_EXTENSION, '')
    .normalize('NFD')
    .replace(DIACRITICS, '')
    .toLowerCase()
    .replace(UNSAFE_NAME_CHARS, '-')
    .replace(OUTER_DASHES, '')
    .slice(0, BASE_NAME_MAX_LENGTH);
  return baseName === '' ? DEFAULT_BASE_NAME : baseName;
}

async function bodyOf(req: NextApiRequest): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let byteCount: number = 0;
  for await (const chunk of req) {
    const bytes: Buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    byteCount += bytes.length;
    if (byteCount > IMAGE_MAX_BYTES) throw new ImageUploadError('tooLarge');
    chunks.push(bytes);
  }
  if (byteCount === 0) throw new ImageUploadError('badRequest');
  return Buffer.concat(chunks);
}

/** The width is a ceiling: the optimizer scales a wider image down and never enlarges a narrower one. */
async function storedOptimizedUrl(image: Buffer, baseName: string): Promise<string> {
  const stored = await putImage(`${IMAGE_FOLDER}/${baseName}.${OPTIMIZED_FORMAT}`, image, {
    access: 'public',
    addRandomSuffix: true,
    optimizeImage: { width: IMAGE_MAX_WIDTH, quality: OPTIMIZED_QUALITY, format: OPTIMIZED_FORMAT },
  });
  return stored.url;
}

async function storedUntouchedUrl(image: Buffer, baseName: string, contentType: string): Promise<string> {
  const stored = await put(`${IMAGE_FOLDER}/${baseName}.${UNTOUCHED_EXTENSIONS[contentType]}`, image, {
    access: 'public',
    addRandomSuffix: true,
    contentType,
  });
  return stored.url;
}

async function storedImageUrl(req: NextApiRequest): Promise<string> {
  const contentType = contentTypeOf(req);
  if (!isUploadableImageType(contentType)) throw new ImageUploadError('unsupportedType');
  const image = await bodyOf(req);
  const baseName = baseNameOf(queryText(req, IMAGE_FILE_NAME_PARAM));
  if (OPTIMIZED_IMAGE_TYPES.includes(contentType)) return storedOptimizedUrl(image, baseName);
  return storedUntouchedUrl(image, baseName, contentType);
}

export default async function deliverableImageRoute(req: NextApiRequest, res: NextApiResponse): Promise<void> {
  try {
    if (req.method !== 'POST') throw new ImageUploadError('badRequest');
    if (!isFirebaseAdminConfigured() || !isBlobConfigured()) throw new ImageUploadError('serverNotConfigured');
    await requireTeacherCaller(req);
    res.status(200).json({ url: await storedImageUrl(req) });
  } catch (error) {
    const code: RouteErrorCode = error instanceof ImageUploadError ? error.code : 'internal';
    if (code === 'internal') console.error('Deliverable image upload failed', error);
    res.status(STATUS_BY_ERROR[code]).json({ error: code });
  }
}
