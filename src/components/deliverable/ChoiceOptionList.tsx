import { optionsOrderedFor } from '../../data/deliverable/choice';
import type { ChoiceOption, ChoiceQuestion } from '../../data/deliverable/types';
import { deliverableDict } from '../../i18n/pages/deliverable';
import { useLocale, useT } from '../../i18n/useT';
import s from './ChoiceOptionList.module.css';

type ChoiceOptionListProps = {
  question: ChoiceQuestion;
  /** The student whose order of options this is. */
  uid: string;
  chosenOptionId: string | undefined;
  /** Null while it is not known here: the list then marks no option as right or wrong. */
  correctOptionId: string | null;
  /** The tag of the picked option once the list is read only: whose answer it is. */
  chosenLabel: string;
  /** Present while the student may still pick; without it the list is read only. */
  onChoose?: (optionId: string) => void;
};

/** The options of a choice question in the order one student sees them: to pick one while the
    deliverable runs, and afterwards to read which was picked and, when known, which was correct. */
export default function ChoiceOptionList({
  question,
  uid,
  chosenOptionId,
  correctOptionId,
  chosenLabel,
  onChoose,
}: ChoiceOptionListProps) {
  const t = useT(deliverableDict);
  const locale = useLocale();
  const isReadOnly = onChoose === undefined;

  function optionClassName(option: ChoiceOption): string {
    if (correctOptionId !== null && option.id === correctOptionId) return `${s.option} ${s.optionCorrect}`;
    if (correctOptionId !== null && option.id === chosenOptionId) return `${s.option} ${s.optionWrong}`;
    return option.id === chosenOptionId ? `${s.option} ${s.optionChosen}` : s.option;
  }

  return (
    <ul className={s.options}>
      {optionsOrderedFor(question, uid).map((option) => (
        <li key={option.id}>
          <label className={isReadOnly ? optionClassName(option) : `${optionClassName(option)} ${s.optionPickable}`}>
            <input
              type="radio"
              name={`choice-${question.id}`}
              checked={option.id === chosenOptionId}
              disabled={isReadOnly}
              onChange={() => onChoose?.(option.id)}
            />
            <span className={s.optionText}>{option.text[locale]}</span>
            {isReadOnly && (
              <span className={s.tags}>
                {option.id === chosenOptionId && <span className={s.tag}>{chosenLabel}</span>}
                {correctOptionId !== null && option.id === correctOptionId && <span className={s.tag}>{t.correctOptionTag}</span>}
              </span>
            )}
          </label>
        </li>
      ))}
    </ul>
  );
}
