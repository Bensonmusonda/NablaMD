import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { PRO_FEATURE_MESSAGE } from '../shared/plans.ts';
import {
  createInMemoryVersionStore,
  createNoteVersion,
  deleteNoteCascade,
  deleteNoteVersion,
  listNoteVersions,
  NoteNotFoundError,
  parseCreateVersionBody,
  parseUpdateVersionBody,
  restoreNoteVersion,
  setNoteVersionPinned,
  VersionCapReachedError,
  VersionNotFoundError,
  VersionValidationError,
} from './noteVersions.ts';

describe('noteVersions — per-plan cap, pinning, undo slot, delete/unpin & concurrency', () => {
  it('enforces Free plan cap of 10: with 10 unpinned snapshots, the 11th save evicts the oldest', async () => {
    const store = createInMemoryVersionStore();
    store.setPlan('userA', 'free');

    for (let i = 1; i <= 11; i += 1) {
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
      assert.equal(res.version.pinned, false);
      assert.ok(res.count <= 10, `Count ${res.count} exceeded free cap 10`);
      assert.equal(res.evictedCount, i === 11 ? 1 : 0);
    }

    const listed = await listNoteVersions(store, { uid: 'userA', docId: 'doc1' });
    assert.equal(listed.count, 10);
    assert.equal(listed.cappedCount, 10);
    assert.equal(listed.pinnedCount, 0);
    // Newest 10 (Revision 11 down to Revision 2) should remain; Revision 1 was evicted
    assert.equal(listed.versions[0].content, 'Revision 11');
    assert.equal(listed.versions[9].content, 'Revision 2');
  });

  it('enforces Pro plan cap of 100 by evicting the oldest unpinned snapshot', async () => {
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

  it('pinning policy: unlabeled manual saves are unpinned and evictable, while labeled manual saves are pinned and protected', async () => {
    const store = createInMemoryVersionStore();
    store.setPlan('userA', 'free');

    // Save 1 labeled (pinned) snapshot first (oldest!)
    store.setNote('userA', { id: 'doc1', ownerId: 'userA', title: 'Note', content: 'Labeled v1' });
    const labeled = await createNoteVersion(store, {
      uid: 'userA',
      docId: 'doc1',
      reason: 'manual',
      label: 'Milestone 1',
      nowMs: 1_000,
    });
    assert.equal(labeled.version.pinned, true);
    assert.equal(labeled.version.label, 'Milestone 1');

    // Save 10 unlabeled manual snapshots — all should be unpinned, and the 11th total save evicts the oldest unlabeled one
    for (let i = 1; i <= 10; i += 1) {
      store.setNote('userA', {
        id: 'doc1',
        ownerId: 'userA',
        title: 'Note',
        content: `Unlabeled manual ${i}`,
      });
      const res = await createNoteVersion(store, {
        uid: 'userA',
        docId: 'doc1',
        reason: 'manual',
        nowMs: 2_000 + i * 10,
      });
      assert.equal(res.version.pinned, false);
      assert.equal(res.evictedCount, i === 10 ? 1 : 0);
    }

    const listed = await listNoteVersions(store, { uid: 'userA', docId: 'doc1' });
    assert.equal(listed.count, 10);
    assert.equal(listed.pinnedCount, 1);
    assert.ok(listed.versions.some((v) => v.id === labeled.version.id && v.pinned));
    assert.ok(!listed.versions.some((v) => v.content === 'Unlabeled manual 1'));
    assert.ok(listed.versions.some((v) => v.content === 'Unlabeled manual 2'));
    assert.ok(listed.versions.some((v) => v.content === 'Unlabeled manual 10'));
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
        assert.ok(err.message.includes('Delete or unpin a version to make room.'));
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
          label: 'v101',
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

  it('(a) restore succeeds when history is 10/10 full of pinned snapshots', async () => {
    const store = createInMemoryVersionStore();
    store.setPlan('userFree', 'free');

    let firstVersionId = '';
    for (let i = 1; i <= 10; i += 1) {
      store.setNote('userFree', {
        id: 'docFull',
        ownerId: 'userFree',
        title: 'Full Note',
        content: `Pinned content ${i}`,
      });
      const res = await createNoteVersion(store, {
        uid: 'userFree',
        docId: 'docFull',
        reason: 'manual',
        label: `Pin ${i}`,
        nowMs: 1_000 + i * 10,
      });
      if (i === 1) firstVersionId = res.version.id;
    }

    // Make unsaved edits on top of 10/10 pinned snapshots
    store.setNote('userFree', {
      id: 'docFull',
      ownerId: 'userFree',
      title: 'Full Note',
      content: 'Unsaved edits before restore',
    });

    // Normal save is still blocked with 409
    await assert.rejects(
      () =>
        createNoteVersion(store, {
          uid: 'userFree',
          docId: 'docFull',
          reason: 'manual',
          label: 'Pin 11',
        }),
      VersionCapReachedError
    );

    // Restore MUST succeed using the reserved undo slot
    const restored = await restoreNoteVersion(store, {
      uid: 'userFree',
      docId: 'docFull',
      versionId: firstVersionId,
      nowMs: 5_000,
    });

    assert.equal(restored.restoredVersionId, firstVersionId);
    assert.equal(restored.content, 'Pinned content 1');
    assert.equal(restored.skippedPreRestore, false);
    assert.ok(restored.preRestoreVersion);
    assert.equal(restored.preRestoreVersion?.reason, 'pre-restore');
    assert.equal(restored.preRestoreVersion?.content, 'Unsaved edits before restore');
    assert.equal(restored.preRestoreVersion?.pinned, false);
    assert.equal(restored.cappedCount, 10);
    assert.equal(restored.count, 11); // limit + 1
    assert.equal(restored.hasReservedPreRestore, true);

    const noteAfter = await store.getNote('userFree', 'docFull');
    assert.equal(noteAfter?.content, 'Pinned content 1');

    // User can undo the restore by restoring the pre-restore snapshot
    const undone = await restoreNoteVersion(store, {
      uid: 'userFree',
      docId: 'docFull',
      versionId: restored.preRestoreVersion!.id,
      nowMs: 6_000,
    });
    assert.equal(undone.content, 'Unsaved edits before restore');
    assert.equal(undone.count, 11); // Replaced previous pre-restore slot; never exceeds limit + 1
    assert.equal((await store.getNote('userFree', 'docFull'))?.content, 'Unsaved edits before restore');
  });

  it('(b) total count never exceeds limit + 1 across repeated restores, and skips identical pre-restore', async () => {
    const store = createInMemoryVersionStore();
    store.setPlan('userFree', 'free');

    const pinnedIds: string[] = [];
    for (let i = 1; i <= 10; i += 1) {
      store.setNote('userFree', {
        id: 'docRep',
        ownerId: 'userFree',
        title: 'Note',
        content: `Pinned ${i}`,
      });
      const created = await createNoteVersion(store, {
        uid: 'userFree',
        docId: 'docRep',
        reason: 'manual',
        label: `P${i}`,
        nowMs: 1_000 + i * 10,
      });
      pinnedIds.push(created.version.id);
    }

    // Restoring when note content === latest snapshot skips creating a duplicate pre-restore
    const skippedRes = await restoreNoteVersion(store, {
      uid: 'userFree',
      docId: 'docRep',
      versionId: pinnedIds[0],
      nowMs: 2_000,
    });
    assert.equal(skippedRes.skippedPreRestore, true);
    assert.equal(skippedRes.preRestoreVersion, null);
    assert.equal(skippedRes.count, 10);
    assert.equal((await store.getNote('userFree', 'docRep'))?.content, 'Pinned 1');

    // Perform 6 repeated restores with unique intermediate edits; total must stay <= 11 (limit + 1)
    for (let r = 1; r <= 6; r += 1) {
      store.setNote('userFree', {
        id: 'docRep',
        ownerId: 'userFree',
        title: 'Note',
        content: `Edited before restore #${r}`,
      });
      const res = await restoreNoteVersion(store, {
        uid: 'userFree',
        docId: 'docRep',
        versionId: pinnedIds[r % pinnedIds.length],
        nowMs: 3_000 + r * 100,
      });
      assert.equal(res.skippedPreRestore, false);
      assert.ok(res.count <= 11, `Total count ${res.count} exceeded limit + 1 (11)`);
      assert.equal(res.count, 11);
      assert.equal(res.cappedCount, 10);
      assert.equal(res.pinnedCount, 10);
      assert.equal(store.getRawVersions('userFree', 'docRep').length, 11);
      const preRestores = store
        .getRawVersions('userFree', 'docRep')
        .filter((v) => v.reason === 'pre-restore');
      assert.equal(preRestores.length, 1);
      assert.equal(preRestores[0].content, `Edited before restore #${r}`);
    }
  });

  it('(c) deleting a version frees a slot and a following save succeeds', async () => {
    const store = createInMemoryVersionStore();
    store.setPlan('userFree', 'free');

    let victimId = '';
    for (let i = 1; i <= 10; i += 1) {
      store.setNote('userFree', {
        id: 'docDel',
        ownerId: 'userFree',
        title: 'Note',
        content: `Milestone ${i}`,
      });
      const res = await createNoteVersion(store, {
        uid: 'userFree',
        docId: 'docDel',
        reason: 'manual',
        label: `M${i}`,
        nowMs: 1_000 + i * 10,
      });
      if (i === 5) victimId = res.version.id;
    }

    store.setNote('userFree', {
      id: 'docDel',
      ownerId: 'userFree',
      title: 'Note',
      content: 'Milestone 11',
    });

    await assert.rejects(
      () =>
        createNoteVersion(store, {
          uid: 'userFree',
          docId: 'docDel',
          reason: 'manual',
          label: 'M11',
        }),
      VersionCapReachedError
    );

    const delRes = await deleteNoteVersion(store, {
      uid: 'userFree',
      docId: 'docDel',
      versionId: victimId,
    });
    assert.equal(delRes.deletedVersionId, victimId);
    assert.equal(delRes.count, 9);
    assert.equal(delRes.pinnedCount, 9);

    const saved = await createNoteVersion(store, {
      uid: 'userFree',
      docId: 'docDel',
      reason: 'manual',
      label: 'M11',
      nowMs: 5_000,
    });
    assert.equal(saved.skipped, false);
    assert.equal(saved.count, 10);
    assert.equal(saved.pinnedCount, 10);
    assert.equal(saved.version.label, 'M11');
  });

  it('(d) unpinning makes a snapshot evictable, and pinning a reserved pre-restore enforces the cap', async () => {
    const store = createInMemoryVersionStore();
    store.setPlan('userFree', 'free');

    const ids: string[] = [];
    for (let i = 1; i <= 10; i += 1) {
      store.setNote('userFree', {
        id: 'docUnpin',
        ownerId: 'userFree',
        title: 'Note',
        content: `Pinned ${i}`,
      });
      const res = await createNoteVersion(store, {
        uid: 'userFree',
        docId: 'docUnpin',
        reason: 'manual',
        label: `P${i}`,
        nowMs: 1_000 + i * 10,
      });
      ids.push(res.version.id);
    }

    // Create a reserved pre-restore snapshot while at 10/10 pinned
    store.setNote('userFree', {
      id: 'docUnpin',
      ownerId: 'userFree',
      title: 'Note',
      content: 'Unsaved before restore',
    });
    const restored = await restoreNoteVersion(store, {
      uid: 'userFree',
      docId: 'docUnpin',
      versionId: ids[0],
      nowMs: 2_000,
    });
    const preRestoreId = restored.preRestoreVersion!.id;

    // Pinning the reserved pre-restore snapshot while 10/10 slots are pinned must fail with 409
    await assert.rejects(
      () =>
        setNoteVersionPinned(store, {
          uid: 'userFree',
          docId: 'docUnpin',
          versionId: preRestoreId,
          pinned: true,
        }),
      VersionCapReachedError
    );

    // Unpin P3 so it becomes evictable
    const unpinned = await setNoteVersionPinned(store, {
      uid: 'userFree',
      docId: 'docUnpin',
      versionId: ids[2],
      pinned: false,
    });
    assert.equal(unpinned.version.pinned, false);
    assert.equal(unpinned.pinnedCount, 9);

    // Next save must evict P3 (the only unpinned capped snapshot) and succeed!
    store.setNote('userFree', {
      id: 'docUnpin',
      ownerId: 'userFree',
      title: 'Note',
      content: 'Brand new content after unpin',
    });
    const saved = await createNoteVersion(store, {
      uid: 'userFree',
      docId: 'docUnpin',
      reason: 'manual',
      label: 'P11',
      nowMs: 3_000,
    });
    assert.equal(saved.evictedCount, 1);
    assert.equal(saved.cappedCount, 10);
    assert.equal(saved.pinnedCount, 10);
    assert.equal(saved.count, 11); // 10 capped + 1 reserved pre-restore
    const remainingIds = store.getRawVersions('userFree', 'docUnpin').map((v) => v.id);
    assert.ok(!remainingIds.includes(ids[2]), 'Unpinned version P3 should have been evicted');
    assert.ok(remainingIds.includes(saved.version.id));
  });

  it('(e) one user cannot delete or pin/unpin another user’s version', async () => {
    const store = createInMemoryVersionStore();
    store.setPlan('userA', 'free');
    store.setPlan('userB', 'free');
    store.setNote('userA', {
      id: 'docSecret',
      ownerId: 'userA',
      title: 'Private',
      content: 'Top secret',
    });
    const vA = await createNoteVersion(store, {
      uid: 'userA',
      docId: 'docSecret',
      reason: 'manual',
      label: 'Keep',
      nowMs: 1_000,
    });

    await assert.rejects(
      () => deleteNoteVersion(store, { uid: 'userB', docId: 'docSecret', versionId: vA.version.id }),
      NoteNotFoundError
    );
    await assert.rejects(
      () =>
        setNoteVersionPinned(store, {
          uid: 'userB',
          docId: 'docSecret',
          versionId: vA.version.id,
          pinned: false,
        }),
      NoteNotFoundError
    );

    // Also test missing versionId on userA's own note
    await assert.rejects(
      () => deleteNoteVersion(store, { uid: 'userA', docId: 'docSecret', versionId: 'ver_missing' }),
      VersionNotFoundError
    );

    // Verify userA's version is completely untouched
    const raw = store.getRawVersions('userA', 'docSecret');
    assert.equal(raw.length, 1);
    assert.equal(raw[0].id, vA.version.id);
    assert.equal(raw[0].pinned, true);
  });

  it('(f) concurrent saves and deletes cannot exceed the cap', async () => {
    const store = createInMemoryVersionStore({ yieldDelayMs: 2 });
    store.setPlan('userA', 'free');

    // Seed 5 initial versions
    const seededIds: string[] = [];
    for (let i = 1; i <= 5; i += 1) {
      store.setNote('userA', {
        id: 'docConc',
        ownerId: 'userA',
        title: 'Concurrent Note',
        content: `Seed ${i}`,
      });
      const r = await createNoteVersion(store, {
        uid: 'userA',
        docId: 'docConc',
        reason: 'auto',
        nowMs: 1_000 + i * 10,
      });
      seededIds.push(r.version.id);
    }

    // Launch 20 concurrent saves mixed with deletes of seeded versions
    const tasks: Array<Promise<unknown>> = [];
    for (let i = 1; i <= 20; i += 1) {
      tasks.push(
        (async () => {
          store.setNote('userA', {
            id: 'docConc',
            ownerId: 'userA',
            title: 'Concurrent Note',
            content: `Concurrent body #${i}`,
          });
          const res = await createNoteVersion(store, {
            uid: 'userA',
            docId: 'docConc',
            reason: i % 2 === 0 ? 'manual' : 'auto',
          });
          assert.ok(res.cappedCount <= 10, `Observed cappedCount ${res.cappedCount} > 10`);
          assert.ok(res.count <= 10, `Observed count ${res.count} > 10`);
        })()
      );
      if (i <= seededIds.length) {
        const targetId = seededIds[i - 1];
        tasks.push(
          deleteNoteVersion(store, {
            uid: 'userA',
            docId: 'docConc',
            versionId: targetId,
          }).catch((err) => {
            // Acceptable if already evicted by a concurrent save
            if (!(err instanceof VersionNotFoundError)) throw err;
          })
        );
      }
    }

    await Promise.all(tasks);

    const finalVersions = store.getRawVersions('userA', 'docConc');
    assert.ok(finalVersions.length <= 10, `Final count ${finalVersions.length} exceeded free cap 10`);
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

  it('validates create and patch request bodies strictly and rejects missing/cross-user notes', async () => {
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
    assert.deepEqual(parseCreateVersionBody({ reason: 'auto', label: 'Spoofed pin' }), {
      reason: 'auto',
    });
    assert.deepEqual(parseCreateVersionBody({ reason: 'manual', label: '  Checkpoint 1  ' }), {
      reason: 'manual',
      label: 'Checkpoint 1',
    });

    assert.deepEqual(parseUpdateVersionBody({ pinned: true }), { pinned: true });
    assert.deepEqual(parseUpdateVersionBody({ pinned: false }), { pinned: false });
    assert.throws(() => parseUpdateVersionBody({ pinned: 'true' }), VersionValidationError);
    assert.throws(
      () => parseUpdateVersionBody({ pinned: true, label: 'hack' }),
      VersionValidationError
    );
    assert.throws(() => parseUpdateVersionBody({}), VersionValidationError);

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
    await createNoteVersion(store, {
      uid: 'userA',
      docId: 'doc1',
      reason: 'manual',
      label: 'v1',
      nowMs: 100,
    });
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
