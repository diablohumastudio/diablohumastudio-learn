#!/usr/bin/env node
/* Conecta la plataforma con el Google Drive del docente, una sola vez: pide el permiso en el
   navegador, crea la carpeta raíz donde irán las entregas y guarda en .env.local el token de
   refresco y el id de esa carpeta. No los muestra en pantalla: son secretos.

   El permiso es `drive.file`: la plataforma solo ve y cambia lo que ella misma crea, así que la
   carpeta raíz la crea este script y no el docente a mano. Si ya hay una carpeta raíz en
   .env.local y el permiso nuevo la alcanza, se conserva.

   Antes, en Google Cloud y con la cuenta dueña del Drive (docs/deliverables.md, «Setup»): un
   proyecto con Google Drive API activada, la pantalla de consentimiento con Audience «Internal» y
   un cliente OAuth de tipo «Desktop app», cuyo id y secreto van en .env.local como
   GOOGLE_DRIVE_CLIENT_ID y GOOGLE_DRIVE_CLIENT_SECRET.

   Uso, desde la raíz del repo:
     node deliverables/scripts/drive-auth.js [--folder-name "<nombre>"]   pide el permiso
     node deliverables/scripts/drive-auth.js --check                       comprueba lo ya guardado

   Las dos formas terminan creando, leyendo y mandando a la papelera un archivo de prueba en la
   carpeta raíz. Después hay que copiar las cuatro variables GOOGLE_DRIVE_* a Vercel. */
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const path = require('path');
const { execFile } = require('child_process');
const {
  DRIVE_ENV,
  DRIVE_SCOPE,
  accessTokenOf,
  createFile,
  createFolder,
  driveClientFromEnv,
  readFile,
  tokensFor,
  trashFile,
  usableFolderName,
} = require('./drive');

const repoRoot = path.resolve(__dirname, '..', '..');
const projectRequire = require('module').createRequire(path.join(repoRoot, 'package.json'));
projectRequire('@next/env').loadEnvConfig(repoRoot);

const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const ENV_FILE_PATH = path.join(repoRoot, '.env.local');
const DEFAULT_ROOT_FOLDER_NAME = 'Entregas learn.diablohumastudio.com';
const FOLDER_LINK_PREFIX = 'https://drive.google.com/drive/folders/';
/* Google solo acepta en un cliente «Desktop app» la vuelta a esta dirección de la propia máquina. */
const LOOPBACK_HOST = '127.0.0.1';
const CONSENT_TIMEOUT_MS = 5 * 60 * 1000;
const CODE_VERIFIER_BYTES = 48;
const STATE_BYTES = 16;
const BROWSER_COMMANDS = { darwin: 'open', linux: 'xdg-open' };
const CHECK_FILE = { name: 'comprobacion-de-la-plataforma.txt', contentType: 'text/plain', text: 'ok' };
const CONSENT_DONE_PAGE = '<meta charset="utf-8"><p>Permiso recibido. Ya puedes cerrar esta pestaña y volver a la terminal.</p>';
const CONSENT_FAILED_PAGE = '<meta charset="utf-8"><p>No se recibió el permiso. Vuelve a la terminal.</p>';

const args = process.argv.slice(2);
const checkOnly = args.includes('--check');
const folderNameIndex = args.indexOf('--folder-name');
const rootFolderName = folderNameIndex === -1 ? DEFAULT_ROOT_FOLDER_NAME : args[folderNameIndex + 1];

function fail(message) {
  console.error(message);
  process.exit(1);
}

if (!rootFolderName || rootFolderName.startsWith('--')) fail('--folder-name necesita el nombre de la carpeta.');

function base64Url(bytes) {
  return bytes.toString('base64url');
}

function requiredClient() {
  const client = driveClientFromEnv();
  if (!client) {
    fail(
      `Faltan ${DRIVE_ENV.clientId} y ${DRIVE_ENV.clientSecret} en .env.local: son el id y el secreto del ` +
        'cliente OAuth «Desktop app» de Google Cloud (docs/deliverables.md, «Setup»).',
    );
  }
  return client;
}

function consentUrl(client, redirectUri, state, codeVerifier) {
  const codeChallenge = base64Url(crypto.createHash('sha256').update(codeVerifier).digest());
  const params = new URLSearchParams({
    client_id: client.id,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: DRIVE_SCOPE,
    // Sin estos dos Google no da token de refresco, o solo lo da la primera vez que se consiente.
    access_type: 'offline',
    prompt: 'consent',
    state,
    code_challenge: codeChallenge,
    code_challenge_method: 'S256',
  });
  return `${AUTH_URL}?${params}`;
}

function openInBrowser(url) {
  const command = BROWSER_COMMANDS[process.platform];
  if (command) execFile(command, [url], () => {});
}

/* Levanta un servidor en esta máquina, abre el consentimiento de Google en el navegador y espera
   a que Google vuelva con el código. Devuelve el código y la dirección de vuelta, que el canje
   pide repetir. */
function consentedCode(client) {
  const state = base64Url(crypto.randomBytes(STATE_BYTES));
  const codeVerifier = base64Url(crypto.randomBytes(CODE_VERIFIER_BYTES));
  return new Promise((resolve, reject) => {
    let redirectUri = '';
    const server = http.createServer((request, response) => {
      const answer = new URL(request.url, redirectUri).searchParams;
      if (answer.get('state') !== state) {
        response.writeHead(404).end();
        return;
      }
      const code = answer.get('code');
      response.writeHead(200, { 'Content-Type': 'text/html' }).end(code ? CONSENT_DONE_PAGE : CONSENT_FAILED_PAGE);
      clearTimeout(timeout);
      server.close();
      if (code) resolve({ code, codeVerifier, redirectUri });
      else reject(new Error(`Google no dio el permiso: ${answer.get('error') || 'sin código'}.`));
    });
    const timeout = setTimeout(() => {
      server.close();
      reject(new Error('Nadie dio el permiso en cinco minutos. Vuelve a correr el script.'));
    }, CONSENT_TIMEOUT_MS);
    server.listen(0, LOOPBACK_HOST, () => {
      redirectUri = `http://${LOOPBACK_HOST}:${server.address().port}`;
      const url = consentUrl(client, redirectUri, state, codeVerifier);
      console.log(`Abre esta dirección si el navegador no se abrió solo, y entra con la cuenta dueña del Drive:\n\n${url}\n`);
      openInBrowser(url);
    });
  });
}

async function consentedTokens(client) {
  const { code, codeVerifier, redirectUri } = await consentedCode(client);
  const tokens = await tokensFor(client, {
    grant_type: 'authorization_code',
    code,
    code_verifier: codeVerifier,
    redirect_uri: redirectUri,
  });
  if (!tokens.refresh_token) fail('Google no dio token de refresco. Quita el acceso de la app en myaccount.google.com/permissions y repite.');
  return tokens;
}

/* La carpeta raíz ya guardada, si el permiso la alcanza; si no, una nueva. */
async function rootFolderFor(accessToken) {
  const storedFolderId = process.env[DRIVE_ENV.rootFolderId];
  const storedFolderName = storedFolderId ? await usableFolderName(accessToken, storedFolderId) : null;
  if (storedFolderName !== null) return { id: storedFolderId, name: storedFolderName, isNew: false };
  return { id: await createFolder(accessToken, rootFolderName), name: rootFolderName, isNew: true };
}

/* Lo mismo que harán las rutas: crear un archivo en la carpeta raíz, leerlo y mandarlo a la papelera. */
async function checkRoundTrip(accessToken, rootFolderId) {
  const fileId = await createFile(accessToken, {
    folderId: rootFolderId,
    name: CHECK_FILE.name,
    contentType: CHECK_FILE.contentType,
    bytes: Buffer.from(CHECK_FILE.text),
  });
  const stored = await readFile(accessToken, fileId);
  await trashFile(accessToken, fileId);
  if (stored.bytes.toString() !== CHECK_FILE.text) fail('El archivo de prueba no volvió igual de Drive.');
}

function withEnvValue(envText, name, value) {
  const line = `${name}=${value}`;
  const storedLine = new RegExp(`^${name}=.*$`, 'm');
  if (storedLine.test(envText)) return envText.replace(storedLine, () => line);
  const separator = envText === '' || envText.endsWith('\n') ? '' : '\n';
  return `${envText}${separator}${line}\n`;
}

/* Cambia o añade esas variables en .env.local y deja lo demás como estaba. */
function saveEnvValues(values) {
  const storedText = fs.existsSync(ENV_FILE_PATH) ? fs.readFileSync(ENV_FILE_PATH, 'utf8') : '';
  const newText = Object.entries(values).reduce((envText, [name, value]) => withEnvValue(envText, name, value), storedText);
  fs.writeFileSync(ENV_FILE_PATH, newText);
}

async function authorize() {
  const client = requiredClient();
  const tokens = await consentedTokens(client);
  const rootFolder = await rootFolderFor(tokens.access_token);
  await checkRoundTrip(tokens.access_token, rootFolder.id);
  saveEnvValues({ [DRIVE_ENV.refreshToken]: tokens.refresh_token, [DRIVE_ENV.rootFolderId]: rootFolder.id });
  console.log(`Permiso guardado. Carpeta raíz ${rootFolder.isNew ? 'creada' : 'conservada'}: «${rootFolder.name}»`);
  console.log(`${FOLDER_LINK_PREFIX}${rootFolder.id}`);
  console.log(`Prueba de crear, leer y borrar un archivo: bien.`);
  console.log(`En .env.local quedaron ${DRIVE_ENV.refreshToken} y ${DRIVE_ENV.rootFolderId}.`);
  console.log(`Falta copiar a Vercel (Settings > Environment Variables) las cuatro: ${Object.values(DRIVE_ENV).join(', ')}.`);
}

async function checkStored() {
  const client = requiredClient();
  const refreshToken = process.env[DRIVE_ENV.refreshToken];
  const rootFolderId = process.env[DRIVE_ENV.rootFolderId];
  if (!refreshToken || !rootFolderId) fail(`Faltan ${DRIVE_ENV.refreshToken} o ${DRIVE_ENV.rootFolderId} en .env.local: corre el script sin --check.`);
  const accessToken = await accessTokenOf(client, refreshToken);
  const storedFolderName = await usableFolderName(accessToken, rootFolderId);
  if (storedFolderName === null) fail('El permiso no alcanza la carpeta raíz guardada, o está en la papelera: corre el script sin --check.');
  await checkRoundTrip(accessToken, rootFolderId);
  console.log(`Bien: el permiso sigue vigente y la plataforma crea, lee y borra archivos en «${storedFolderName}».`);
  console.log(`${FOLDER_LINK_PREFIX}${rootFolderId}`);
}

(checkOnly ? checkStored() : authorize()).catch((error) => fail(error.message));
