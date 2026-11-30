import { textBlocksOf } from '../../data/deliverable/image';
import s from './TextWithImages.module.css';

type TextWithImagesProps = {
  text: string;
  /** The class of each run of plain text: the caller's own paragraph style. */
  textClassName: string;
};

/** A teacher's text as it is read: its plain lines as paragraphs and its image lines as images. */
export default function TextWithImages({ text, textClassName }: TextWithImagesProps) {
  return (
    <>
      {textBlocksOf(text).map((block, index) =>
        block.kind === 'image' ? (
          // A plain <img> on purpose: the file was optimized once when it was uploaded, and
          // next/image would optimize it again on every first view, which spends the plan's quota.
          // eslint-disable-next-line @next/next/no-img-element
          <img key={index} className={s.image} src={block.url} alt={block.description} loading="lazy" />
        ) : (
          <p key={index} className={textClassName}>
            {block.text}
          </p>
        )
      )}
    </>
  );
}
