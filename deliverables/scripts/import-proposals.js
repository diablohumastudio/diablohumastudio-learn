#!/usr/bin/env node
/* Escribe las propuestas de una entrega de fotos desde el proposals.json que genera
   export-submissions.js, una vez rellenado en una sesión: lo que se leyó en cada foto y la nota
   propuesta con sus razones. Una propuesta no es una nota: solo la leen los docentes, en la página
   de la entrega de cada estudiante, y el estudiante no ve nada hasta que el docente guarda la
   revisión. Usa la cuenta de servicio de .env.local (FIREBASE_SERVICE_ACCOUNT), que escribe
   saltándose las reglas, así que revisa el archivo antes.

   Uso, desde la raíz del repo:
     node deliverables/scripts/import-proposals.js <id-de-la-entrega> <ruta/proposals.json> [--model <nombre>] [--dry-run]

   Cada objeto del JSON:
     { uid,
       photos: [{ photoId, transcription }],                 lo escrito en cada página, literal
       score,                                                 nota propuesta, o null si solo se transcribió
       criteria: [{ name, score, maxScore, reason }],         un objeto por criterio de la rúbrica
       comment,                                               para el estudiante: con él empieza la revisión
       teacherNotes }                                         solo para el docente: dudas, lo ilegible
   Los demás campos se ignoran. Un objeto sin transcripción, nota ni comentario no se escribe.
   --model deja dicho qué modelo hizo la propuesta. --dry-run muestra qué escribiría sin tocar nada.

   Además deja en la carpeta de Drive de cada estudiante, junto a sus fotos, el archivo
   transcripcion-y-propuesta.md, y lo reescribe si ya estaba. Pide el permiso de drive-auth.js en
   .env.local; sin él avisa y solo escribe en la plataforma. */
const fs = require('fs');
const path = require('path');
const { createFile, replaceFileContent, storedAccessToken } = require('./drive');
const { maxScoreOf } = require('./scoring');

const repoRoot = path.resolve(__dirname, '..', '..');
const projectRequire = require('module').createRequire(path.join(repoRoot, 'package.json'));
projectRequire('@next/env').loadEnvConfig(repoRoot);
const { cert, initializeApp } = projectRequire('firebase-admin/app');
const { FieldValue, getFirestore } = projectRequire('firebase-admin/firestore');

const SUMMARY_FILE = { name: 'transcripcion-y-propuesta.md', contentType: 'text/markdown' };
const PROPOSAL_SOURCE = 'session';
const USAGE = 'Uso: node deliverables/scripts/import-proposals.js <id-de-la-entrega> <ruta/proposals.json> [--model <nombre>] [--dry-run]';

const args = process.argv.slice(2);
const modelIndex = args.indexOf('--model');
const model = modelIndex === -1 ? '' : args[modelIndex + 1] || '';
const positional = args.filter((arg, index) => !arg.startsWith('--') && args[index - 1] !== '--model');
const [deliverableId, proposalsPath] = positional;
const dryRun = args.includes('--dry-run');

if (!deliverableId || !proposalsPath) {
  console.error(USAGE);
  process.exit(1);
}
if (!process.env.FIREBASE_SERVICE_ACCOUNT) {
  console.error('Falta FIREBASE_SERVICE_ACCOUNT en .env.local (ver docs/exam.md).');
  process.exit(1);
}
const serviceAccount = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT.replace(/\r?\n/g, '\\n'));
const db = getFirestore(initializeApp({ credential: cert(serviceAccount) }));

function fail(message) {
  console.error(message);
  process.exit(1);
}

function textOf(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function scoreOf(value) {
  return value === null || value === undefined || value === '' ? null : Number(value);
}

function isInRange(score, max) {
  return score === null || (!Number.isNaN(score) && score >= 0 && score <= max);
}

function nameOf(entry) {
  return entry.displayName || entry.email || entry.uid;
}

/* Lo que se leyó en cada foto, por id de foto, sin las que quedaron vacías. */
function transcriptionsOf(entry) {
  const transcriptions = {};
  for (const photo of Array.isArray(entry.photos) ? entry.photos : []) {
    const transcription = textOf(photo && photo.transcription);
    if (photo && typeof photo.photoId === 'string' && transcription !== '') transcriptions[photo.photoId] = transcription;
  }
  return transcriptions;
}

/* Los criterios con nombre; la nota de cada uno, dentro de lo que vale si la rúbrica le da un valor. */
function criteriaOf(entry) {
  const stored = Array.isArray(entry.criteria) ? entry.criteria : [];
  return stored
    .filter((criterion) => criterion && textOf(criterion.name) !== '')
    .map((criterion) => {
      const score = scoreOf(criterion.score);
      const maxScore = scoreOf(criterion.maxScore);
      if (maxScore !== null && Number.isNaN(maxScore)) fail(`${nameOf(entry)}: el máximo del criterio «${criterion.name}» no es un número.`);
      if (!isInRange(score, maxScore === null ? Infinity : maxScore)) fail(`${nameOf(entry)}: la nota del criterio «${criterion.name}» está fuera de rango.`);
      return { name: textOf(criterion.name), score, maxScore, reason: textOf(criterion.reason) };
    });
}

/* La propuesta que se guarda de un objeto del JSON, o null si no trae nada que guardar. La nota se
   propuso con las fotos que el objeto lista: con otras en la entrega, la página la marca como
   desactualizada. */
function proposalOf(entry, maxScore) {
  const transcriptions = transcriptionsOf(entry);
  const score = scoreOf(entry.score);
  const comment = textOf(entry.comment);
  const listedPhotoIds = (Array.isArray(entry.photos) ? entry.photos : []).map((photo) => photo && photo.photoId).filter((photoId) => typeof photoId === 'string');
  if (!isInRange(score, maxScore)) fail(`${nameOf(entry)}: la nota ${entry.score} está fuera de 0 a ${maxScore}.`);
  if (Object.keys(transcriptions).length === 0 && score === null && comment === '') return null;
  return {
    transcriptions,
    score,
    maxScore,
    criteria: criteriaOf(entry),
    comment,
    teacherNotes: textOf(entry.teacherNotes),
    scoredPhotoIds: score === null ? [] : listedPhotoIds,
    source: PROPOSAL_SOURCE,
    model,
  };
}

/* Un texto dentro de una celda de tabla de Markdown: en una línea y sin barras que la partan. */
function cellText(text) {
  return text.replace(/\n+/g, ' ').replace(/\|/g, '\\|');
}

function criterionRow(criterion) {
  const score = criterion.score === null ? '–' : String(criterion.score);
  const scoreText = criterion.maxScore === null ? score : `${score} / ${criterion.maxScore}`;
  return `| ${cellText(criterion.name)} | ${scoreText} | ${cellText(criterion.reason)} |`;
}

/* El archivo que queda en la carpeta de Drive del estudiante, junto a sus fotos: la propuesta de
   nota y lo que se leyó en cada página, en el orden de las fotos. */
function summaryMarkdown(deliverable, submission, proposal) {
  const photos = Array.isArray(submission.photos) ? submission.photos : [];
  const lines = [`# ${deliverable.title} · ${submission.displayName || submission.email || submission.uid}`, ''];
  lines.push('Propuesta hecha por la IA para el docente. La nota del estudiante es la que el docente guarda en la plataforma.', '');
  lines.push(`- Correo: ${submission.email || '-'}`);
  lines.push(`- Fotos: ${photos.length}`);
  lines.push(`- Propuesta: hecha en una sesión de Claude Code${proposal.model ? ` (${proposal.model})` : ''} el ${new Date().toLocaleString('es')}`);
  lines.push('', `## Nota propuesta: ${proposal.score === null ? 'sin nota todavía' : `${proposal.score} / ${proposal.maxScore}`}`);
  if (proposal.criteria.length > 0) {
    lines.push('', '| Criterio | Nota | Razón |', '| --- | --- | --- |', ...proposal.criteria.map(criterionRow));
  }
  if (proposal.teacherNotes !== '') lines.push('', '### Notas para el docente', '', proposal.teacherNotes);
  if (proposal.comment !== '') lines.push('', '### Comentario propuesto para el estudiante', '', proposal.comment);
  lines.push('', '## Transcripción');
  photos.forEach((photo, index) => {
    lines.push('', `### Foto ${index + 1} (${photo.name})`, '', proposal.transcriptions[photo.id] || '_Sin transcribir_');
  });
  return lines.join('\n') + '\n';
}

/* Deja el resumen en la carpeta del estudiante y devuelve su id en Drive. Si ya había uno, le
   cambia el contenido; si ese archivo ya no se puede cambiar (el docente lo borró), crea otro. */
async function storedSummaryFileId(driveAccessToken, submission, previousFileId, markdown) {
  const content = { contentType: SUMMARY_FILE.contentType, bytes: Buffer.from(markdown) };
  if (previousFileId) {
    try {
      await replaceFileContent(driveAccessToken, previousFileId, content);
      return previousFileId;
    } catch (error) {
      console.error(`  No se pudo reescribir el resumen anterior (${error.message}): se crea uno nuevo.`);
    }
  }
  return createFile(driveAccessToken, { folderId: submission.driveFolderId, name: SUMMARY_FILE.name, ...content });
}

/* Las fotos del JSON que la entrega ya no lista: el estudiante las quitó después de exportar. */
function removedPhotoIds(proposal, submission) {
  const currentPhotoIds = (Array.isArray(submission.photos) ? submission.photos : []).map((photo) => photo.id);
  return Object.keys(proposal.transcriptions).filter((photoId) => !currentPhotoIds.includes(photoId));
}

(async () => {
  const deliverableRef = db.collection('deliverables').doc(deliverableId);
  const deliverableSnapshot = await deliverableRef.get();
  if (!deliverableSnapshot.exists) fail(`No existe la entrega ${deliverableId}.`);
  const deliverable = deliverableSnapshot.data();
  if (deliverable.kind !== 'photos') fail(`La entrega ${deliverableId} no es de fotos: solo esas llevan propuestas.`);
  const maxScore = maxScoreOf(deliverable);
  const entries = JSON.parse(fs.readFileSync(proposalsPath, 'utf8'));
  if (!Array.isArray(entries)) fail('El archivo debe ser una lista de propuestas.');
  const driveAccessToken = dryRun ? null : await storedAccessToken();
  if (!dryRun && driveAccessToken === null) {
    console.error('Sin permiso de Drive en .env.local (deliverables/scripts/drive-auth.js): el resumen no se deja en Drive.');
  }

  let written = 0;
  for (const entry of entries) {
    if (!entry || typeof entry.uid !== 'string') fail('Cada propuesta necesita uid.');
    const proposal = proposalOf(entry, maxScore);
    if (proposal === null) continue;
    const submissionSnapshot = await deliverableRef.collection('submissions').doc(entry.uid).get();
    if (!submissionSnapshot.exists) fail(`${nameOf(entry)}: no tiene entrega guardada en ${deliverableId}.`);
    const submission = { uid: entry.uid, ...submissionSnapshot.data() };
    const removedCount = removedPhotoIds(proposal, submission).length;
    const scoreText = proposal.score === null ? 'sin nota' : `${proposal.score} / ${maxScore}`;
    const staleText = removedCount > 0 ? ` · ${removedCount} fotos ya no están en la entrega: saldrá como desactualizada` : '';
    console.log(`${nameOf(entry)}: ${scoreText} · ${Object.keys(proposal.transcriptions).length} fotos transcritas · ${proposal.criteria.length} criterios${staleText}`);
    written += 1;
    if (dryRun) continue;
    const proposalRef = deliverableRef.collection('proposals').doc(entry.uid);
    const previousFileId = (await proposalRef.get()).get('summaryFileId') || '';
    const canStoreSummary = driveAccessToken !== null && typeof submission.driveFolderId === 'string' && submission.driveFolderId !== '';
    const summaryFileId = canStoreSummary
      ? await storedSummaryFileId(driveAccessToken, submission, previousFileId, summaryMarkdown(deliverable, submission, proposal))
      : previousFileId;
    await proposalRef.set({ ...proposal, summaryFileId, proposedAt: FieldValue.serverTimestamp() });
  }
  console.log(dryRun ? `[dry-run] Se escribirían ${written} propuestas.` : `${written} propuestas escritas.`);
  process.exit(0);
})().catch((error) => {
  console.error('La importación falló:', error.message);
  process.exit(1);
});
