import {
  collection,
  doc,
  getDocs,
  onSnapshot,
  query,
  serverTimestamp,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, isTransientFirestoreError, OperationType } from './firebase';

export type PersistedApplyMode =
  | ''
  | 'insert'
  | 'replace-selection'
  | 'replace-note'
  | 'prepend-properties';

export interface AiChatSummary {
  id: string;
  ownerId: string;
  title: string;
  docId: string;
  docTitle: string;
  messageCount: number;
  lastPreview: string;
  createdAt: number;
  updatedAt: number;
}

export interface PersistedAiChatMessage {
  id: string;
  ownerId: string;
  chatId: string;
  role: 'user' | 'model';
  text: string;
  actionLabel: string;
  preferredApply: PersistedApplyMode;
  appliedNotice: string;
  hasImage: boolean;
  rollbackDocId: string;
  rollbackBefore: string;
  rollbackLabel: string;
  rolledBack: boolean;
  seq: number;
  createdAt: number;
  updatedAt: number;
}

const VALID_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;

function sanitizeId(raw: string, fallbackPrefix: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128);
  if (cleaned && VALID_ID_RE.test(cleaned)) return cleaned;
  return makeChatEntityId(fallbackPrefix);
}

export function makeChatEntityId(prefix: string): string {
  const ts = Date.now().toString(36);
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${ts}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128);
}

function toMillis(val: unknown): number {
  if (typeof val === 'number') return val;
  if (val instanceof Timestamp) return val.toMillis();
  if (
    val &&
    typeof val === 'object' &&
    'toMillis' in val &&
    typeof (val as { toMillis: () => number }).toMillis === 'function'
  ) {
    return (val as { toMillis: () => number }).toMillis();
  }
  return Date.now();
}

function normalizeApplyMode(val: unknown): PersistedApplyMode {
  if (
    val === 'insert' ||
    val === 'replace-selection' ||
    val === 'replace-note' ||
    val === 'prepend-properties'
  ) {
    return val;
  }
  return '';
}

export function deriveChatTitleFromPrompt(prompt: string, actionLabel?: string, docTitle?: string): string {
  const base = (actionLabel ? `${actionLabel}${docTitle ? ` — ${docTitle}` : ''}` : prompt)
    .replace(/\s+/g, ' ')
    .trim();
  if (!base) return docTitle ? `Chat on ${docTitle}`.slice(0, 120) : 'Untitled chat';
  return base.slice(0, 120);
}

export function subscribeUserAiChats(
  uid: string,
  onChats: (chats: AiChatSummary[]) => void,
  onError?: (err: Error) => void
): () => void {
  const path = `users/${uid}/aiChats`;
  const q = query(collection(db, path), where('ownerId', '==', uid));

  return onSnapshot(
    q,
    (snap) => {
      const items: AiChatSummary[] = snap.docs
        .map((d) => {
          const data = d.data();
          return {
            id: d.id,
            ownerId: String(data.ownerId || uid),
            title: String(data.title || 'Untitled chat'),
            docId: String(data.docId || ''),
            docTitle: String(data.docTitle || ''),
            messageCount: Math.max(0, Math.floor(Number(data.messageCount ?? 0) || 0)),
            lastPreview: String(data.lastPreview || ''),
            createdAt: toMillis(data.createdAt),
            updatedAt: toMillis(data.updatedAt),
          };
        })
        .sort((a, b) => b.updatedAt - a.updatedAt);
      onChats(items);
    },
    (error) => {
      if (isTransientFirestoreError(error)) {
        return;
      }
      onError?.(error);
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch {
        // Error already logged cleanly by handleFirestoreError
      }
    }
  );
}

export async function loadAiChatMessages(
  uid: string,
  chatId: string
): Promise<PersistedAiChatMessage[]> {
  const safeChatId = sanitizeId(chatId, 'chat');
  const path = `users/${uid}/aiChats/${safeChatId}/messages`;
  try {
    const q = query(collection(db, path), where('ownerId', '==', uid));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => {
        const data = d.data();
        return {
          id: d.id,
          ownerId: String(data.ownerId || uid),
          chatId: String(data.chatId || safeChatId),
          role: data.role === 'model' ? 'model' : 'user',
          text: String(data.text || ''),
          actionLabel: String(data.actionLabel || ''),
          preferredApply: normalizeApplyMode(data.preferredApply),
          appliedNotice: String(data.appliedNotice || ''),
          hasImage: Boolean(data.hasImage),
          rollbackDocId: String(data.rollbackDocId || ''),
          rollbackBefore: String(data.rollbackBefore || ''),
          rollbackLabel: String(data.rollbackLabel || ''),
          rolledBack: Boolean(data.rolledBack),
          seq: Math.max(0, Math.floor(Number(data.seq ?? 0) || 0)),
          createdAt: toMillis(data.createdAt),
          updatedAt: toMillis(data.updatedAt),
        } as PersistedAiChatMessage;
      })
      .sort((a, b) => a.seq - b.seq || a.createdAt - b.createdAt);
  } catch (error) {
    if (isTransientFirestoreError(error)) return [];
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function persistAiChatTurn(
  uid: string,
  params: {
    chatId: string;
    isNewChat: boolean;
    chatTitle: string;
    docId: string;
    docTitle: string;
    totalMessageCount: number;
    userMessage: {
      id: string;
      text: string;
      actionLabel?: string;
      hasImage?: boolean;
      seq: number;
    };
    modelMessage: {
      id: string;
      text: string;
      preferredApply?: PersistedApplyMode;
      seq: number;
    };
  }
): Promise<void> {
  const safeChatId = sanitizeId(params.chatId, 'chat');
  const safeDocId = params.docId && VALID_ID_RE.test(params.docId) ? params.docId : '';
  const safeUserMsgId = sanitizeId(params.userMessage.id, 'u');
  const safeModelMsgId = sanitizeId(params.modelMessage.id, 'm');

  const chatPath = `users/${uid}/aiChats/${safeChatId}`;
  const chatRef = doc(db, `users/${uid}/aiChats`, safeChatId);
  const userMsgRef = doc(db, `users/${uid}/aiChats/${safeChatId}/messages`, safeUserMsgId);
  const modelMsgRef = doc(db, `users/${uid}/aiChats/${safeChatId}/messages`, safeModelMsgId);

  const preview = params.modelMessage.text.replace(/\s+/g, ' ').trim().slice(0, 240);
  const clampedCount = Math.min(500, Math.max(0, Math.floor(params.totalMessageCount)));

  try {
    const batch = writeBatch(db);
    if (params.isNewChat) {
      batch.set(chatRef, {
        id: safeChatId,
        ownerId: uid,
        title: (params.chatTitle.trim() || 'Untitled chat').slice(0, 120),
        docId: safeDocId,
        docTitle: (params.docTitle || '').slice(0, 160),
        messageCount: clampedCount,
        lastPreview: preview,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.update(chatRef, {
        docId: safeDocId,
        docTitle: (params.docTitle || '').slice(0, 160),
        messageCount: clampedCount,
        lastPreview: preview,
        updatedAt: serverTimestamp(),
      });
    }

    batch.set(userMsgRef, {
      id: safeUserMsgId,
      ownerId: uid,
      chatId: safeChatId,
      role: 'user',
      text: params.userMessage.text.slice(0, 40000),
      actionLabel: (params.userMessage.actionLabel || '').slice(0, 80),
      preferredApply: '',
      appliedNotice: '',
      hasImage: Boolean(params.userMessage.hasImage),
      rollbackDocId: '',
      rollbackBefore: '',
      rollbackLabel: '',
      rolledBack: false,
      seq: Math.min(100000, Math.max(0, Math.floor(params.userMessage.seq))),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch.set(modelMsgRef, {
      id: safeModelMsgId,
      ownerId: uid,
      chatId: safeChatId,
      role: 'model',
      text: params.modelMessage.text.slice(0, 40000),
      actionLabel: '',
      preferredApply: normalizeApplyMode(params.modelMessage.preferredApply),
      appliedNotice: '',
      hasImage: false,
      rollbackDocId: '',
      rollbackBefore: '',
      rollbackLabel: '',
      rolledBack: false,
      seq: Math.min(100000, Math.max(0, Math.floor(params.modelMessage.seq))),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    await batch.commit();
  } catch (error) {
    if (isTransientFirestoreError(error)) return;
    handleFirestoreError(error, OperationType.WRITE, chatPath);
  }
}

export async function persistMessageRollbackSnapshot(
  uid: string,
  chatId: string,
  messageId: string,
  snapshot: {
    appliedNotice: string;
    rollbackDocId: string;
    rollbackBefore: string;
    rollbackLabel: string;
  }
): Promise<void> {
  if (!VALID_ID_RE.test(chatId) || !VALID_ID_RE.test(messageId)) return;
  const safeRollbackDocId =
    snapshot.rollbackDocId && VALID_ID_RE.test(snapshot.rollbackDocId)
      ? snapshot.rollbackDocId
      : '';

  try {
    await updateDoc(doc(db, `users/${uid}/aiChats/${chatId}/messages`, messageId), {
      appliedNotice: snapshot.appliedNotice.slice(0, 160),
      rollbackDocId: safeRollbackDocId,
      rollbackBefore: snapshot.rollbackBefore.slice(0, 250000),
      rollbackLabel: snapshot.rollbackLabel.slice(0, 80),
      rolledBack: false,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    if (isTransientFirestoreError(error)) return;
    console.warn('Could not persist message rollback snapshot:', error);
  }
}

export async function persistMessageRolledBackState(
  uid: string,
  chatId: string,
  messageId: string,
  appliedNotice: string
): Promise<void> {
  if (!VALID_ID_RE.test(chatId) || !VALID_ID_RE.test(messageId)) return;
  try {
    await updateDoc(doc(db, `users/${uid}/aiChats/${chatId}/messages`, messageId), {
      appliedNotice: appliedNotice.slice(0, 160),
      rolledBack: true,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    if (isTransientFirestoreError(error)) return;
    console.warn('Could not persist rollback status:', error);
  }
}

export async function renameUserAiChat(
  uid: string,
  chatId: string,
  title: string
): Promise<void> {
  const cleanedTitle = title.trim().slice(0, 120);
  if (!cleanedTitle || !VALID_ID_RE.test(chatId)) return;
  const path = `users/${uid}/aiChats/${chatId}`;
  try {
    await updateDoc(doc(db, `users/${uid}/aiChats`, chatId), {
      title: cleanedTitle,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    if (isTransientFirestoreError(error)) return;
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteUserAiChat(uid: string, chatId: string): Promise<void> {
  if (!VALID_ID_RE.test(chatId)) return;
  const path = `users/${uid}/aiChats/${chatId}`;
  try {
    const msgsQuery = query(
      collection(db, `users/${uid}/aiChats/${chatId}/messages`),
      where('ownerId', '==', uid)
    );
    const msgsSnap = await getDocs(msgsQuery);
    const batch = writeBatch(db);
    msgsSnap.docs.forEach((mDoc) => {
      batch.delete(mDoc.ref);
    });
    batch.delete(doc(db, `users/${uid}/aiChats`, chatId));
    await batch.commit();
  } catch (error) {
    if (isTransientFirestoreError(error)) return;
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}
