import { doc, getDocFromServer } from 'firebase/firestore';
import { db } from './firebase';

/**
 * Asks the database whether the owner registered this PIN fingerprint (unlockPins/<fingerprint>).
 * Always asks the server, so a stale phone copy can neither unlock nor refuse. Throws when the server
 * cannot be reached; the caller shows that as "could not check", not as "wrong PIN".
 */
export async function pinExistsOnServer(fingerprint: string): Promise<boolean> {
  return (await getDocFromServer(doc(db, 'unlockPins', fingerprint))).exists();
}
