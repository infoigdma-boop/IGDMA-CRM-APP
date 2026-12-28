import {
  collection,
  deleteDoc,
  doc,
  documentId,
  getCountFromServer,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  startAfter,
  updateDoc,
  where,
  type DocumentData,
  type QueryConstraint,
  type QueryDocumentSnapshot,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../config/firebase';
import type { AppTab } from '../types/crm';

export const DEFAULT_PAGE_SIZE = 25;

export function makeId(prefix: string): string {
  const random =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 14)
      : Math.random().toString(36).slice(2, 14);
  const cleanPrefix = prefix.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 16) || 'rec';
  return `${cleanPrefix}_${Date.now().toString(36)}_${random}`;
}

export function clampStr(val: string | undefined | null, maxLen: number): string {
  if (!val) return '';
  return String(val).trim().slice(0, maxLen);
}

export function stripUndefined<T extends Record<string, unknown>>(obj: T): Partial<T> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) out[k] = v;
  }
  return out as Partial<T>;
}

export interface PageResult<T> {
  items: T[];
  lastDoc: QueryDocumentSnapshot<DocumentData> | null;
  hasMore: boolean;
}

export async function listCollectionPage<T extends object>(
  collectionName: string,
  constraints: QueryConstraint[] = [],
  pageSize: number = DEFAULT_PAGE_SIZE,
  cursor?: QueryDocumentSnapshot<DocumentData> | null
): Promise<PageResult<T>> {
  try {
    const qConstraints: QueryConstraint[] = [
      ...constraints,
      ...(cursor ? [startAfter(cursor)] : []),
      limit(pageSize + 1),
    ];
    const snap = await getDocs(query(collection(db, collectionName), ...qConstraints));
    const hasMore = snap.docs.length > pageSize;
    const slice = hasMore ? snap.docs.slice(0, pageSize) : snap.docs;
    const items = slice.map((d) => ({ id: d.id, ...(d.data() as Record<string, unknown>) }) as T);
    return {
      items,
      lastDoc: slice.length > 0 ? slice[slice.length - 1] : null,
      hasMore,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, collectionName);
  }
}

export async function getCollectionCount(
  collectionName: string,
  constraints: QueryConstraint[] = []
): Promise<number> {
  try {
    const snap = await getCountFromServer(query(collection(db, collectionName), ...constraints));
    return snap.data().count;
  } catch {
    return 0;
  }
}

export async function getDocumentById<T>(collectionName: string, docId: string): Promise<T | null> {
  try {
    const snap = await getDoc(doc(db, collectionName, docId));
    if (!snap.exists()) return null;
    return { id: snap.id, ...(snap.data() as Record<string, unknown>) } as T;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `${collectionName}/${docId}`);
  }
}

export async function createDocumentWithId(
  collectionName: string,
  docId: string,
  payload: Record<string, unknown>
): Promise<void> {
  try {
    await setDoc(doc(db, collectionName, docId), stripUndefined(payload) as DocumentData);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `${collectionName}/${docId}`);
  }
}

export async function updateDocumentFields(
  collectionName: string,
  docId: string,
  fields: Record<string, unknown>
): Promise<void> {
  try {
    await updateDoc(doc(db, collectionName, docId), stripUndefined(fields));
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `${collectionName}/${docId}`);
  }
}

export async function deleteDocumentById(collectionName: string, docId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, collectionName, docId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `${collectionName}/${docId}`);
  }
}

export async function writeAuditLog(params: {
  action: string;
  entityType: string;
  entityId: string;
  summary: string;
}): Promise<void> {
  const user = auth.currentUser;
  if (!user) return;
  const id = makeId('aud');
  try {
    await setDoc(doc(db, 'crm_audit_log', id), {
      id,
      actorUid: user.uid,
      actorEmail: clampStr(user.email || 'unknown@local', 200),
      action: clampStr(params.action, 80),
      entityType: clampStr(params.entityType, 80),
      entityId: clampStr(params.entityId, 128),
      summary: clampStr(params.summary, 500),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    console.warn('Audit log write skipped:', error);
  }
}

export async function createNotification(params: {
  recipientUid: string;
  title: string;
  body: string;
  linkTab?: AppTab;
}): Promise<void> {
  const id = makeId('ntf');
  try {
    await setDoc(
      doc(db, 'crm_notifications', id),
      stripUndefined({
        id,
        recipientUid: clampStr(params.recipientUid, 128),
        title: clampStr(params.title, 160),
        body: clampStr(params.body, 600),
        read: false,
        linkTab: params.linkTab ? clampStr(params.linkTab, 40) : undefined,
        createdAt: serverTimestamp(),
      })
    );
  } catch (error) {
    console.warn('Notification write skipped:', error);
  }
}

export { orderBy, where, documentId, serverTimestamp };
