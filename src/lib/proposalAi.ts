import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { z } from 'zod';
import {
  PROPOSAL_SYSTEM_PROMPT,
  TRANSCRIPTION_REQUEST,
  TRANSCRIPTION_SYSTEM_PROMPT,
  proposalRequestText,
} from '../data/deliverable/proposalPrompt';
import type { ProposalRequest } from '../data/deliverable/proposalPrompt';
import type { DriveFileContent } from './drive';

/* Server only (API routes). What the platform asks Claude for about a photo deliverable: the text
   of each photo, and a score proposed for the whole submission. ANTHROPIC_API_KEY turns it on; without the key the platform works as before and
   the transcriptions come from a session, through the scripts. Sending a photo here sends a
   student's handwriting to Anthropic. See docs/deliverables.md. */

const MODEL: string = 'claude-opus-5-5';
const MAX_OUTPUT_TOKENS: number = 16000;
/* A request the model's safety classifiers decline is run again, inside the same call, on the
   model Anthropic recommends for that kind of decline. */
const FALLBACK_BETA: string = 'server-side-fallback-2026-07-01';
const PHOTO_MEDIA_TYPE = 'image/jpeg';
/* The shape Claude's proposal must have: the API holds the answer to it. */
const PROPOSED_GRADE_SCHEMA = z.object({
  score: z.number(),
  criteria: z.array(
    z.object({
      name: z.string(),
      score: z.number(),
      maxScore: z.number().nullable(),
      reason: z.string(),
    })
  ),
  comment: z.string(),
  teacherNotes: z.string(),
});

export type ProposedGrade = z.infer<typeof PROPOSED_GRADE_SCHEMA>;

/** What Claude answered, and the model that wrote it: the one asked for, or the one that took over. */
export type AiAnswer<Value> = { value: Value; model: string };

/** The model declined the request, and so did the one that took over from it. */
export class AiRefusedError extends Error {}

/** The model answered something the platform cannot use: nothing, or a text cut short. */
export class AiOutputError extends Error {}

let sharedClient: Anthropic | null = null;

export function isAiConfigured(): boolean {
  return Boolean(process.env.ANTHROPIC_API_KEY);
}

/* Kept between requests for as long as the server instance lives. */
function aiClient(): Anthropic {
  sharedClient ??= new Anthropic();
  return sharedClient;
}

/** A refusal arrives as an ordinary answer: its content must not be read as one. */
function requireUsableAnswer(stopReason: string | null): void {
  if (stopReason === 'refusal') throw new AiRefusedError('Claude declined the request');
  if (stopReason === 'max_tokens') throw new AiOutputError('The answer was cut at the token limit');
}

/** What a photo of handwritten work says, as literally as it can be read. */
export async function transcribedPhoto(photo: DriveFileContent): Promise<AiAnswer<string>> {
  const message = await aiClient().beta.messages.create({
    model: MODEL,
    max_tokens: MAX_OUTPUT_TOKENS,
    betas: [FALLBACK_BETA],
    fallbacks: 'default',
    output_config: { effort: 'medium' },
    system: TRANSCRIPTION_SYSTEM_PROMPT,
    messages: [
      {
        role: 'user',
        content: [
          { type: 'image', source: { type: 'base64', media_type: PHOTO_MEDIA_TYPE, data: photo.bytes.toString('base64') } },
          { type: 'text', text: TRANSCRIPTION_REQUEST },
        ],
      },
    ],
  });
  requireUsableAnswer(message.stop_reason);
  const transcription = message.content
    .map((block) => (block.type === 'text' ? block.text : ''))
    .join('')
    .trim();
  if (transcription === '') throw new AiOutputError('The answer holds no text');
  return { value: transcription, model: message.model };
}

/** The score Claude proposes for a submission from what was read in its photos, criterion by
    criterion. More effort than a transcription: it is the judgement the teacher starts from. */
export async function proposedGrade(request: ProposalRequest): Promise<AiAnswer<ProposedGrade>> {
  const message = await aiClient().beta.messages.parse({
    model: MODEL,
    max_tokens: MAX_OUTPUT_TOKENS,
    betas: [FALLBACK_BETA],
    fallbacks: 'default',
    output_config: { effort: 'high', format: betaZodOutputFormat(PROPOSED_GRADE_SCHEMA) },
    system: PROPOSAL_SYSTEM_PROMPT,
    messages: [{ role: 'user', content: proposalRequestText(request) }],
  });
  requireUsableAnswer(message.stop_reason);
  if (!message.parsed_output) throw new AiOutputError('The answer does not have the shape of a proposal');
  return { value: message.parsed_output, model: message.model };
}
