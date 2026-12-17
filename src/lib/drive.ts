import { randomUUID } from 'crypto';

/* Server only (API routes). What students hand in as files lives in the teacher's Google Drive,
   and the platform writes there as the teacher, with the refresh token that
   deliverables/scripts/drive-auth.js asked for once. A service account would not do: it has no
   storage of its own in My Drive. The token carries the `drive.file` scope, which reaches only
   what the platform itself created, so every folder here descends from the root folder that the
   same script made. See docs/deliverables.md; deliverables/scripts/drive.js makes the same calls
   for the scripts. */

const TOKEN_URL: string = 'https://oauth2.googleapis.com/token';
const FILES_URL: string = 'https://www.googleapis.com/drive/v3/files';
const UPLOAD_URL: string = 'https://www.googleapis.com/upload/drive/v3/files';
const FOLDER_MIME_TYPE: string = 'application/vnd.google-apps.folder';
const JSON_CONTENT_TYPE: string = 'application/json; charset=UTF-8';
const DEFAULT_CONTENT_TYPE: string = 'application/octet-stream';
/* A token is asked for again this long before Google's own expiry, so none runs out mid-request. */
const TOKEN_EXPIRY_MARGIN_MS: number = 60 * 1000;

export type DriveFileContent = { bytes: Buffer; contentType: string };
export type NewDriveFile = DriveFileContent & { folderId: string; name: string };
type CachedAccessToken = { value: string; expiresAtMs: number };

let cachedAccessToken: CachedAccessToken | null = null;

export class DriveError extends Error {
  status: number;

  constructor(action: string, status: number, detail: string) {
    super(`Google Drive refused to ${action} (${status}): ${detail}`);
    this.status = status;
  }
}

export function isDriveConfigured(): boolean {
  return Boolean(
    process.env.GOOGLE_DRIVE_CLIENT_ID &&
      process.env.GOOGLE_DRIVE_CLIENT_SECRET &&
      process.env.GOOGLE_DRIVE_REFRESH_TOKEN &&
      process.env.GOOGLE_DRIVE_ROOT_FOLDER_ID,
  );
}

/** The folder every other one hangs from: made by drive-auth.js, so the token reaches it. */
export function driveRootFolderId(): string {
  return process.env.GOOGLE_DRIVE_ROOT_FOLDER_ID ?? '';
}

async function requireOk(response: Response, action: string): Promise<Response> {
  if (!response.ok) throw new DriveError(action, response.status, await response.text());
  return response;
}

async function renewedAccessToken(): Promise<CachedAccessToken> {
  const response = await fetch(TOKEN_URL, {
    method: 'POST',
    body: new URLSearchParams({
      client_id: process.env.GOOGLE_DRIVE_CLIENT_ID ?? '',
      client_secret: process.env.GOOGLE_DRIVE_CLIENT_SECRET ?? '',
      refresh_token: process.env.GOOGLE_DRIVE_REFRESH_TOKEN ?? '',
      grant_type: 'refresh_token',
    }),
  });
  const token = await (await requireOk(response, 'renew the access token')).json();
  return { value: token.access_token, expiresAtMs: Date.now() + token.expires_in * 1000 - TOKEN_EXPIRY_MARGIN_MS };
}

/* Kept between requests for as long as the server instance lives. */
async function accessToken(): Promise<string> {
  if (!cachedAccessToken || cachedAccessToken.expiresAtMs <= Date.now()) {
    cachedAccessToken = await renewedAccessToken();
  }
  return cachedAccessToken.value;
}

async function driveFetch(url: string, action: string, init: RequestInit = {}): Promise<Response> {
  const headers = { ...init.headers, Authorization: `Bearer ${await accessToken()}` };
  return requireOk(await fetch(url, { ...init, headers }), action);
}

function fileUrl(fileId: string): string {
  return `${FILES_URL}/${encodeURIComponent(fileId)}`;
}

/** The body of a multipart upload: the file's metadata as JSON, then its bytes. */
function multipartBodyOf(metadata: object, content: DriveFileContent, boundary: string): Uint8Array<ArrayBuffer> {
  const metadataPart = `--${boundary}\r\nContent-Type: ${JSON_CONTENT_TYPE}\r\n\r\n${JSON.stringify(metadata)}\r\n`;
  const contentHeader = `--${boundary}\r\nContent-Type: ${content.contentType}\r\n\r\n`;
  const parts = [Buffer.from(metadataPart + contentHeader), content.bytes, Buffer.from(`\r\n--${boundary}--`)];
  // Copied into a plain Uint8Array: the types of `fetch` refuse a Buffer, whose memory may be shared.
  return new Uint8Array(Buffer.concat(parts));
}

/** Creates a folder inside another one and answers its id. */
export async function createDriveFolder(parentFolderId: string, name: string): Promise<string> {
  const response = await driveFetch(`${FILES_URL}?fields=id`, 'create a folder', {
    method: 'POST',
    headers: { 'Content-Type': JSON_CONTENT_TYPE },
    body: JSON.stringify({ name, mimeType: FOLDER_MIME_TYPE, parents: [parentFolderId] }),
  });
  return (await response.json()).id;
}

/** Stores a file in a folder and answers its id. Two files of a folder may share a name. */
export async function createDriveFile(file: NewDriveFile): Promise<string> {
  // Random, so the bytes of a file cannot hold the boundary by accident.
  const boundary = `learn-${randomUUID()}`;
  const response = await driveFetch(`${UPLOAD_URL}?uploadType=multipart&fields=id`, 'create a file', {
    method: 'POST',
    headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
    body: multipartBodyOf({ name: file.name, parents: [file.folderId] }, file, boundary),
  });
  return (await response.json()).id;
}

export async function readDriveFile(fileId: string): Promise<DriveFileContent> {
  const response = await driveFetch(`${fileUrl(fileId)}?alt=media`, 'read a file');
  return {
    bytes: Buffer.from(await response.arrayBuffer()),
    contentType: response.headers.get('content-type') ?? DEFAULT_CONTENT_TYPE,
  };
}

/** Changes what a file holds and leaves its id, its name and its folder as they are. */
export async function replaceDriveFileContent(fileId: string, content: DriveFileContent): Promise<void> {
  await driveFetch(`${UPLOAD_URL}/${encodeURIComponent(fileId)}?uploadType=media`, 'replace the content of a file', {
    method: 'PATCH',
    headers: { 'Content-Type': content.contentType },
    body: new Uint8Array(content.bytes),
  });
}

/** Moves a file to the Drive's trash, where the teacher can still recover it for 30 days. */
export async function trashDriveFile(fileId: string): Promise<void> {
  await driveFetch(fileUrl(fileId), 'trash a file', {
    method: 'PATCH',
    headers: { 'Content-Type': JSON_CONTENT_TYPE },
    body: JSON.stringify({ trashed: true }),
  });
}
