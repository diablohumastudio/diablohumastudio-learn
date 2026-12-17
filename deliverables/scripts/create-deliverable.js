#!/usr/bin/env node
/* Crea una entrega (colección `deliverables`) como borrador a partir de un JSON, para no teclear
   las preguntas en el formulario. Usa la cuenta de servicio de .env.local (FIREBASE_SERVICE_ACCOUNT)
   y escribe saltándose las reglas. El borrador no lo ve ningún estudiante: el docente lo abre desde
   su página, /teacher/deliverable/<id>, con el botón Abrir, como uno creado en el formulario.

   Uso, desde la raíz del repo:
     node deliverables/scripts/create-deliverable.js <ruta/entrega.json> [--dry-run]

   El JSON lleva los campos del formulario; los que falten toman el valor por defecto:
     {
       "title": "Lección · Game Syncs",
       "courseSlug": "wwise-unreal",
       "role": "exam",                       "homework" | "exam"; dónde se lista
       "kind": "text",                       "text" | "repo" | "docLink" | "photos"; qué entrega el estudiante
       "guideUrl": "",                       enlace a la guía, o vacío
       "instructions": "",                   texto sobre el formulario, o vacío; una línea que solo tenga
                                             ![descripción](ruta/figura.svg), con la ruta relativa a
                                             este JSON, sube esa imagen y deja en su lugar su dirección
       "questions": [                        solo kind text; cada una recibe su id al crearse
         { "text": "¿…?", "points": 1.5, "maxChars": null },     escrita
         { "bankQuestionId": "x-wu-001", "points": 1 }           de opción múltiple: una pregunta activa
       ],                                    del banco, de práctica o solo de examen; sus cuatro opciones
                                             se sacan del banco al abrir la entrega
       "maxScore": 10,                       kinds de enlace y de fotos; en texto es la suma de los puntos
       "rubric": "",                         solo kind photos: los criterios y cuánto vale cada uno
       "referenceText": "",                  solo kind photos: lo que dice una entrega completa, o vacío
       "referenceFile": "resumen.md",        en lugar de referenceText: un archivo de texto, con la ruta
                                             relativa a este JSON, cuyo contenido es el texto de referencia
       "durationMinutes": 30,                rol exam: minutos desde que se abre
       "deadline": "2026-11-15T23:59",       rol homework: cierre en hora local, o null
       "assignedUids": []                    vacío: para todos los inscritos en el curso
     }

   Las imágenes se guardan en Vercel Blob igual que desde el formulario (docs/deliverables.md): las
   de mapa de bits, reducidas a 1600 px de ancho y en WebP; las SVG y GIF, tal cual. Subirlas pide
   BLOB_STORE_ID y VERCEL_OIDC_TOKEN en .env.local y la carpeta enlazada con la CLI de Vercel. */
const fs = require('fs');
const path = require('path');
const { roundScore } = require('./scoring');

const repoRoot = path.resolve(__dirname, '..', '..');
const projectRequire = require('module').createRequire(path.join(repoRoot, 'package.json'));
projectRequire('@next/env').loadEnvConfig(repoRoot);
const { cert, initializeApp } = projectRequire('firebase-admin/app');
const { FieldValue, Timestamp, getFirestore } = projectRequire('firebase-admin/firestore');

const ROLES = ['homework', 'exam'];
const KINDS = ['text', 'repo', 'docLink', 'photos'];
const DEFAULT_MAX_SCORE = 10;
const DEFAULT_QUESTION_POINTS = 1;
const DEFAULT_DURATION_MINUTES = 90;
const QUESTION_ID_LENGTH = 6;
/* Los mismos valores que la ruta de subida (src/pages/api/deliverable/image.ts). */
const IMAGE_FOLDER = 'deliverables';
const IMAGE_MAX_WIDTH = 1600;
const OPTIMIZED_FORMAT = 'webp';
const OPTIMIZED_QUALITY = 80;
const OPTIMIZED_EXTENSIONS = ['.png', '.jpg', '.jpeg', '.webp', '.avif'];
const UNTOUCHED_CONTENT_TYPES = { '.svg': 'image/svg+xml', '.gif': 'image/gif' };
const IMAGE_LINE_PATTERN = /^!\[([^\]]*)\]\(([^)\s]+)\)$/;
const DEFAULT_BASE_NAME = 'image';
const BASE_NAME_MAX_LENGTH = 60;

const args = process.argv.slice(2);
const jsonPath = args.find((arg) => !arg.startsWith('--'));
const dryRun = args.includes('--dry-run');

if (!jsonPath) {
  console.error('Uso: node deliverables/scripts/create-deliverable.js <ruta/entrega.json> [--dry-run]');
  process.exit(1);
}
if (!process.env.FIREBASE_SERVICE_ACCOUNT) {
  console.error('Falta FIREBASE_SERVICE_ACCOUNT en .env.local (ver docs/exam.md).');
  process.exit(1);
}

function fail(message) {
  console.error(message);
  process.exit(1);
}

/* El mismo id opaco que da el formulario (newQuestionId en src/data/deliverable/types.ts). */
function newQuestionId() {
  return Array.from({ length: QUESTION_ID_LENGTH }, () => Math.floor(Math.random() * 36).toString(36)).join('');
}

function textOf(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function isPositive(value) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

function questionsOf(input) {
  if (input.kind !== 'text') return [];
  const stored = Array.isArray(input.questions) ? input.questions : [];
  if (stored.length === 0) fail('Una entrega de texto necesita al menos una pregunta.');
  return stored.map((question, index) => {
    const points = !question || question.points === undefined ? DEFAULT_QUESTION_POINTS : question.points;
    if (!isPositive(points)) fail(`La pregunta ${index + 1} necesita puntos mayores que cero.`);
    const bankQuestionId = textOf(question && question.bankQuestionId);
    // El enunciado de una de opción múltiple es el del banco: se copia al crear la entrega.
    if (bankQuestionId !== '') {
      return { id: newQuestionId(), type: 'choice', points, bankQuestionId, prompt: { en: '', es: '' }, options: [] };
    }
    const text = textOf(question && question.text);
    if (text === '') fail(`La pregunta ${index + 1} no tiene texto ni bankQuestionId.`);
    const maxChars = question.maxChars === undefined || question.maxChars === null ? null : question.maxChars;
    if (maxChars !== null && !(Number.isInteger(maxChars) && maxChars > 0)) {
      fail(`El límite de caracteres de la pregunta ${index + 1} debe ser un entero mayor que cero, o null.`);
    }
    return { id: newQuestionId(), type: 'written', text, maxChars, points };
  });
}

/* La pregunta del banco con ese id, esté en el de práctica o en el de solo examen; null si no existe. */
async function bankQuestionOf(db, bankQuestionId) {
  for (const collectionName of ['examQuestions', 'questions']) {
    const snapshot = await db.collection(collectionName).doc(bankQuestionId).get();
    if (snapshot.exists) return snapshot.data();
  }
  return null;
}

/* Pone en cada pregunta de opción múltiple el enunciado que el banco tiene ahora: es lo que el
   formulario muestra del borrador. Las opciones siguen vacías hasta que el docente abre la entrega. */
async function fillBankPrompts(db, questions) {
  for (const question of questions.filter((candidate) => candidate.type === 'choice')) {
    const bankQuestion = await bankQuestionOf(db, question.bankQuestionId);
    if (!bankQuestion || bankQuestion.retired) fail(`La pregunta ${question.bankQuestionId} no está activa en el banco.`);
    const prompt = bankQuestion.prompt || {};
    question.prompt = { en: textOf(prompt.en), es: textOf(prompt.es) };
  }
}

/* Las líneas de imagen del texto cuya dirección es un archivo de este equipo: las que ya apuntan a
   una dirección https se dejan como están. */
function localImagesOf(text, baseDir) {
  const localImages = [];
  text.split('\n').forEach((line, lineIndex) => {
    const imageMatch = IMAGE_LINE_PATTERN.exec(line.trim());
    if (!imageMatch || imageMatch[2].startsWith('https://')) return;
    if (/^[a-z]+:/i.test(imageMatch[2])) fail(`La imagen debe ser una dirección https o un archivo local: ${imageMatch[2]}`);
    const filePath = path.resolve(baseDir, imageMatch[2]);
    const extension = path.extname(filePath).toLowerCase();
    if (!fs.existsSync(filePath)) fail(`No existe la imagen: ${filePath}`);
    if (!OPTIMIZED_EXTENSIONS.includes(extension) && !UNTOUCHED_CONTENT_TYPES[extension]) {
      fail(`Formato de imagen no admitido (PNG, JPG, WebP, AVIF, GIF o SVG): ${filePath}`);
    }
    localImages.push({ lineIndex, description: imageMatch[1], filePath, extension });
  });
  return localImages;
}

function baseNameOf(filePath) {
  const baseName = path
    .basename(filePath, path.extname(filePath))
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, BASE_NAME_MAX_LENGTH);
  return baseName === '' ? DEFAULT_BASE_NAME : baseName;
}

async function storedImageUrl(localImage) {
  const { put, putImage } = projectRequire('@vercel/blob');
  const image = fs.readFileSync(localImage.filePath);
  const baseName = baseNameOf(localImage.filePath);
  const untouchedContentType = UNTOUCHED_CONTENT_TYPES[localImage.extension];
  if (untouchedContentType) {
    const stored = await put(`${IMAGE_FOLDER}/${baseName}${localImage.extension}`, image, {
      access: 'public',
      addRandomSuffix: true,
      contentType: untouchedContentType,
    });
    return stored.url;
  }
  const stored = await putImage(`${IMAGE_FOLDER}/${baseName}.${OPTIMIZED_FORMAT}`, image, {
    access: 'public',
    addRandomSuffix: true,
    optimizeImage: { width: IMAGE_MAX_WIDTH, quality: OPTIMIZED_QUALITY, format: OPTIMIZED_FORMAT },
  });
  return stored.url;
}

/* El texto con cada imagen local ya subida y su línea apuntando a la dirección guardada. */
async function withUploadedImages(text, localImages) {
  if (localImages.length === 0) return text;
  if (!process.env.BLOB_STORE_ID) fail('Falta BLOB_STORE_ID en .env.local para subir las imágenes (ver docs/deliverables.md).');
  const lines = text.split('\n');
  for (const localImage of localImages) {
    const url = await storedImageUrl(localImage);
    lines[localImage.lineIndex] = `![${localImage.description}](${url})`;
    console.log(`  Imagen subida: ${path.basename(localImage.filePath)} → ${url}`);
  }
  return lines.join('\n');
}

/* Con qué se califican las fotos (private/gradingGuide): los estudiantes no lo leen nunca. Null en
   los demás tipos. */
function gradingGuideOf(input, baseDir) {
  if (input.kind !== 'photos') return null;
  const referenceFile = textOf(input.referenceFile);
  if (referenceFile === '') return { rubric: textOf(input.rubric), referenceText: textOf(input.referenceText) };
  if (textOf(input.referenceText) !== '') fail('Usa referenceText o referenceFile, no los dos.');
  const referencePath = path.resolve(baseDir, referenceFile);
  if (!fs.existsSync(referencePath)) fail(`No existe el archivo de referencia: ${referencePath}`);
  return { rubric: textOf(input.rubric), referenceText: fs.readFileSync(referencePath, 'utf8').trim() };
}

function deadlineOf(input) {
  if (input.role !== 'homework' || input.deadline === undefined || input.deadline === null) return null;
  const ms = new Date(input.deadline).getTime();
  if (Number.isNaN(ms)) fail(`El cierre no es una fecha válida: ${input.deadline}`);
  return Timestamp.fromMillis(ms);
}

/* Los mismos campos y valores por defecto que guarda el formulario (toStoredSettings en
   src/components/deliverable/deliverables.ts), más el estado de borrador. */
function documentOf(input) {
  const title = textOf(input.title);
  const courseSlug = textOf(input.courseSlug);
  if (title === '') fail('Falta el título.');
  if (courseSlug === '') fail('Falta courseSlug.');
  if (!ROLES.includes(input.role)) fail(`role debe ser uno de: ${ROLES.join(', ')}.`);
  if (!KINDS.includes(input.kind)) fail(`kind debe ser uno de: ${KINDS.join(', ')}.`);
  const guideUrl = textOf(input.guideUrl);
  if (guideUrl !== '' && !/^https?:\/\//.test(guideUrl)) fail('guideUrl debe ser una dirección https completa, o vacío.');
  const questions = questionsOf(input);
  const maxScore = input.kind === 'text' ? roundScore(questions.reduce((sum, question) => sum + question.points, 0)) : input.maxScore ?? DEFAULT_MAX_SCORE;
  if (!isPositive(maxScore)) fail('La nota máxima debe ser mayor que cero.');
  const durationMinutes = input.durationMinutes ?? DEFAULT_DURATION_MINUTES;
  if (!(Number.isInteger(durationMinutes) && durationMinutes > 0)) fail('durationMinutes debe ser un entero mayor que cero.');
  const assignedUids = Array.isArray(input.assignedUids) ? input.assignedUids.filter((uid) => typeof uid === 'string') : [];
  return {
    title,
    courseSlug,
    role: input.role,
    kind: input.kind,
    guideUrl,
    instructions: textOf(input.instructions),
    questions,
    maxScore,
    durationMinutes,
    deadline: deadlineOf(input),
    assignedUids,
    forEveryone: assignedUids.length === 0,
    status: 'draft',
    createdAt: FieldValue.serverTimestamp(),
  };
}

(async () => {
  const input = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
  const document = documentOf(input);
  const jsonDir = path.dirname(path.resolve(jsonPath));
  const gradingGuide = gradingGuideOf(input, jsonDir);
  const localImages = localImagesOf(document.instructions, jsonDir);
  console.log(`${document.role === 'exam' ? 'Lección' : 'Deber'} de entrega «${document.title}» · ${document.courseSlug} · ${document.kind}`);
  document.questions.forEach((question, index) => {
    const shown = question.type === 'choice' ? `[opción múltiple · pregunta ${question.bankQuestionId} del banco]` : question.text;
    console.log(`  ${index + 1}. (${question.points} pts) ${shown}`);
  });
  console.log(`  Nota máxima ${document.maxScore}${document.role === 'exam' ? ` · ${document.durationMinutes} minutos` : ''}`);
  localImages.forEach((localImage) => console.log(`  Imagen por subir: ${localImage.filePath}`));
  if (gradingGuide) {
    console.log(`  Rúbrica: ${gradingGuide.rubric.length} caracteres · Texto de referencia: ${gradingGuide.referenceText.length} caracteres`);
  }
  if (dryRun) {
    console.log('[dry-run] No se escribió ni se subió nada.');
    process.exit(0);
  }
  document.instructions = await withUploadedImages(document.instructions, localImages);
  const serviceAccount = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT.replace(/\r?\n/g, '\\n'));
  const db = getFirestore(initializeApp({ credential: cert(serviceAccount) }));
  await fillBankPrompts(db, document.questions);
  const created = db.collection('deliverables').doc();
  const batch = db.batch();
  batch.set(created, document);
  if (gradingGuide) batch.set(created.collection('private').doc('gradingGuide'), gradingGuide);
  await batch.commit();
  console.log(`Borrador creado: deliverables/${created.id} → /teacher/deliverable/${created.id}`);
  process.exit(0);
})().catch((error) => {
  console.error('No se pudo crear la entrega:', error.message);
  process.exit(1);
});
