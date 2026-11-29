import { readFileSync } from 'node:fs';
import path from 'node:path';
import { after, before, beforeEach, describe, it } from 'node:test';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
} from 'firebase/firestore';

const PROJECT_ID = 'nablamd-rules-test';
const RULES_PATH = path.resolve(process.cwd(), 'firestore.rules');

let testEnv: RulesTestEnvironment;

function verifiedContext(uid: string) {
  return testEnv.authenticatedContext(uid, {
    email: `${uid}@example.com`,
    email_verified: true,
  });
}

function unverifiedContext(uid: string) {
  return testEnv.authenticatedContext(uid, {
    email: `${uid}@example.com`,
    email_verified: false,
  });
}

function validWorkspacePayload(ownerId: string, id: string) {
  return {
    id,
    ownerId,
    name: 'Physics Notes',
    sourceType: 'cloud',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
}

function validDocumentPayload(ownerId: string, id: string, workspaceId: string) {
  return {
    id,
    ownerId,
    workspaceId,
    folderId: '',
    title: 'Electromagnetism',
    content: '# Maxwell Equations\n$$\\nabla \\cdot E = \\frac{\\rho}{\\varepsilon_0}$$',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
}

function validPluginPayload(ownerId: string, id: string) {
  return {
    id,
    ownerId,
    name: 'Theorem Callout',
    description: 'Highlights theorems',
    scope: 'block',
    pattern: '^::theorem\\s+(.+)$',
    flags: 'gm',
    templateType: 'callout',
    accentColor: 'blue',
    labelPrefix: 'Theorem',
    enabled: true,
    isBuiltIn: false,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
}

function validAiChatPayload(ownerId: string, id: string) {
  return {
    id,
    ownerId,
    title: 'Maxwell Equations Notes',
    docId: '',
    docTitle: '',
    messageCount: 2,
    lastPreview: 'Summary of Maxwell equations.',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
}

function validAiChatMessagePayload(
  ownerId: string,
  chatId: string,
  id: string,
  role: 'user' | 'model' = 'user'
) {
  return {
    id,
    ownerId,
    chatId,
    role,
    text: 'Explain Gauss law briefly.',
    actionLabel: '',
    preferredApply: role === 'model' ? 'insert' : '',
    appliedNotice: '',
    hasImage: false,
    rollbackDocId: '',
    rollbackBefore: '',
    rollbackLabel: '',
    rolledBack: false,
    seq: role === 'user' ? 0 : 1,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
}

async function seedWorkspaceAndDocument(ownerId = 'userA', wsId = 'ws1', docId = 'doc1') {
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    const now = Timestamp.now();
    await setDoc(doc(db, `users/${ownerId}/workspaces/${wsId}`), {
      id: wsId,
      ownerId,
      name: 'Seed Workspace',
      sourceType: 'cloud',
      createdAt: now,
      updatedAt: now,
    });
    await setDoc(doc(db, `users/${ownerId}/documents/${docId}`), {
      id: docId,
      ownerId,
      workspaceId: wsId,
      folderId: '',
      title: 'Seed Document',
      content: 'Initial markdown body',
      createdAt: now,
      updatedAt: now,
    });
  });
}

async function seedAiChatAndMessage(ownerId = 'userA', chatId = 'chat1', msgId = 'msg1') {
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    const now = Timestamp.now();
    await setDoc(doc(db, `users/${ownerId}/aiChats/${chatId}`), {
      id: chatId,
      ownerId,
      title: 'Seed Chat',
      docId: '',
      docTitle: '',
      messageCount: 1,
      lastPreview: 'Hello assistant',
      createdAt: now,
      updatedAt: now,
    });
    await setDoc(doc(db, `users/${ownerId}/aiChats/${chatId}/messages/${msgId}`), {
      id: msgId,
      ownerId,
      chatId,
      role: 'model',
      text: 'Initial assistant reply',
      actionLabel: '',
      preferredApply: 'insert',
      appliedNotice: '',
      hasImage: false,
      rollbackDocId: '',
      rollbackBefore: '',
      rollbackLabel: '',
      rolledBack: false,
      seq: 1,
      createdAt: now,
      updatedAt: now,
    });
  });
}

before(async () => {
  const emulatorHost = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
  const [host, portStr] = emulatorHost.split(':');
  const port = Number(portStr) || 8080;

  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: {
      host,
      port,
      rules: readFileSync(RULES_PATH, 'utf8'),
    },
  });
});

beforeEach(async () => {
  await testEnv.clearFirestore();
});

after(async () => {
  await testEnv.cleanup();
});

describe('Firestore Security Rules — Dirty Dozen (security_spec.md)', () => {
  it('1. Cross-User Read: User B cannot get /users/userA/documents/doc1', async () => {
    await seedWorkspaceAndDocument('userA', 'ws1', 'doc1');
    const userBDb = verifiedContext('userB').firestore();

    await assertFails(getDoc(doc(userBDb, 'users/userA/documents/doc1')));
  });

  it('2. Cross-User List Scrape: User B cannot list /users/userA/documents', async () => {
    await seedWorkspaceAndDocument('userA', 'ws1', 'doc1');
    const userBDb = verifiedContext('userB').firestore();

    await assertFails(
      getDocs(query(collection(userBDb, 'users/userA/documents'), where('ownerId', '==', 'userA')))
    );
  });

  it('3. Unverified Email Write: email_verified=false cannot create a workspace', async () => {
    const unverifiedDb = unverifiedContext('userA').firestore();

    await assertFails(
      setDoc(doc(unverifiedDb, 'users/userA/workspaces/ws1'), validWorkspacePayload('userA', 'ws1'))
    );
  });

  it('4. Owner Spoofing: User A cannot create a document with ownerId="userB"', async () => {
    await seedWorkspaceAndDocument('userA', 'ws1', 'doc1');
    const userADb = verifiedContext('userA').firestore();

    await assertFails(
      setDoc(
        doc(userADb, 'users/userA/documents/doc2'),
        validDocumentPayload('userB', 'doc2', 'ws1')
      )
    );
  });

  it('5. Shadow / Ghost Field Injection: User A cannot create or update a document with { isAdmin: true }', async () => {
    await seedWorkspaceAndDocument('userA', 'ws1', 'doc1');
    const userADb = verifiedContext('userA').firestore();

    await assertFails(
      setDoc(doc(userADb, 'users/userA/documents/doc2'), {
        ...validDocumentPayload('userA', 'doc2', 'ws1'),
        isAdmin: true,
      })
    );

    await assertFails(
      updateDoc(doc(userADb, 'users/userA/documents/doc1'), {
        content: 'Updated body',
        isAdmin: true,
        updatedAt: serverTimestamp(),
      })
    );
  });

  it('6. Orphaned Document: User A cannot create a document referencing non-existent workspaceId="missing-ws"', async () => {
    const userADb = verifiedContext('userA').firestore();

    await assertFails(
      setDoc(
        doc(userADb, 'users/userA/documents/doc1'),
        validDocumentPayload('userA', 'doc1', 'missing-ws')
      )
    );
  });

  it('7. ID Poisoning: User A cannot write invalid or >128-char document IDs', async () => {
    await seedWorkspaceAndDocument('userA', 'ws1', 'doc1');
    const userADb = verifiedContext('userA').firestore();

    const longId = 'a'.repeat(200);
    await assertFails(
      setDoc(
        doc(userADb, `users/userA/documents/${longId}`),
        validDocumentPayload('userA', longId, 'ws1')
      )
    );

    const invalidCharsId = 'doc.invalid$id';
    await assertFails(
      setDoc(
        doc(userADb, `users/userA/documents/${invalidCharsId}`),
        validDocumentPayload('userA', invalidCharsId, 'ws1')
      )
    );
  });

  it('8. Client Timestamp Tampering: User A cannot create a document with a backdated createdAt', async () => {
    await seedWorkspaceAndDocument('userA', 'ws1', 'doc1');
    const userADb = verifiedContext('userA').firestore();

    await assertFails(
      setDoc(doc(userADb, 'users/userA/documents/doc2'), {
        ...validDocumentPayload('userA', 'doc2', 'ws1'),
        createdAt: Timestamp.fromMillis(Date.now() - 86_400_000),
      })
    );
  });

  it('9. Immutable Field Mutation: User A cannot mutate ownerId or createdAt on update', async () => {
    await seedWorkspaceAndDocument('userA', 'ws1', 'doc1');
    const userADb = verifiedContext('userA').firestore();

    await assertFails(
      updateDoc(doc(userADb, 'users/userA/documents/doc1'), {
        ownerId: 'userB',
        updatedAt: serverTimestamp(),
      })
    );

    await assertFails(
      updateDoc(doc(userADb, 'users/userA/documents/doc1'), {
        createdAt: Timestamp.fromMillis(Date.now() - 60_000),
        updatedAt: serverTimestamp(),
      })
    );
  });

  it('10. Oversized Content Payload: User A cannot write content exceeding 250,000 characters', async () => {
    await seedWorkspaceAndDocument('userA', 'ws1', 'doc1');
    const userADb = verifiedContext('userA').firestore();

    await assertFails(
      setDoc(doc(userADb, 'users/userA/documents/doc2'), {
        ...validDocumentPayload('userA', 'doc2', 'ws1'),
        content: 'x'.repeat(250_001),
      })
    );
  });

  it('11. Invalid Enum Injection: User A cannot create a plugin with templateType="raw-html"', async () => {
    const userADb = verifiedContext('userA').firestore();

    await assertFails(
      setDoc(doc(userADb, 'users/userA/plugins/p1'), {
        ...validPluginPayload('userA', 'p1'),
        templateType: 'raw-html',
      })
    );
  });

  it('12. Default Catch-All Probe: Reads and writes on undeclared /admin/secrets and server-only usage collections are denied', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, 'admin/secrets'), { apiKey: 'top-secret' });
      await setDoc(doc(db, 'usage/userA_2026-11'), { creditsUsed: 5, requests: 2 });
      await setDoc(doc(db, 'usageGlobal/2026-11-28'), { creditsUsed: 5 });
    });

    const userADb = verifiedContext('userA').firestore();

    await assertFails(getDoc(doc(userADb, 'admin/secrets')));
    await assertFails(setDoc(doc(userADb, 'admin/secrets'), { hacked: true }));
    await assertFails(getDoc(doc(userADb, 'usage/userA_2026-11')));
    await assertFails(setDoc(doc(userADb, 'usage/userA_2026-11'), { creditsUsed: 0 }));
    await assertFails(getDoc(doc(userADb, 'usageGlobal/2026-11-28')));

    // Sanity check: verified owner CAN still create a valid workspace and document.
    await assertSucceeds(
      setDoc(doc(userADb, 'users/userA/workspaces/wsValid'), validWorkspacePayload('userA', 'wsValid'))
    );
    await assertSucceeds(
      setDoc(
        doc(userADb, 'users/userA/documents/docValid'),
        validDocumentPayload('userA', 'docValid', 'wsValid')
      )
    );
  });
});

describe('Firestore Security Rules — AI Chats & Messages', () => {
  it('1. Cross-User Read: User B cannot get or list User A aiChats or messages', async () => {
    await seedAiChatAndMessage('userA', 'chat1', 'msg1');
    const userBDb = verifiedContext('userB').firestore();

    await assertFails(getDoc(doc(userBDb, 'users/userA/aiChats/chat1')));
    await assertFails(
      getDocs(query(collection(userBDb, 'users/userA/aiChats'), where('ownerId', '==', 'userA')))
    );
    await assertFails(getDoc(doc(userBDb, 'users/userA/aiChats/chat1/messages/msg1')));
    await assertFails(
      getDocs(
        query(
          collection(userBDb, 'users/userA/aiChats/chat1/messages'),
          where('ownerId', '==', 'userA')
        )
      )
    );
  });

  it('2. Unverified Email: email_verified=false cannot read or create aiChats or messages', async () => {
    await seedAiChatAndMessage('userA', 'chat1', 'msg1');
    const unverifiedDb = unverifiedContext('userA').firestore();

    await assertFails(getDoc(doc(unverifiedDb, 'users/userA/aiChats/chat1')));
    await assertFails(
      setDoc(doc(unverifiedDb, 'users/userA/aiChats/chat2'), validAiChatPayload('userA', 'chat2'))
    );
    await assertFails(getDoc(doc(unverifiedDb, 'users/userA/aiChats/chat1/messages/msg1')));
    await assertFails(
      setDoc(
        doc(unverifiedDb, 'users/userA/aiChats/chat1/messages/msg2'),
        validAiChatMessagePayload('userA', 'chat1', 'msg2', 'user')
      )
    );
  });

  it('3. Wrong Enum: Invalid role or preferredApply on aiChats messages is denied', async () => {
    await seedAiChatAndMessage('userA', 'chat1', 'msg1');
    const userADb = verifiedContext('userA').firestore();

    await assertFails(
      setDoc(doc(userADb, 'users/userA/aiChats/chat1/messages/msgBadRole'), {
        ...validAiChatMessagePayload('userA', 'chat1', 'msgBadRole', 'user'),
        role: 'system',
      })
    );

    await assertFails(
      setDoc(doc(userADb, 'users/userA/aiChats/chat1/messages/msgBadApply'), {
        ...validAiChatMessagePayload('userA', 'chat1', 'msgBadApply', 'model'),
        preferredApply: 'execute-shell',
      })
    );
  });

  it('4. Oversize Text: Message text > 40,000 chars or chat title > 120 chars is denied', async () => {
    await seedAiChatAndMessage('userA', 'chat1', 'msg1');
    const userADb = verifiedContext('userA').firestore();

    await assertFails(
      setDoc(doc(userADb, 'users/userA/aiChats/chat1/messages/msgHuge'), {
        ...validAiChatMessagePayload('userA', 'chat1', 'msgHuge', 'user'),
        text: 'x'.repeat(40_001),
      })
    );

    await assertFails(
      setDoc(doc(userADb, 'users/userA/aiChats/chatLongTitle'), {
        ...validAiChatPayload('userA', 'chatLongTitle'),
        title: 't'.repeat(121),
      })
    );
  });

  it('5. Immutable Field Changes: Mutating ownerId, createdAt, chatId, role, or seq is denied', async () => {
    await seedAiChatAndMessage('userA', 'chat1', 'msg1');
    const userADb = verifiedContext('userA').firestore();

    await assertFails(
      updateDoc(doc(userADb, 'users/userA/aiChats/chat1'), {
        ownerId: 'userB',
        updatedAt: serverTimestamp(),
      })
    );

    await assertFails(
      updateDoc(doc(userADb, 'users/userA/aiChats/chat1'), {
        createdAt: Timestamp.fromMillis(Date.now() - 60_000),
        updatedAt: serverTimestamp(),
      })
    );

    await assertFails(
      updateDoc(doc(userADb, 'users/userA/aiChats/chat1/messages/msg1'), {
        role: 'user',
        updatedAt: serverTimestamp(),
      })
    );

    await assertFails(
      updateDoc(doc(userADb, 'users/userA/aiChats/chat1/messages/msg1'), {
        seq: 99,
        updatedAt: serverTimestamp(),
      })
    );

    await assertFails(
      updateDoc(doc(userADb, 'users/userA/aiChats/chat1/messages/msg1'), {
        chatId: 'chat2',
        updatedAt: serverTimestamp(),
      })
    );

    await assertFails(
      updateDoc(doc(userADb, 'users/userA/aiChats/chat1/messages/msg1'), {
        ownerId: 'userB',
        updatedAt: serverTimestamp(),
      })
    );
  });

  it('6. Orphaned Messages: Creating a message under a non-existent aiChat is denied', async () => {
    const userADb = verifiedContext('userA').firestore();

    await assertFails(
      setDoc(
        doc(userADb, 'users/userA/aiChats/missing-chat/messages/msg1'),
        validAiChatMessagePayload('userA', 'missing-chat', 'msg1', 'user')
      )
    );

    // Sanity check: verified owner CAN create a valid chat, add a message, and rename it.
    await assertSucceeds(
      setDoc(doc(userADb, 'users/userA/aiChats/chatOk'), validAiChatPayload('userA', 'chatOk'))
    );
    await assertSucceeds(
      setDoc(
        doc(userADb, 'users/userA/aiChats/chatOk/messages/msgOk'),
        validAiChatMessagePayload('userA', 'chatOk', 'msgOk', 'user')
      )
    );
    await assertSucceeds(
      updateDoc(doc(userADb, 'users/userA/aiChats/chatOk'), {
        title: 'Renamed Chat Title',
        updatedAt: serverTimestamp(),
      })
    );
  });
});

describe('Firestore Security Rules — Server-Only Collections (Entitlements)', () => {
  it('Client SDK cannot read, create, or update entitlements/{uid} (default deny)', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const adminDb = ctx.firestore();
      await setDoc(doc(adminDb, 'entitlements/userA'), {
        plan: 'pro',
        updatedAt: serverTimestamp(),
      });
    });

    const userADb = verifiedContext('userA').firestore();
    await assertFails(getDoc(doc(userADb, 'entitlements/userA')));
    await assertFails(
      setDoc(doc(userADb, 'entitlements/userA'), {
        plan: 'pro',
        updatedAt: serverTimestamp(),
      })
    );
    await assertFails(
      updateDoc(doc(userADb, 'entitlements/userA'), {
        plan: 'pro',
        updatedAt: serverTimestamp(),
      })
    );
  });
});

describe('Firestore Security Rules — Document Versions (Server-Only Writes)', () => {
  async function seedVersion(ownerId = 'userA', docId = 'doc1', versionId = 'ver1') {
    await seedWorkspaceAndDocument(ownerId, 'ws1', docId);
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const adminDb = ctx.firestore();
      const now = Timestamp.now();
      await setDoc(doc(adminDb, `users/${ownerId}/documents/${docId}/versions/${versionId}`), {
        id: versionId,
        ownerId,
        docId,
        title: 'Seed Document',
        content: 'Snapshot body',
        contentHash: 'a'.repeat(64),
        reason: 'manual',
        label: 'Checkpoint 1',
        pinned: true,
        createdAtMs: Date.now(),
        createdAt: now,
      });
    });
  }

  it('1. Verified owner can get and list their own note versions', async () => {
    await seedVersion('userA', 'doc1', 'ver1');
    const userADb = verifiedContext('userA').firestore();

    await assertSucceeds(getDoc(doc(userADb, 'users/userA/documents/doc1/versions/ver1')));
    await assertSucceeds(
      getDocs(
        query(
          collection(userADb, 'users/userA/documents/doc1/versions'),
          where('ownerId', '==', 'userA')
        )
      )
    );
  });

  it('2. Client cannot create, update, or delete a version snapshot (server-only via Admin SDK)', async () => {
    await seedVersion('userA', 'doc1', 'ver1');
    const userADb = verifiedContext('userA').firestore();

    await assertFails(
      setDoc(doc(userADb, 'users/userA/documents/doc1/versions/verClient'), {
        id: 'verClient',
        ownerId: 'userA',
        docId: 'doc1',
        title: 'Spoofed',
        content: 'Client-written snapshot',
        contentHash: 'b'.repeat(64),
        reason: 'manual',
        label: 'Client write',
        pinned: true,
        createdAtMs: Date.now(),
        createdAt: serverTimestamp(),
      })
    );

    await assertFails(
      updateDoc(doc(userADb, 'users/userA/documents/doc1/versions/ver1'), {
        label: 'Tampered label',
        pinned: false,
      })
    );

    await assertFails(deleteDoc(doc(userADb, 'users/userA/documents/doc1/versions/ver1')));
  });

  it('3. Cross-user read/list on another user note versions is denied', async () => {
    await seedVersion('userA', 'doc1', 'ver1');
    const userBDb = verifiedContext('userB').firestore();

    await assertFails(getDoc(doc(userBDb, 'users/userA/documents/doc1/versions/ver1')));
    await assertFails(
      getDocs(
        query(
          collection(userBDb, 'users/userA/documents/doc1/versions'),
          where('ownerId', '==', 'userA')
        )
      )
    );
  });

  it('4. Unverified email owner cannot read or list note versions', async () => {
    await seedVersion('userA', 'doc1', 'ver1');
    const unverifiedDb = unverifiedContext('userA').firestore();

    await assertFails(getDoc(doc(unverifiedDb, 'users/userA/documents/doc1/versions/ver1')));
    await assertFails(
      getDocs(
        query(
          collection(unverifiedDb, 'users/userA/documents/doc1/versions'),
          where('ownerId', '==', 'userA')
        )
      )
    );
  });
});

describe('Firestore Security Rules — Public Share Snapshots (Server-Only)', () => {
  const shareHash = 'c'.repeat(64);

  async function seedShare(ownerUid: string, docId: string, hash: string) {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const adminDb = ctx.firestore();
      await setDoc(doc(adminDb, `shares/${hash}`), {
        ownerUid,
        docId,
        title: 'Shared Physics Snapshot',
        content: '# Maxwell\n$$\\nabla \\cdot E = \\frac{\\rho}{\\varepsilon_0}$$',
        createdAtMs: Date.now(),
        updatedAtMs: Date.now(),
        createdAt: Timestamp.now(),
        updatedAt: Timestamp.now(),
        expiresAtMs: null,
        expiresAt: null,
        revoked: false,
      });
    });
  }

  it('1. Unauthenticated client cannot read, list, create, update, or delete shares/{hash}', async () => {
    await seedShare('userA', 'doc1', shareHash);
    const anonDb = testEnv.unauthenticatedContext().firestore();

    await assertFails(getDoc(doc(anonDb, `shares/${shareHash}`)));
    await assertFails(getDocs(collection(anonDb, 'shares')));
    await assertFails(
      setDoc(doc(anonDb, `shares/${'d'.repeat(64)}`), {
        ownerUid: 'userA',
        docId: 'doc1',
        title: 'Spoofed',
        content: 'Injected',
        revoked: false,
      })
    );
    await assertFails(updateDoc(doc(anonDb, `shares/${shareHash}`), { revoked: true }));
    await assertFails(deleteDoc(doc(anonDb, `shares/${shareHash}`)));
  });

  it('2. Verified owner (userA) cannot read, list, create, update, or delete their own shares/{hash} directly', async () => {
    await seedShare('userA', 'doc1', shareHash);
    const userADb = verifiedContext('userA').firestore();

    await assertFails(getDoc(doc(userADb, `shares/${shareHash}`)));
    await assertFails(
      getDocs(query(collection(userADb, 'shares'), where('ownerUid', '==', 'userA')))
    );
    await assertFails(
      setDoc(doc(userADb, `shares/${'e'.repeat(64)}`), {
        ownerUid: 'userA',
        docId: 'doc1',
        title: 'Direct write',
        content: 'Bypassing server',
        revoked: false,
      })
    );
    await assertFails(
      updateDoc(doc(userADb, `shares/${shareHash}`), {
        title: 'Tampered',
      })
    );
    await assertFails(deleteDoc(doc(userADb, `shares/${shareHash}`)));
  });

  it('3. Another verified user (userB) cannot read, list, create, update, or delete shares/{hash} or userA notes', async () => {
    await seedShare('userA', 'doc1', shareHash);
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const adminDb = ctx.firestore();
      await setDoc(doc(adminDb, 'users/userA/documents/doc1'), {
        id: 'doc1',
        ownerId: 'userA',
        workspaceId: 'ws1',
        folderId: '',
        title: 'Private Note',
        content: 'Secret content',
        createdAt: Timestamp.now(),
        updatedAt: Timestamp.now(),
      });
    });

    const userBDb = verifiedContext('userB').firestore();

    await assertFails(getDoc(doc(userBDb, `shares/${shareHash}`)));
    await assertFails(getDocs(collection(userBDb, 'shares')));
    await assertFails(updateDoc(doc(userBDb, `shares/${shareHash}`), { revoked: true }));
    await assertFails(deleteDoc(doc(userBDb, `shares/${shareHash}`)));
    await assertFails(getDoc(doc(userBDb, 'users/userA/documents/doc1')));
    await assertFails(getDocs(collection(userBDb, 'users/userA/documents')));
  });
});
