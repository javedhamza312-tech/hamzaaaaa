/** Test only: lets a browser test call the app's real posting functions (emulators) and read the books back. */
import { collection, getDocs, query, where, doc, getDoc } from 'firebase/firestore';
import { auth, db } from '../../src/lib/firebase';
import * as service from '../../src/services/firestoreService';

export { service };
export const uid = () => auth.currentUser!.uid;
export async function all<T = any>(name: string): Promise<T[]> {
  const snap = await getDocs(query(collection(db, 'businesses', uid(), name), where('businessId', '==', uid())));
  return snap.docs.map((d) => ({ ...(d.data() as object), id: d.id }) as T);
}
export const business = async () => (await getDoc(doc(db, 'businesses', uid()))).data() as any;
