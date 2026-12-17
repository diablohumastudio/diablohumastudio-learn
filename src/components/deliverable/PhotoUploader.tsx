import { useRef, useState } from 'react';
import { PHOTO_MAX_COUNT } from '../../data/deliverable/photo';
import type { DeliverableApiErrorCode } from '../../data/deliverable/photo';
import type { SubmissionPhoto } from '../../data/deliverable/types';
import { deliverableDict } from '../../i18n/pages/deliverable';
import { useT } from '../../i18n/useT';
import ConfirmPanel from '../exam/ConfirmPanel';
import ui from '../learn/ui.module.css';
import { apiErrorText } from './format';
import PhotoGallery from './PhotoGallery';
import s from './PhotoUploader.module.css';
import { requestErrorCodeOf, removeDeliverablePhoto, uploadDeliverablePhoto } from './photoUpload';

type UploadProgress = { sentCount: number; totalCount: number };

type PhotoUploaderProps = {
  deliverableId: string;
  ownerUid: string;
  photos: readonly SubmissionPhoto[];
  /** After the close nothing is added or taken off: the photos are only shown. */
  locked: boolean;
  /** Each photo is saved by the server as it arrives: this hands over the list it answered. */
  onPhotosSaved: (photos: SubmissionPhoto[]) => void;
};

/** The photos of the student's own submission: add some, look at them, take one off. There is no
    Save button, because every change is already saved when the server answers. */
export default function PhotoUploader({ deliverableId, ownerUid, photos, locked, onPhotosSaved }: PhotoUploaderProps) {
  const t = useT(deliverableDict);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [progress, setProgress] = useState<UploadProgress | null>(null);
  const [photoToRemove, setPhotoToRemove] = useState<SubmissionPhoto | null>(null);
  const [removing, setRemoving] = useState(false);
  const [errorCode, setErrorCode] = useState<DeliverableApiErrorCode | null>(null);
  const busy = progress !== null || removing;
  const freeCount = PHOTO_MAX_COUNT - photos.length;

  /* One at a time and in the order they were picked: the order of the pages is the order of the
     photos, and two uploads at once could swap them. A failure stops the rest. */
  async function uploadInOrder(files: File[]): Promise<void> {
    for (let index = 0; index < files.length; index += 1) {
      setProgress({ sentCount: index, totalCount: files.length });
      try {
        onPhotosSaved(await uploadDeliverablePhoto(deliverableId, files[index]));
      } catch (error) {
        console.error('Could not upload the photo', error);
        setErrorCode(requestErrorCodeOf(error));
        break;
      }
    }
    setProgress(null);
  }

  function uploadPickedFiles(): void {
    const fileInput = fileInputRef.current;
    const pickedFiles = Array.from(fileInput?.files ?? []);
    if (!fileInput || pickedFiles.length === 0) return;
    // Emptied so that picking the same file again fires the change event.
    fileInput.value = '';
    // More than fit: the first ones go, and the message says the rest were left out.
    setErrorCode(pickedFiles.length > freeCount ? 'tooManyPhotos' : null);
    void uploadInOrder(pickedFiles.slice(0, freeCount));
  }

  async function removeConfirmedPhoto(photo: SubmissionPhoto): Promise<void> {
    setRemoving(true);
    setErrorCode(null);
    try {
      onPhotosSaved(await removeDeliverablePhoto(deliverableId, photo.id));
    } catch (error) {
      console.error('Could not remove the photo', error);
      setErrorCode(requestErrorCodeOf(error));
    } finally {
      setRemoving(false);
      setPhotoToRemove(null);
    }
  }

  return (
    <div className={s.wrap}>
      <span className={ui.eyebrow}>{t.photosTitle.replace('{count}', String(photos.length)).replace('{max}', String(PHOTO_MAX_COUNT))}</span>
      {photos.length === 0 ? (
        <span className={ui.mono}>{locked ? t.noAnswer : t.photosEmpty}</span>
      ) : (
        <PhotoGallery
          deliverableId={deliverableId}
          ownerUid={ownerUid}
          photos={photos}
          onRemove={locked ? undefined : busy ? null : setPhotoToRemove}
        />
      )}
      {photoToRemove && (
        <ConfirmPanel
          message={t.confirmRemovePhoto}
          confirmLabel={t.confirmRemovePhotoButton}
          busy={removing}
          onConfirm={() => void removeConfirmedPhoto(photoToRemove)}
          onCancel={() => setPhotoToRemove(null)}
        />
      )}
      {!locked && (
        <div className={s.actions}>
          <input
            ref={fileInputRef}
            className={s.fileInput}
            type="file"
            accept="image/*"
            multiple
            aria-label={t.addPhotos}
            onChange={uploadPickedFiles}
          />
          <button type="button" className={s.pick} onClick={() => fileInputRef.current?.click()} disabled={busy || freeCount <= 0}>
            {progress
              ? t.uploadingPhotos.replace('{sent}', String(progress.sentCount + 1)).replace('{total}', String(progress.totalCount))
              : `+ ${t.addPhotos}`}
          </button>
          <span className={ui.mono}>{t.photosHint}</span>
        </div>
      )}
      {errorCode && <p className={ui.error}>{apiErrorText(errorCode, t)}</p>}
    </div>
  );
}
