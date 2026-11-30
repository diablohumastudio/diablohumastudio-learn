import { useEffect, useRef, useState } from 'react';
import { questionsWithIds } from '../../data/practice';
import type { PracticeQuestion } from '../../data/practice';
import { deliverableDict } from '../../i18n/pages/deliverable';
import { useT } from '../../i18n/useT';
import ui from '../learn/ui.module.css';
import { QuestionForm } from '../practice/QuestionEditor';
import QuestionPicker from '../practice/QuestionPicker';
import s from './BankQuestionDialog.module.css';

type NewBankQuestionDialogProps = {
  /** Every question of both banks, retired ones included: the new one takes the next free id. */
  bankQuestions: readonly PracticeQuestion[];
  onSaved: (saved: PracticeQuestion) => void;
  onClose: () => void;
};

/** The bank's own form for a new question, over the list it was opened from. */
function NewBankQuestionDialog({ bankQuestions, onSaved, onClose }: NewBankQuestionDialogProps) {
  const newQuestionDialogRef = useRef<HTMLDialogElement>(null);

  // A native modal dialog brings Esc, focus trapping and the backdrop by itself.
  useEffect(() => {
    const newQuestionDialog = newQuestionDialogRef.current;
    if (newQuestionDialog && !newQuestionDialog.open) newQuestionDialog.showModal();
  }, []);

  return (
    <dialog ref={newQuestionDialogRef} className={s.dialog} onClose={onClose}>
      <QuestionForm mode={{ kind: 'bank', bank: bankQuestions, onSaved }} editing={null} onBack={onClose} />
    </dialog>
  );
}

type BankQuestionDialogProps = {
  courseSlug: string;
  /** The active questions of both banks that the deliverable does not have yet. */
  pickableQuestions: readonly PracticeQuestion[];
  bankQuestions: readonly PracticeQuestion[];
  onAdd: (pickedQuestions: PracticeQuestion[]) => void;
  onClose: () => void;
};

/** The bank as a list to tick questions from, with the way to write a new one at its top. */
export default function BankQuestionDialog({ courseSlug, pickableQuestions, bankQuestions, onAdd, onClose }: BankQuestionDialogProps) {
  const t = useT(deliverableDict);
  const pickerDialogRef = useRef<HTMLDialogElement>(null);
  const [pickedIds, setPickedIds] = useState<string[]>([]);
  const [isCreating, setIsCreating] = useState(false);
  const pickedQuestions = questionsWithIds(pickableQuestions, pickedIds);

  useEffect(() => {
    const pickerDialog = pickerDialogRef.current;
    if (pickerDialog && !pickerDialog.open) pickerDialog.showModal();
  }, []);

  /* The question just saved reaches the list through the bank's own subscription; ticking its id
     here is what leaves it chosen when it does. */
  function pickCreatedQuestion(saved: PracticeQuestion): void {
    setPickedIds((current) => [...current, saved.id]);
    setIsCreating(false);
  }

  return (
    <dialog ref={pickerDialogRef} className={s.dialog} onClose={onClose}>
      <h2 className={s.title}>{t.bankDialogTitle}</h2>
      <p className={ui.mono}>{t.bankDialogHint}</p>
      <QuestionPicker
        courseSlug={courseSlug}
        questionIds={pickedIds}
        onChange={(_courseSlug, questionIds) => setPickedIds(questionIds)}
        questions={pickableQuestions}
        hideCourse
        listHeader={
          <button type="button" className={s.create} onClick={() => setIsCreating(true)}>
            + {t.createBankQuestion}
          </button>
        }
      />
      <div className={s.actions}>
        <button type="button" className={s.secondary} onClick={onClose}>
          {t.cancelDialog}
        </button>
        <button type="button" className={s.primary} onClick={() => onAdd(pickedQuestions)} disabled={pickedQuestions.length === 0}>
          {t.addPickedQuestions.replace('{count}', String(pickedQuestions.length))}
        </button>
      </div>
      {isCreating && (
        <NewBankQuestionDialog bankQuestions={bankQuestions} onSaved={pickCreatedQuestion} onClose={() => setIsCreating(false)} />
      )}
    </dialog>
  );
}
