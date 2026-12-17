/* Lo que los scripts hacen en el Google Drive del docente: las mismas llamadas a la API de Drive
   que src/lib/drive.ts hace desde las rutas, con las mismas variables de .env.local y el mismo
   permiso (`drive.file`, que solo alcanza lo que la plataforma creó). Sin dependencias: usa el
   `fetch` de Node. */
const { randomUUID } = require('crypto');

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const FILES_URL = 'https://www.googleapis.com/drive/v3/files';
const UPLOAD_URL = 'https://www.googleapis.com/upload/drive/v3/files';
const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
const FOLDER_MIME_TYPE = 'application/vnd.google-apps.folder';
const JSON_CONTENT_TYPE = 'application/json; charset=UTF-8';
const DEFAULT_CONTENT_TYPE = 'application/octet-stream';
const NOT_FOUND_STATUS = 404;
const DRIVE_ENV = {
  clientId: 'GOOGLE_DRIVE_CLIENT_ID',
  clientSecret: 'GOOGLE_DRIVE_CLIENT_SECRET',
  refreshToken: 'GOOGLE_DRIVE_REFRESH_TOKEN',
  rootFolderId: 'GOOGLE_DRIVE_ROOT_FOLDER_ID',
};

/* El cliente OAuth que el docente creó en Google Cloud, o null si falta en .env.local. */
function driveClientFromEnv() {
  const id = process.env[DRIVE_ENV.clientId];
  const secret = process.env[DRIVE_ENV.clientSecret];
  return id && secret ? { id, secret } : null;
}

async function requireOk(response, action) {
  if (!response.ok) throw new Error(`Google no dejó ${action} (${response.status}): ${await response.text()}`);
  return response;
}

/* `grant` es lo que cambia entre pedir los primeros tokens, con el código de autorización, y
   renovar el de acceso, con el de refresco. */
async function tokensFor(client, grant) {
  const response = await fetch(TOKEN_URL, {
    method: 'POST',
    body: new URLSearchParams({ client_id: client.id, client_secret: client.secret, ...grant }),
  });
  return (await requireOk(response, 'obtener los tokens')).json();
}

async function accessTokenOf(client, refreshToken) {
  return (await tokensFor(client, { grant_type: 'refresh_token', refresh_token: refreshToken })).access_token;
}

function fileUrl(fileId) {
  return `${FILES_URL}/${encodeURIComponent(fileId)}`;
}

function driveFetch(accessToken, url, init = {}) {
  return fetch(url, { ...init, headers: { ...init.headers, Authorization: `Bearer ${accessToken}` } });
}

/* Sin carpeta madre, la carpeta nace en la raíz de «Mi unidad». */
async function createFolder(accessToken, name, parentFolderId = null) {
  const metadata = { name, mimeType: FOLDER_MIME_TYPE, ...(parentFolderId ? { parents: [parentFolderId] } : {}) };
  const response = await driveFetch(accessToken, `${FILES_URL}?fields=id`, {
    method: 'POST',
    headers: { 'Content-Type': JSON_CONTENT_TYPE },
    body: JSON.stringify(metadata),
  });
  return (await (await requireOk(response, 'crear la carpeta')).json()).id;
}

/* El nombre de la carpeta, o null si el permiso no la alcanza, no es una carpeta o está en la
   papelera. Drive contesta 404 tanto si no existe como si no la creó la plataforma. */
async function usableFolderName(accessToken, folderId) {
  const response = await driveFetch(accessToken, `${fileUrl(folderId)}?fields=name,mimeType,trashed`);
  if (response.status === NOT_FOUND_STATUS) return null;
  const folder = await (await requireOk(response, 'leer la carpeta')).json();
  return folder.mimeType === FOLDER_MIME_TYPE && !folder.trashed ? folder.name : null;
}

/* El cuerpo de una subida multipart: los metadatos del archivo en JSON y después sus bytes. */
function multipartBodyOf(metadata, file, boundary) {
  const metadataPart = `--${boundary}\r\nContent-Type: ${JSON_CONTENT_TYPE}\r\n\r\n${JSON.stringify(metadata)}\r\n`;
  const contentHeader = `--${boundary}\r\nContent-Type: ${file.contentType}\r\n\r\n`;
  return Buffer.concat([Buffer.from(metadataPart + contentHeader), file.bytes, Buffer.from(`\r\n--${boundary}--`)]);
}

/* `file`: { folderId, name, contentType, bytes }. Devuelve el id del archivo creado. */
async function createFile(accessToken, file) {
  // Al azar, para que los bytes del archivo no puedan contener el separador por casualidad.
  const boundary = `learn-${randomUUID()}`;
  const response = await driveFetch(accessToken, `${UPLOAD_URL}?uploadType=multipart&fields=id`, {
    method: 'POST',
    headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
    body: multipartBodyOf({ name: file.name, parents: [file.folderId] }, file, boundary),
  });
  return (await (await requireOk(response, 'crear el archivo')).json()).id;
}

async function readFile(accessToken, fileId) {
  const response = await requireOk(await driveFetch(accessToken, `${fileUrl(fileId)}?alt=media`), 'leer el archivo');
  return {
    bytes: Buffer.from(await response.arrayBuffer()),
    contentType: response.headers.get('content-type') || DEFAULT_CONTENT_TYPE,
  };
}

/* Cambia el contenido de un archivo que ya existe y le deja su id, su nombre y su carpeta.
   `content`: { contentType, bytes }. */
async function replaceFileContent(accessToken, fileId, content) {
  const response = await driveFetch(accessToken, `${UPLOAD_URL}/${encodeURIComponent(fileId)}?uploadType=media`, {
    method: 'PATCH',
    headers: { 'Content-Type': content.contentType },
    body: content.bytes,
  });
  await requireOk(response, 'cambiar el contenido del archivo');
}

/* El token de acceso con lo guardado en .env.local, o null si este equipo no tiene el permiso de
   Drive (deliverables/scripts/drive-auth.js). */
async function storedAccessToken() {
  const client = driveClientFromEnv();
  const refreshToken = process.env[DRIVE_ENV.refreshToken];
  return client && refreshToken ? accessTokenOf(client, refreshToken) : null;
}

/* A la papelera de Drive, de donde el docente todavía puede recuperarlo durante 30 días. */
async function trashFile(accessToken, fileId) {
  const response = await driveFetch(accessToken, fileUrl(fileId), {
    method: 'PATCH',
    headers: { 'Content-Type': JSON_CONTENT_TYPE },
    body: JSON.stringify({ trashed: true }),
  });
  await requireOk(response, 'mover el archivo a la papelera');
}

module.exports = {
  DRIVE_ENV,
  DRIVE_SCOPE,
  accessTokenOf,
  createFile,
  createFolder,
  driveClientFromEnv,
  readFile,
  replaceFileContent,
  storedAccessToken,
  tokensFor,
  trashFile,
  usableFolderName,
};
