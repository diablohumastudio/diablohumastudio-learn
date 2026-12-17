import { useEffect, useRef, useState } from 'react';
import type { DeliverableApiErrorCode } from '../../data/deliverable/photo';
import { DELIVERABLE_PROPOSE_API_PATH, PROPOSE_DELIVERABLE_PARAM, PROPOSE_STUDENT_PARAM } from '../../data/deliverable/proposal';
import { authorizedFetch, requestErrorCodeOf } from './photoUpload';

/* The browser's side of the proposal route (src/pages/api/deliverable/propose.ts), for a teacher. */

/** Failures that would repeat for every student: the round stops instead of asking again. */
const ROUND_STOPPING_ERRORS: readonly DeliverableApiErrorCode[] = ['aiNotConfigured', 'serverNotConfigured', 'unauthenticated', 'forbidden'];
const UID_SEPARATOR: string = ',';

/** Asks the platform to propose a score for one student's photos. It answers once the proposal is
    stored, which takes as long as Claude takes to read the photos; the page then gets the
    proposal through its own subscription. */
export async function requestProposal(deliverableId: string, uid: string): Promise<void> {
  const params = new URLSearchParams({ [PROPOSE_DELIVERABLE_PARAM]: deliverableId, [PROPOSE_STUDENT_PARAM]: uid });
  await authorizedFetch(`${DELIVERABLE_PROPOSE_API_PATH}?${params.toString()}`, { method: 'POST' });
}

export type ProposalRound = {
  /** How far the round is; null while nothing is being asked. */
  progress: { doneCount: number; totalCount: number } | null;
  /** Why the last request that failed did; null when none has. */
  errorCode: DeliverableApiErrorCode | null;
};

/** Asks for the proposal of each student in `awaitingUids`, one after another, by itself: what the
    teacher's page does once a photo deliverable is over. A student is asked for once per visit to
    the page, so a submission Claude cannot grade is not paid for again and again; `awaitingUids`
    is null while the page does not know yet who is waiting. */
export function useProposalRound(deliverableId: string, awaitingUids: readonly string[] | null): ProposalRound {
  const [progress, setProgress] = useState<ProposalRound['progress']>(null);
  const [errorCode, setErrorCode] = useState<DeliverableApiErrorCode | null>(null);
  const askedUidsRef = useRef<Set<string>>(new Set());
  const isAskingRef = useRef(false);
  const isStoppedRef = useRef(false);
  // The list as one text: the effect then follows who is waiting, not each new array that says the same.
  const awaitingKey = awaitingUids === null ? null : awaitingUids.join(UID_SEPARATOR);

  useEffect(() => {
    if (awaitingKey === null || isAskingRef.current || isStoppedRef.current) return;
    const roundUids = awaitingKey.split(UID_SEPARATOR).filter((uid) => uid !== '' && !askedUidsRef.current.has(uid));
    if (roundUids.length === 0) return;
    isAskingRef.current = true;
    void (async () => {
      for (let index = 0; index < roundUids.length && !isStoppedRef.current; index += 1) {
        setProgress({ doneCount: index, totalCount: roundUids.length });
        askedUidsRef.current.add(roundUids[index]);
        try {
          await requestProposal(deliverableId, roundUids[index]);
        } catch (error) {
          const failedCode = requestErrorCodeOf(error);
          console.error('Could not get a proposal', error);
          setErrorCode(failedCode);
          if (ROUND_STOPPING_ERRORS.includes(failedCode)) isStoppedRef.current = true;
        }
      }
      isAskingRef.current = false;
      setProgress(null);
    })();
  }, [deliverableId, awaitingKey]);

  return { progress, errorCode };
}
