/* Images in the text a teacher writes for a deliverable (docs/deliverables.md). A line of that
   text that holds nothing but `![description](https://…)` is drawn as the image; every other
   line stays plain text. Shared by the browser and the upload route, so it holds neither
   Firebase nor Node types. */

export const DELIVERABLE_IMAGE_API_PATH: string = '/api/deliverable/image';
export const IMAGE_FILE_NAME_PARAM: string = 'filename';

/** The file travels as the request body, and Vercel refuses a function body over 4.5 MB. */
export const IMAGE_MAX_BYTES: number = 4 * 1024 * 1024;
/** A wider image is scaled down to this width when it is uploaded; a narrower one keeps its own. */
export const IMAGE_MAX_WIDTH: number = 1600;

/** Scaled down and re-encoded once, when uploaded: the formats the optimizer reads. */
export const OPTIMIZED_IMAGE_TYPES: readonly string[] = ['image/png', 'image/jpeg', 'image/webp', 'image/avif'];
/** Stored as they are: a vector image has no pixels to scale, and re-encoding an animation freezes it. */
export const UNTOUCHED_IMAGE_TYPES: readonly string[] = ['image/svg+xml', 'image/gif'];
export const UPLOADABLE_IMAGE_TYPES: readonly string[] = [...OPTIMIZED_IMAGE_TYPES, ...UNTOUCHED_IMAGE_TYPES];

/** `network` only exists in the browser: the request never reached the route. */
export type ImageUploadErrorCode =
  | 'unauthenticated'
  | 'notTeacher'
  | 'badRequest'
  | 'unsupportedType'
  | 'tooLarge'
  | 'serverNotConfigured'
  | 'network'
  | 'internal';

export type TextBlock = { kind: 'text'; text: string } | { kind: 'image'; url: string; description: string };

/** Only https: the page never loads an image over an insecure or a script address. */
const IMAGE_LINE_PATTERN: RegExp = /^!\[([^\]]*)\]\((https:\/\/[^\s)]+)\)$/;
const DESCRIPTION_FORBIDDEN_CHARS: RegExp = /[[\]\r\n]/g;
const OUTER_BLANK_LINES: RegExp = /^\n+|\n+$/g;

export function isUploadableImageType(contentType: string): boolean {
  return UPLOADABLE_IMAGE_TYPES.includes(contentType);
}

/** The line that stands for an image inside a text. */
export function imageLine(description: string, url: string): string {
  return `![${description.replace(DESCRIPTION_FORBIDDEN_CHARS, ' ').trim()}](${url})`;
}

/** The text with the image line after it, set apart by a blank line. */
export function withImageLine(text: string, line: string): string {
  const written = text.trimEnd();
  return written === '' ? line : `${written}\n\n${line}`;
}

/** The text cut into what is drawn: runs of plain lines, and one block per image line. */
export function textBlocksOf(text: string): TextBlock[] {
  const blocks: TextBlock[] = [];
  let plainLines: string[] = [];

  function closeTextBlock(): void {
    const plainText = plainLines.join('\n').replace(OUTER_BLANK_LINES, '');
    if (plainText.trim() !== '') blocks.push({ kind: 'text', text: plainText });
    plainLines = [];
  }

  for (const line of text.split('\n')) {
    const imageMatch = IMAGE_LINE_PATTERN.exec(line.trim());
    if (!imageMatch) {
      plainLines.push(line);
      continue;
    }
    closeTextBlock();
    blocks.push({ kind: 'image', url: imageMatch[2], description: imageMatch[1] });
  }
  closeTextBlock();
  return blocks;
}

export function hasImage(text: string): boolean {
  return textBlocksOf(text).some((block) => block.kind === 'image');
}
