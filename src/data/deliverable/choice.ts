import type { Locale } from '../../i18n/locales';
import { toPaperQuestion, withAnswerIds } from '../exam/paper';
import type { PracticeQuestion } from '../practice/types';
import type { AnswerKey, ChoiceOption, ChoiceQuestion, DeliverableQuestion } from './types';

/* The multiple choice questions of a deliverable (docs/deliverables.md): how a question of the
   bank becomes one, how its options are frozen when the deliverable is opened, the order each
   student sees them in and what a pick is worth. Pure functions: the teacher's browser and the
   student's run the same code. */

export const DEFAULT_CHOICE_POINTS: number = 1;

// FNV-1a, 32 bits: the offset basis and the prime of the algorithm.
const HASH_OFFSET_BASIS: number = 0x811c9dc5;
const HASH_PRIME: number = 0x01000193;
// mulberry32: the increment and the mixing constant of the algorithm.
const RANDOM_INCREMENT: number = 0x6d2b79f5;
const RANDOM_MIX: number = 61;
const UINT32_RANGE: number = 4294967296;

export type FrozenQuestions = {
  /** The same questions, the choice ones with their prompt and options as the bank has them now. */
  questions: DeliverableQuestion[];
  answerKey: AnswerKey;
  /** Bank ids of choice questions that are no longer active in the bank: nothing to freeze. */
  missingBankQuestionIds: string[];
};

export function isChoiceQuestion(question: DeliverableQuestion): question is ChoiceQuestion {
  return question.type === 'choice';
}

export function hasChoiceQuestions(questions: readonly DeliverableQuestion[]): boolean {
  return questions.some(isChoiceQuestion);
}

/** What a question asks, as one text: the same line stands for it in a label or in a list. */
export function questionPrompt(question: DeliverableQuestion, locale: Locale): string {
  return isChoiceQuestion(question) ? question.prompt[locale] : question.text;
}

/** One random correct answer and three random wrong ones per choice question, the same for every
    student, with the key apart: what an exam's paper is (src/data/exam/paper.ts). */
export function freezeChoiceQuestions(
  questions: readonly DeliverableQuestion[],
  activeBankQuestions: readonly PracticeQuestion[]
): FrozenQuestions {
  const frozen: FrozenQuestions = { questions: [], answerKey: {}, missingBankQuestionIds: [] };
  for (const question of questions) {
    if (!isChoiceQuestion(question)) {
      frozen.questions.push(question);
      continue;
    }
    const bankQuestion = activeBankQuestions.find((candidate) => candidate.id === question.bankQuestionId);
    if (!bankQuestion) {
      frozen.missingBankQuestionIds.push(question.bankQuestionId);
      frozen.questions.push(question);
      continue;
    }
    const paperQuestion = toPaperQuestion(withAnswerIds(bankQuestion).question);
    frozen.questions.push({ ...question, prompt: paperQuestion.prompt, options: paperQuestion.options });
    frozen.answerKey[question.id] = paperQuestion.correctOptionId;
  }
  return frozen;
}

function seedOf(text: string): number {
  let hash: number = HASH_OFFSET_BASIS;
  for (let index = 0; index < text.length; index++) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, HASH_PRIME);
  }
  return hash >>> 0;
}

/** A generator of numbers in [0, 1) that gives the same sequence for the same seed. */
function seededRandom(seed: number): () => number {
  let state: number = seed;
  return () => {
    state = (state + RANDOM_INCREMENT) | 0;
    let mixed: number = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), RANDOM_MIX | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / UINT32_RANGE;
  };
}

/** The options in the order this student sees them: different from one student to the next, and
    always the same for one student, so the teacher's review shows what the student saw. */
export function optionsOrderedFor(question: ChoiceQuestion, uid: string): ChoiceOption[] {
  const random = seededRandom(seedOf(`${uid}:${question.id}`));
  const ordered = [...question.options];
  for (let last = ordered.length - 1; last > 0; last--) {
    const swapped = Math.floor(random() * (last + 1));
    [ordered[last], ordered[swapped]] = [ordered[swapped], ordered[last]];
  }
  return ordered;
}

/** Every point for the correct option, none for another one or for no pick. */
export function choiceScore(question: ChoiceQuestion, chosenOptionId: string | undefined, answerKey: AnswerKey): number {
  return chosenOptionId !== undefined && chosenOptionId === answerKey[question.id] ? question.points : 0;
}
