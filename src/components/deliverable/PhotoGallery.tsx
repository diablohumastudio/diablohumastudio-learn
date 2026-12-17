import { useEffect, useState } from 'react';
import type { SubmissionPhoto } from '../../data/deliverable/types';
import { deliverableDict } from '../../i18n/pages/deliverable';
import { useT } from '../../i18n/useT';
import s from './PhotoGallery.module.css';
import { fetchPhotoObjectUrl } from './photoUpload';

/** A stored photo as an address the page can show: undefined while it loads, null if it could
    not be read. The address lives as long as the component that asked for it. */
function usePhotoObjectUrl(deliverableId: string, ownerUid: string, photoId: string): string | null | undefined {
  const [objectUrl, setObjectUrl] = useState<string | null | undefined>(undefined);

  useEffect(() => {
    let loadedObjectUrl: string | null = null;
    let isUnmounted: boolean = false;
    fetchPhotoObjectUrl(deliverableId, ownerUid, photoId)
      .then((fetchedObjectUrl) => {
        // The component left while the photo travelled: nobody is going to revoke it later.
        if (isUnmounted) {
          URL.revokeObjectURL(fetchedObjectUrl);
          return;
        }
        loadedObjectUrl = fetchedObjectUrl;
        setObjectUrl(fetchedObjectUrl);
      })
      .catch((error) => {
        console.error('Could not load the photo', error);
        if (!isUnmounted) setObjectUrl(null);
      });
    return () => {
      isUnmounted = true;
      if (loadedObjectUrl) URL.revokeObjectURL(loadedObjectUrl);
    };
  }, [deliverableId, ownerUid, photoId]);

  return objectUrl;
}

type PhotoViewProps = {
  deliverableId: string;
  ownerUid: string;
  photo: SubmissionPhoto;
  /** What the photo is, for whoever cannot see it: "Photo 3". */
  label: string;
  /** The caller's own size and shape for the picture; the gallery's small frame without it. */
  className?: string;
};

/** One photo of a submission, read with the account's token; a click opens it at full size. */
export function PhotoView({ deliverableId, ownerUid, photo, label, className }: PhotoViewProps) {
  const t = useT(deliverableDict);
  const objectUrl = usePhotoObjectUrl(deliverableId, ownerUid, photo.id);

  if (objectUrl === undefined) return <span className={s.placeholder}>{t.photoLoading}</span>;
  if (objectUrl === null) return <span className={s.placeholderError}>{t.photoLoadError}</span>;
  return (
    <a href={objectUrl} target="_blank" rel="noopener noreferrer" className={s.photoLink} title={t.openPhoto}>
      {/* A plain <img> on purpose: the address is a blob this page made, which next/image cannot read. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img className={className ?? s.photo} src={objectUrl} alt={label} />
    </a>
  );
}

type PhotoGalleryProps = {
  deliverableId: string;
  ownerUid: string;
  photos: readonly SubmissionPhoto[];
  /** Given, each photo has a button that asks to take it off; while null it is switched off. */
  onRemove?: ((photo: SubmissionPhoto) => void) | null;
};

/** The photos of a submission in the order they were uploaded, numbered. */
export default function PhotoGallery({ deliverableId, ownerUid, photos, onRemove }: PhotoGalleryProps) {
  const t = useT(deliverableDict);
  return (
    <div className={s.gallery}>
      {photos.map((photo, index) => {
        const label = t.photoNumber.replace('{number}', String(index + 1));
        return (
          <div key={photo.id} className={s.cell}>
            <PhotoView deliverableId={deliverableId} ownerUid={ownerUid} photo={photo} label={label} />
            <div className={s.caption}>
              <span className={s.number}>{label}</span>
              {onRemove !== undefined && (
                <button type="button" className={s.remove} onClick={() => onRemove?.(photo)} disabled={onRemove === null}>
                  {t.removePhoto}
                </button>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
