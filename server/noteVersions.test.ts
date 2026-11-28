import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { PRO_FEATURE_MESSAGE } from '../shared/plans.ts';
import {
  createInMemoryVersionStore,
  createNoteVersion,
  deleteNoteCascade,
  listNoteVersions,
  NoteNotFoundError,
  parseCreateVersionBody,
  restoreNoteVersion,
  VersionCapReachedError,
  VersionValidationError,
} from './noteVersions.ts';

describe('noteVersions — per-plan cap, pinning, deduplication & concurrency', () => {
  it('enforces Free plan cap of 10 by evicting the oldest AUTO snapshot', async () => {
    const store = createInMemoryVersionStore();
    store.setPlan('userA', 'free');

    for (let i = 1; i <= 15; i += 1) {
      store.setNote('userA', {
        id: 'doc1',
        ownerId: 'userA',
        title: 'Physics Notes',
        content: `Revision ${i}`,
      });
      const res = await createNoteVersion(store, {
        uid: 'userA',
        docId: 'doc1',
        reason: 'auto',
        nowMs: 1_000 + i * 10,
      });
      assert.equal(res.skipped, false);
      assert.equal(res.limit, 10);
      assert.ok(res.count <= 10, `Count ${res.count} exceeded free cap 10`);
      if (i > 10) {
        assert.equal(res.evictedCount, 1);
      }
    }

    const listed = await listNoteVersions(store, { uid: 'userA', docId: 'doc1' });
    assert.equal(listed.count, 10);
    assert.equal(listed.limit, 10);
    // Newest 10 (Revision 15 down to Revision 6) should remain
    assert.equal(listed.versions[0].content, 'Revision 15');
    assert.equal(listed.versions[9].content, 'Revision 6');
  });

  it('enforces Pro plan cap of 100 by evicting the oldest AUTO snapshot', async () => {
    const store = createInMemoryVersionStore();
    store.setPlan('userPro', 'pro');

    for (let i = 1; i <= 105; i += 1) {
      store.setNote('userPro', {
        id: 'docPro',
        ownerId: 'userPro',
        title: 'Research Draft',
        content: `Pro revision ${i}`,
      });
      const res = await createNoteVersion(store, {
        uid: 'userPro',
        docId: 'docPro',
        reason: 'auto',
        nowMs: 10_000 + i * 10,
      });
      assert.equal(res.limit, 100);
      assert.ok(res.count <= 100);
    }

    const listed = await listNoteVersions(store, { uid: 'userPro', docId: 'docPro' });
    assert.equal(listed.count, 100);
    assert.equal(listed.versions[0].content, 'Pro revision 105');
    assert.equal(listed.versions[99].content, 'Pro revision 6');
  });

  it('never evicts pinned (manual) snapshots when making room for new snapshots', async () => {
    const store = createInMemoryVersionStore();
    store.setPlan('userA', 'free');

    // Create 3 pinned snapshots first (oldest timestamps!)
    for (let i = 1; i <= 3; i += 1) {
      store.setNote('userA', {
        id: 'doc1',
        ownerId: 'userA',
        title: 'Note',
        content: `Pinned milestone ${i}`,
      });
      await createNoteVersion(store, {
        uid: 'userA',
        docId: 'doc1',
        reason: 'manual',
        label: `Milestone ${i}`,
        nowMs: 1_000 + i * 10,
      });
    }

    // Create 12 auto snapshots — should only ever evict older auto snapshots, never pinned ones
    for (let i = 1; i <= 12; i += 1) {
      store.setNote('userA', {
        id: 'doc1',
        ownerId: 'userA',
        title: 'Note',
        content: `Auto edit ${i}`,
      });
      await createNoteVersion(store, {
        uid: 'userA',
        docId: 'doc1',
        reason: 'auto',
        nowMs: 2_000 + i * 10,
      });
    }

    const listed = await listNoteVersions(store, { uid: 'userA', docId: 'doc1' });
    assert.equal(listed.count, 10);
    assert.equal(listed.pinnedCount, 3);

    const pinnedLabels = listed.versions
      .filter((v) => v.pinned)
      .map((v) => v.label)
      .sort();
    assert.deepEqual(pinnedLabels, ['Milestone 1', 'Milestone 2', 'Milestone 3']);

    // Remaining 7 auto snapshots should be Auto edit 6..12
    const autoContents = listed.versions
      .filter((v) => !v.pinned)
      .map((v) => v.content);
    assert.equal(autoContents.length, 7);
    assert.equal(autoContents[0], 'Auto edit 12');
    assert.equal(autoContents[6], 'Auto edit 6');
  });

  it('returns 409 VersionCapReachedError when every snapshot is pinned (with upgrade hint on Free)', async () => {
    const store = createInMemoryVersionStore();
    store.setPlan('userFree', 'free');

    for (let i = 1; i <= 10; i += 1) {
      store.setNote('userFree', {
        id: 'doc1',
        ownerId: 'userFree',
        title: 'Note',
        content: `Pinned ${i}`,
      });
      await createNoteVersion(store, {
        uid: 'userFree',
        docId: 'doc1',
        reason: 'manual',
        label: `Save ${i}`,
        nowMs: 1_000 + i * 10,
      });
    }

    store.setNote('userFree', {
      id: 'doc1',
      ownerId: 'userFree',
      title: 'Note',
      content: 'Pinned 11 should fail',
    });

    await assert.rejects(
      () =>
        createNoteVersion(store, {
          uid: 'userFree',
          docId: 'doc1',
          reason: 'manual',
          label: 'Save 11',
        }),
      (err: unknown) => {
        assert.ok(err instanceof VersionCapReachedError);
        assert.equal(err.status, 409);
        assert.equal(err.upgradeHint, true);
        assert.ok(err.message.includes(PRO_FEATURE_MESSAGE));
        return true;
      }
    );

    // Pro user with 100 pinned snapshots gets 409 without free upgrade hint
    store.setPlan('userPro', 'pro');
    for (let i = 1; i <= 100; i += 1) {
      store.setNote('userPro', {
        id: 'docPro',
        ownerId: 'userPro',
        title: 'Note',
        content: `Pro pinned ${i}`,
      });
      await createNoteVersion(store, {
        uid: 'userPro',
        docId: 'docPro',
        reason: 'manual',
        label: `v${i}`,
        nowMs: 5_000 + i * 10,
      });
    }
    store.setNote('userPro', {
      id: 'docPro',
      ownerId: 'userPro',
      title: 'Note',
      content: 'Pro pinned 101',
    });
    await assert.rejects(
      () =>
        createNoteVersion(store, {
          uid: 'userPro',
          docId: 'docPro',
          reason: 'manual',
        }),
      (err: unknown) => {
        assert.ok(err instanceof VersionCapReachedError);
        assert.equal(err.status, 409);
        assert.equal(err.upgradeHint, false);
        assert.ok(!err.message.includes(PRO_FEATURE_MESSAGE));
        return true;
      }
    );
  });

  it('skips duplicate snapshots when content hash matches the latest snapshot', async () => {
    const store = createInMemoryVersionStore();
    store.setPlan('userA', 'free');
    store.setNote('userA', {
      id: 'doc1',
      ownerId: 'userA',
      title: 'Note',
      content: 'Unchanged body $E = mc^2$',
    });

    const first = await createNoteVersion(store, {
      uid: 'userA',
      docId: 'doc1',
      reason: 'manual',
      label: 'Initial',
    });
    assert.equal(first.skipped, false);
    assert.equal(first.count, 1);

    // Spam 20 identical requests — none should create a snapshot or burn the cap
    for (let i = 0; i < 20; i += 1) {
      const dup = await createNoteVersion(store, {
        uid: 'userA',
        docId: 'doc1',
        reason: 'manual',
        label: `Spam ${i}`,
      });
      assert.equal(dup.skipped, true);
      assert.equal(dup.skipReason, 'duplicate');
      assert.equal(dup.count, 1);
      assert.equal(dup.version.id, first.version.id);
    }

    assert.equal(store.getRawVersions('userA', 'doc1').length, 1);
  });

  it('prevents concurrent snapshot requests from exceeding the cap', async () => {
    const store = createInMemoryVersionStore({ yieldDelayMs: 2 });
    store.setPlan('userA', 'free');

    // Launch 25 concurrent snapshot requests where note content mutates between ticks
    let seq = 0;
    const tasks = Array.from({ length: 25 }, async (_, idx) => {
      seq += 1;
      store.setNote('userA', {
        id: 'doc1',
        ownerId: 'userA',
        title: 'Concurrent Note',
        content: `Concurrent body #${idx}-${seq}`,
      });
      return createNoteVersion(store, {
        uid: 'userA',
        docId: 'doc1',
        reason: 'auto',
      });
    });

    const results = await Promise.all(tasks);
    for (const r of results) {
      assert.ok(r.count <= 10, `Concurrent request observed count ${r.count} > 10`);
    }

    const finalVersions = store.getRawVersions('userA', 'doc1');
    assert.ok(finalVersions.length <= 10, `Final count ${finalVersions.length} exceeded free cap 10`);
  });

  it('saves a pre-restore snapshot first and restores old content atomically', async () => {
    const store = createInMemoryVersionStore();
    store.setPlan('userA', 'free');

    store.setNote('userA', {
      id: 'doc1',
      ownerId: 'userA',
      title: 'Note',
      content: 'Version 1 content',
    });
    const v1 = await createNoteVersion(store, {
      uid: 'userA',
      docId: 'doc1',
      reason: 'manual',
      label: 'v1',
      nowMs: 1_000,
    });

    // User edits the note afterwards without manually saving
    store.setNote('userA', {
      id: 'doc1',
      ownerId: 'userA',
      title: 'Note',
      content: 'Current unsaved edits',
    });

    const restored = await restoreNoteVersion(store, {
      uid: 'userA',
      docId: 'doc1',
      versionId: v1.version.id,
      nowMs: 2_000,
    });

    assert.equal(restored.restoredVersionId, v1.version.id);
    assert.equal(restored.content, 'Version 1 content');
    assert.equal(restored.skippedPreRestore, false);
    assert.ok(restored.preRestoreVersion);
    assert.equal(restored.preRestoreVersion?.reason, 'pre-restore');
    assert.equal(restored.preRestoreVersion?.content, 'Current unsaved edits');
    assert.equal(restored.preRestoreVersion?.pinned, false);

    // Note content in store is now Version 1 content
    const noteNow = await store.getNote('userA', 'doc1');
    assert.equal(noteNow?.content, 'Version 1 content');
  });

  it('rejects unknown/oversized request body fields and missing or cross-user notes', async () => {
    assert.throws(
      () => parseCreateVersionBody({ reason: 'manual', content: 'spoofed payload' }),
      VersionValidationError
    );
    assert.throws(
      () => parseCreateVersionBody({ reason: 'pre-restore' }),
      VersionValidationError
    );
    assert.throws(
      () => parseCreateVersionBody({ reason: 'manual', label: 'x'.repeat(81) }),
      VersionValidationError
    );
    // Auto reason ignores custom label so clients cannot spoof pinned labels
    assert.deepEqual(parseCreateVersionBody({ reason: 'auto', label: 'Spoofed pin' }), {
      reason: 'auto',
    });
    assert.deepEqual(parseCreateVersionBody({ reason: 'manual', label: '  Checkpoint 1  ' }), {
      reason: 'manual',
      label: 'Checkpoint 1',
    });

    const store = createInMemoryVersionStore();
    store.setNote('userA', {
      id: 'doc1',
      ownerId: 'userA',
      title: 'Private Note',
      content: 'Secret',
    });

    await assert.rejects(
      () => createNoteVersion(store, { uid: 'userB', docId: 'doc1', reason: 'manual' }),
      NoteNotFoundError
    );
    await assert.rejects(
      () => createNoteVersion(store, { uid: 'userA', docId: 'missing', reason: 'manual' }),
      NoteNotFoundError
    );
  });

  it('cascade-deletes note and versions, and sweeps orphaned versions if parent doc was deleted directly', async () => {
    const store = createInMemoryVersionStore();
    store.setPlan('userA', 'free');
    store.setNote('userA', { id: 'doc1', ownerId: 'userA', title: 'Note', content: 'v1' });
    await createNoteVersion(store, { uid: 'userA', docId: 'doc1', reason: 'manual', nowMs: 100 });
    store.setNote('userA', { id: 'doc1', ownerId: 'userA', title: 'Note', content: 'v2' });
    await createNoteVersion(store, { uid: 'userA', docId: 'doc1', reason: 'auto', nowMs: 200 });

    const delRes = await deleteNoteCascade(store, { uid: 'userA', docId: 'doc1' });
    assert.equal(delRes.deletedNote, true);
    assert.equal(delRes.deletedVersions, 2);
    assert.equal(await store.getNote('userA', 'doc1'), null);
    assert.equal(store.getRawVersions('userA', 'doc1').length, 0);

    // Simulate direct client deleteDoc leaving orphaned versions
    store.setNote('userA', { id: 'docOrphan', ownerId: 'userA', title: 'Orphan', content: 'abc' });
    await createNoteVersion(store, { uid: 'userA', docId: 'docOrphan', reason: 'auto', nowMs: 300 });
    store.deleteNoteOnly('userA', 'docOrphan');
    assert.equal(store.getRawVersions('userA', 'docOrphan').length, 1);

    const sweepRes = await deleteNoteCascade(store, { uid: 'userA', docId: 'docOrphan' });
    assert.equal(sweepRes.deletedNote, false);
    assert.equal(sweepRes.deletedVersions, 1);
    assert.equal(store.getRawVersions('userA', 'docOrphan').length, 0);
  });
});
