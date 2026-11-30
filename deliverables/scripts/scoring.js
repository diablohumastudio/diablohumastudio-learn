/* Las preguntas de una entrega y lo que valen, leídas de su documento de Firestore tal cual está.
   Misma regla que src/components/deliverable/deliverables.ts: una pregunta sin puntos vale 1 y,
   si ninguna los tiene (entregas anteriores a los puntos), se reparten la nota máxima guardada.
   Una pregunta sin tipo es escrita; una de opción múltiple (`type: 'choice'`) viene del banco y sus
   textos son bilingües: aquí se leen en español, y en inglés si no lo hay. */
const DEFAULT_MAX_SCORE = 10;
const DEFAULT_QUESTION_POINTS = 1;
const SCORE_DECIMALS = 100;

function roundScore(value) {
  return Math.round(value * SCORE_DECIMALS) / SCORE_DECIMALS;
}

function isPoints(value) {
  return typeof value === 'number' && value > 0;
}

function isStoredQuestion(question) {
  if (!question || typeof question.id !== 'string') return false;
  return question.type === 'choice' ? typeof question.bankQuestionId === 'string' : typeof question.text === 'string';
}

function localizedText(text) {
  return (text && (text.es || text.en)) || '';
}

function optionsOf(question) {
  const stored = Array.isArray(question.options) ? question.options : [];
  return stored
    .filter((option) => option && typeof option.id === 'string')
    .map((option) => ({ id: option.id, text: localizedText(option.text) }));
}

function questionsOf(deliverable) {
  const stored = Array.isArray(deliverable.questions) ? deliverable.questions : [];
  const valid = stored.filter(isStoredQuestion);
  const storedMaxScore = Number(deliverable.maxScore) || DEFAULT_MAX_SCORE;
  const hasPoints = valid.some((question) => isPoints(question.points));
  const legacyPoints = valid.length > 0 ? roundScore(storedMaxScore / valid.length) : DEFAULT_QUESTION_POINTS;
  return valid.map((question) => {
    const isChoice = question.type === 'choice';
    return {
      id: question.id,
      type: isChoice ? 'choice' : 'written',
      text: isChoice ? localizedText(question.prompt) : question.text,
      maxChars: !isChoice && isPoints(question.maxChars) ? question.maxChars : null,
      points: isPoints(question.points) ? question.points : hasPoints ? DEFAULT_QUESTION_POINTS : legacyPoints,
      bankQuestionId: isChoice ? question.bankQuestionId : null,
      options: isChoice ? optionsOf(question) : [],
    };
  });
}

/* Todos los puntos por la opción correcta, ninguno por otra o por no marcar: la misma regla que
   choiceScore en src/data/deliverable/choice.ts. */
function choiceScore(question, chosenOptionId, answerKey) {
  return chosenOptionId !== undefined && chosenOptionId === answerKey[question.id] ? question.points : 0;
}

/* Texto: la suma de los puntos; enlace: la nota máxima guardada. */
function maxScoreOf(deliverable) {
  const questions = questionsOf(deliverable);
  if (deliverable.kind === 'text' && questions.length > 0) {
    return roundScore(questions.reduce((sum, question) => sum + question.points, 0));
  }
  return Number(deliverable.maxScore) || DEFAULT_MAX_SCORE;
}

module.exports = { choiceScore, maxScoreOf, questionsOf, roundScore };
