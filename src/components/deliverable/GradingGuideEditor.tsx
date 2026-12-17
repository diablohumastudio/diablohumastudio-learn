import { useEffect, useState } from 'react';
import { emptyGradingGuide } from '../../data/deliverable/types';
import type { GradingGuide } from '../../data/deliverable/types';
import { deliverableDict } from '../../i18n/pages/deliverable';
import { useT } from '../../i18n/useT';
import ui from '../learn/ui.module.css';
import { fetchGradingGuide, isPermissionDenied, saveGradingGuide } from './deliverables';
import s from './GradingGuideEditor.module.css';

/** The guide saved for a deliverable, for a teacher; undefined while it loads. Without an id
    there is nothing saved yet, and the guide is empty from the start. */
export function useStoredGradingGuide(deliverableId: string | null): GradingGuide | undefined {
  const [gradingGuide, setGradingGuide] = useState<GradingGuide | undefined>(
    deliverableId === null ? emptyGradingGuide() : undefined
  );

  useEffect(() => {
    if (deliverableId === null) return;
    fetchGradingGuide(deliverableId)
      .then(setGradingGuide)
      .catch((error) => {
        console.error('Could not load the grading guide', error);
        setGradingGuide(emptyGradingGuide());
      });
  }, [deliverableId]);

  return gradingGuide;
}

type GradingGuideFieldsProps = {
  gradingGuide: GradingGuide;
  disabled: boolean;
  onChange: (gradingGuide: GradingGuide) => void;
};

/** The rubric and the reference text as two fields of whatever form holds them. */
export function GradingGuideFields({ gradingGuide, disabled, onChange }: GradingGuideFieldsProps) {
  const t = useT(deliverableDict);
  return (
    <>
      <label className={ui.field}>
        <span className={ui.label}>{t.rubricLabel}</span>
        <textarea
          className={s.rubric}
          value={gradingGuide.rubric}
          disabled={disabled}
          onChange={(event) => onChange({ ...gradingGuide, rubric: event.target.value })}
        />
      </label>
      <label className={ui.field}>
        <span className={ui.label}>{t.referenceTextLabel}</span>
        <textarea
          className={s.referenceText}
          value={gradingGuide.referenceText}
          disabled={disabled}
          onChange={(event) => onChange({ ...gradingGuide, referenceText: event.target.value })}
        />
      </label>
      <span className={ui.mono}>{t.gradingGuideHint}</span>
    </>
  );
}

type GradingGuideEditorProps = {
  deliverableId: string;
};

/** The grading guide of an opened photo deliverable, folded: the teacher may correct it after
    reading the first submissions, and the proposals made from then on follow the new one. */
export default function GradingGuideEditor({ deliverableId }: GradingGuideEditorProps) {
  const t = useT(deliverableDict);
  const storedGradingGuide = useStoredGradingGuide(deliverableId);
  const [editedGradingGuide, setEditedGradingGuide] = useState<GradingGuide | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const gradingGuide = editedGradingGuide ?? storedGradingGuide;

  async function save(): Promise<void> {
    if (!gradingGuide) return;
    setBusy(true);
    setMessage(null);
    setNotice(null);
    try {
      await saveGradingGuide(deliverableId, { rubric: gradingGuide.rubric.trim(), referenceText: gradingGuide.referenceText.trim() });
      setNotice(t.savedNotice);
    } catch (error) {
      console.error('Could not save the grading guide', error);
      setMessage(isPermissionDenied(error) ? t.permissionDenied : t.errorGeneric);
    } finally {
      setBusy(false);
    }
  }

  return (
    <details className={s.wrap}>
      <summary className={s.summary}>{t.gradingGuideTitle}</summary>
      {gradingGuide === undefined ? (
        <span className={ui.mono}>{t.loading}</span>
      ) : (
        <form
          className={s.form}
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <GradingGuideFields gradingGuide={gradingGuide} disabled={busy} onChange={setEditedGradingGuide} />
          {message && <p className={ui.error}>{message}</p>}
          {notice && <p className={ui.notice}>{notice}</p>}
          <div className={s.actions}>
            <button type="submit" className={s.save} disabled={busy}>
              {busy ? t.saving : t.saveGradingGuide}
            </button>
          </div>
        </form>
      )}
    </details>
  );
}
