import type { DecodedIdToken } from 'firebase-admin/auth';
import type { DocumentReference, Firestore } from 'firebase-admin/firestore';
import type { NextApiRequest } from 'next';
import { getAdminAuth } from './firebaseAdmin';

/* Who is calling an API route. Server only: the browser sends its Firebase ID token as
   `Authorization: Bearer <token>` and the route checks it with the admin SDK, since the
   Firestore rules do not cover the routes. */

const BEARER_PREFIX: string = 'Bearer ';
const TEACHERS_COLLECTION: string = 'teachers';

/** The Firebase account behind the request, or null when it carries no valid ID token. */
export async function callerOf(req: NextApiRequest): Promise<DecodedIdToken | null> {
  const header = req.headers.authorization ?? '';
  if (!header.startsWith(BEARER_PREFIX)) return null;
  try {
    return await getAdminAuth().verifyIdToken(header.slice(BEARER_PREFIX.length));
  } catch {
    return null;
  }
}

/** The document that exists only for a teacher: created by hand in the console. */
export function teacherRef(db: Firestore, uid: string): DocumentReference {
  return db.collection(TEACHERS_COLLECTION).doc(uid);
}
