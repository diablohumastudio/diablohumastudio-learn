import { Archivo, IBM_Plex_Mono } from 'next/font/google';
import localFont from 'next/font/local';

/* Big Shoulders Display is a file of the repository, not fetched from Google Fonts at build time
   like the other two. On 16/12/2026 Google answered for it, now and then, with file addresses
   that have no extension, which this version of Next.js cannot read, and a deployment failed for
   it. The file is the variable font, every weight from 100 to 900, cut to the Latin subset, the
   one `subsets: ['latin']` preloaded; its license is in font-files/OFL.txt. */
const displayFont = localFont({
  src: './font-files/BigShouldersDisplay-latin.woff2',
  weight: '100 900',
  style: 'normal',
  display: 'swap',
  variable: '--font-disp',
});

const bodyFont = Archivo({
  subsets: ['latin'],
  weight: ['400', '500', '600'],
  variable: '--font-body',
});

const monoFont = IBM_Plex_Mono({
  subsets: ['latin'],
  weight: ['400', '500', '600'],
  variable: '--font-mono',
});

export const LEARN_FONT_VARS = `${displayFont.variable} ${bodyFont.variable} ${monoFont.variable}`;
