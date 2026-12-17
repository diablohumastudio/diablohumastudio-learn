import { hasProposedScore, isProposalCurrent } from '../../data/deliverable/proposal';
import type { Proposal, ProposalCriterion } from '../../data/deliverable/proposal';
import type { Submission } from '../../data/deliverable/types';
import { deliverableDict } from '../../i18n/pages/deliverable';
import { useLocale, useT } from '../../i18n/useT';
import { dateTimeYearText } from '../exam/format';
import ui from '../learn/ui.module.css';
import { PhotoView } from './PhotoGallery';
import s from './ProposalPanel.module.css';

const DRIVE_FOLDER_LINK_PREFIX: string = 'https://drive.google.com/drive/folders/';

type TranscribedPhotosProps = {
  deliverableId: string;
  submission: Submission;
  /** What the AI read in each photo; null while there is no proposal. */
  proposal: Proposal | null;
};

/** The photos of a submission in order, each beside what was read in it, so the teacher checks
    the transcription against the handwriting. */
export function TranscribedPhotos({ deliverableId, submission, proposal }: TranscribedPhotosProps) {
  const t = useT(deliverableDict);
  return (
    <div className={s.photos}>
      <div className={s.photosHead}>
        <span className={ui.eyebrow}>
          {t.colPhotos} · {submission.photos.length}
        </span>
        {submission.driveFolderId !== '' && (
          <a href={`${DRIVE_FOLDER_LINK_PREFIX}${submission.driveFolderId}`} target="_blank" rel="noopener noreferrer" className={s.link}>
            {t.openDriveFolder} ↗
          </a>
        )}
      </div>
      {submission.photos.length === 0 && <span className={s.missing}>{t.noAnswer}</span>}
      {submission.photos.map((photo, index) => {
        const label = t.photoNumber.replace('{number}', String(index + 1));
        const transcription = proposal?.transcriptions[photo.id] ?? '';
        return (
          <div key={photo.id} className={s.page}>
            <div className={s.pageSide}>
              <span className={ui.mono}>{label}</span>
              <PhotoView deliverableId={deliverableId} ownerUid={submission.uid} photo={photo} label={label} className={s.photo} />
            </div>
            <div className={s.pageSide}>
              <span className={ui.mono}>{t.transcriptionTitle}</span>
              {transcription === '' ? <span className={s.missing}>{t.transcriptionNone}</span> : <p className={s.transcription}>{transcription}</p>}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function criterionScoreText(criterion: ProposalCriterion): string {
  const score = criterion.score === null ? '–' : String(criterion.score);
  return criterion.maxScore === null ? score : `${score} / ${criterion.maxScore}`;
}

type ProposalPanelProps = {
  submission: Submission;
  proposal: Proposal | null;
};

/** The score the AI proposes for a submission, criterion by criterion, with its notes for the
    teacher. Nothing here is saved as a grade: the review form below is what the student will see. */
export default function ProposalPanel({ submission, proposal }: ProposalPanelProps) {
  const t = useT(deliverableDict);
  const locale = useLocale();

  if (!hasProposedScore(proposal)) {
    return (
      <div className={s.panel}>
        <span className={ui.eyebrow}>{t.proposalTitle}</span>
        <span className={s.missing}>{t.proposalNone}</span>
      </div>
    );
  }
  return (
    <div className={s.panel}>
      <span className={ui.eyebrow}>
        {t.proposalTitle} · {proposal.source === 'api' ? t.proposalSourceApi : t.proposalSourceSession}
        {proposal.model !== '' ? ` · ${proposal.model}` : ''}
        {proposal.proposedAtMs !== null ? ` · ${dateTimeYearText(proposal.proposedAtMs, locale)}` : ''}
      </span>
      {!isProposalCurrent(proposal, submission.photos) && <p className={ui.error}>{t.proposalStale}</p>}
      <span className={s.score}>
        {proposal.score} / {proposal.maxScore}
      </span>
      {proposal.criteria.length > 0 && (
        <div className={ui.tableWrap}>
          <table className={s.criteria}>
            <thead>
              <tr>
                <th>{t.proposalCriterion}</th>
                <th className={ui.num}>{t.colScore}</th>
                <th>{t.proposalReason}</th>
              </tr>
            </thead>
            <tbody>
              {proposal.criteria.map((criterion, index) => (
                <tr key={index}>
                  <td>{criterion.name}</td>
                  <td className={`${ui.num} ${s.criterionScore}`}>{criterionScoreText(criterion)}</td>
                  <td>{criterion.reason}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {proposal.teacherNotes !== '' && (
        <div className={s.block}>
          <span className={ui.mono}>{t.proposalTeacherNotes}</span>
          <p className={s.text}>{proposal.teacherNotes}</p>
        </div>
      )}
      {proposal.comment !== '' && (
        <div className={s.block}>
          <span className={ui.mono}>{t.proposalComment}</span>
          <p className={s.text}>{proposal.comment}</p>
        </div>
      )}
    </div>
  );
}
