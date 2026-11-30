import { useRef, useState } from 'react';
import { UPLOADABLE_IMAGE_TYPES, imageLine } from '../../data/deliverable/image';
import type { ImageUploadErrorCode } from '../../data/deliverable/image';
import { deliverableDict } from '../../i18n/pages/deliverable';
import { useT } from '../../i18n/useT';
import ui from '../learn/ui.module.css';
import { imageUploadErrorText } from './format';
import s from './ImageUploadButton.module.css';
import { ImageUploadRequestError, fileBaseName, uploadDeliverableImage } from './imageUpload';

type ImageUploadButtonProps = {
  /** Receives the line that stands for the uploaded image, to add to the text. */
  onUploaded: (uploadedImageLine: string) => void;
};

/** Picks an image, uploads it and hands back the line that shows it inside a text. */
export default function ImageUploadButton({ onUploaded }: ImageUploadButtonProps) {
  const t = useT(deliverableDict);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [errorCode, setErrorCode] = useState<ImageUploadErrorCode | null>(null);

  async function upload(file: File): Promise<void> {
    setUploading(true);
    setErrorCode(null);
    try {
      onUploaded(imageLine(fileBaseName(file), await uploadDeliverableImage(file)));
    } catch (error) {
      if (!(error instanceof ImageUploadRequestError)) console.error('Could not upload the image', error);
      setErrorCode(error instanceof ImageUploadRequestError ? error.code : 'internal');
    } finally {
      setUploading(false);
    }
  }

  function uploadPickedFile(): void {
    const fileInput = fileInputRef.current;
    const pickedFile = fileInput?.files?.[0];
    if (!fileInput || !pickedFile) return;
    // Emptied so that picking the same file again fires the change event.
    fileInput.value = '';
    void upload(pickedFile);
  }

  return (
    <div className={s.wrap}>
      <input
        ref={fileInputRef}
        className={s.fileInput}
        type="file"
        accept={UPLOADABLE_IMAGE_TYPES.join(',')}
        aria-label={t.addImage}
        onChange={uploadPickedFile}
      />
      <button type="button" className={s.pick} onClick={() => fileInputRef.current?.click()} disabled={uploading}>
        {uploading ? t.uploadingImage : `+ ${t.addImage}`}
      </button>
      <span className={ui.mono}>{t.imageHint}</span>
      {errorCode && <p className={ui.error}>{imageUploadErrorText(errorCode, t)}</p>}
    </div>
  );
}
