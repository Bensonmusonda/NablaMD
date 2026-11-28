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
      setDoc(doc(userADb, `users/userA/documents/${longId}`), validDocumentPayload('userA', longId, 'ws1'))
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
