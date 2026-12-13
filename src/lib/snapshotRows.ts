import type { QuerySnapshot } from 'firebase/firestore';

/**
 * Reads one listener's results, unpacking only the records that changed since its last answer. Unpacking every
 * record again after each save takes noticeable time on a small phone once a book has thousands of entries.
 * Use one reader per listener. The result has the records in the query's own order, as reading them all would.
 */
export function createSnapshotRows<T>(): (snap: QuerySnapshot) => Map<string, T> {
  const known = new Map<string, T>();
  return (snap) => {
    for (const change of snap.docChanges()) {
      if (change.type === 'removed') known.delete(change.doc.id);
      else known.set(change.doc.id, change.doc.data() as T);
    }
    const rows = new Map<string, T>();
    for (const d of snap.docs) rows.set(d.id, known.get(d.id) ?? (d.data() as T));
    return rows;
  };
}
