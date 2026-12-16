// Live co-editing for the Semester Review's text boxes: each box (a section's
// notes, a student's notes, a meeting's notes) is a Yjs doc replicated over
// `semester_review_rtdb/{docId}`, the same way The Board's pages replicate over
// `board_docs_rtdb` (see CoordinationNotes' DocEditor and lib/yjsRtdbProvider).
//
// The Firestore copy stays the record: the page saves the live text back to it
// a moment after each change, and everything that reads the review (the
// figures, last term's notes, the connector, the frozen Board page) reads it
// there. The first live open of a box seeds the live doc from that copy once,
// behind the provider's claimSeed guard, and a connector edit (stamped with an
// `externalEditAt` token) is applied to the live doc by exactly one editor
// through claimExternalEdit, so the next save can't put the old text back.
//
// With no realtime backend, or when it can't be reached in time, the hook hands
// back no doc and the page keeps its single-user boxes, which save the same way.
// That is decided once per open, so a box never switches under someone typing.

import { useEffect, useRef, useState } from 'react';
import * as Y from 'yjs';
import { Awareness } from 'y-protocols/awareness';
import type { Database } from 'firebase/database';
import { RtdbYjsProvider } from './yjsRtdbProvider';
import { colorFor, peersFromAwareness, type Peer } from './presence';

export const REVIEW_RTDB_BASE = 'semester_review_rtdb';

export type LiveReviewKind = 'section' | 'note' | 'meeting';

/** The live doc's key under REVIEW_RTDB_BASE. RTDB keys can't hold `. # $ [ ] /`. */
export function reviewLiveDocId(termId: string, kind: LiveReviewKind, id: string): string {
  return [termId, kind, id].map((part) => part.replace(/[.#$[\]/]/g, '_')).join('~');
}

export interface LiveReviewDocOptions {
  rtdb: Database | null | undefined;
  /** Null leaves the box single-user (e.g. no one signed in, or meeting mode). */
  docId: string | null;
  /** Fills a brand-new live doc from the stored copy. */
  seed: (doc: Y.Doc) => void;
  /** Replaces the live doc's text with the stored copy, after a connector edit. */
  reseed: (doc: Y.Doc) => void;
  /** The stored copy's token of its last connector edit, if any. */
  externalEditAt?: string;
  /** Whether the stored copy holds no text, so there is nothing to seed. */
  storedEmpty: boolean;
  /** Who is writing, so teammates see their face and caret in the box. */
  me?: { uid: string; name: string | null } | null;
  /** Whether the box is the one on screen. An off-screen box still joins its
   *  live doc, but publishes no presence, so a teammate shows on the section
   *  they are viewing rather than every section on the page (#2278). */
  active?: boolean;
}

// Publish (or clear) the local awareness state the box's faces read. Off-screen
// and signed-out boxes keep no state, so no ghost face is published either.
function publishPresence(
  awareness: Awareness,
  active: boolean,
  who: { uid: string; name: string | null } | null | undefined,
): void {
  const current = awareness.getLocalState() as { user?: LiveUser } | null;
  if (!active || !who) {
    if (current !== null) awareness.setLocalState(null);
    return;
  }
  const user = liveUserFor(who);
  if (current?.user?.uid === user.uid && current.user.name === user.name && current.user.color === user.color) return;
  awareness.setLocalState({ ...(current ?? {}), user });
}

/** What a live box tells teammates about who is in it (Yjs awareness `user`). */
export interface LiveUser {
  uid: string;
  name: string;
  color: string;
}

export function liveUserFor(me: { uid: string; name: string | null }): LiveUser {
  return { uid: me.uid, name: me.name || 'Someone', color: colorFor(me.uid) };
}

/** How long a box waits for the live doc before it stays single-user. */
export const LIVE_CONNECT_TIMEOUT = 5000;
/** How long a box gives a teammate who claimed the seed to write it. */
export const SEED_GRACE = 1500;

export type LiveReviewState =
  /** Live and seeded: `doc` is the box's text, `awareness` who else is in it. */
  | { state: 'live'; doc: Y.Doc; awareness: Awareness }
  /** Waiting for the live doc; the box shows the stored copy. */
  | { state: 'connecting'; doc: null; awareness: null }
  /** No live editing for this open: the box saves on its own. */
  | { state: 'single'; doc: null; awareness: null };

/** The box's live doc once it is synced and seeded. */
export function useLiveReviewDoc({
  rtdb,
  docId,
  seed,
  reseed,
  externalEditAt,
  storedEmpty,
  me,
  active = true,
}: LiveReviewDocOptions): LiveReviewState {
  const [live, setLive] = useState<{ doc: Y.Doc; awareness: Awareness } | null>(null);
  const [gaveUp, setGaveUp] = useState<string | null>(null);
  const providerRef = useRef<RtdbYjsProvider | null>(null);
  const seedRef = useRef(seed);
  const reseedRef = useRef(reseed);
  const tokenRef = useRef(externalEditAt);
  const storedEmptyRef = useRef(storedEmpty);
  const meRef = useRef(me);
  const activeRef = useRef(active);
  useEffect(() => {
    seedRef.current = seed;
    reseedRef.current = reseed;
    tokenRef.current = externalEditAt;
    storedEmptyRef.current = storedEmpty;
    meRef.current = me;
    activeRef.current = active;
  });

  useEffect(() => {
    if (!rtdb || !docId) return;
    const doc = new Y.Doc();
    // Who is in the box: the provider publishes this over the doc's ephemeral
    // awareness node, and the box's caret moves ride on it too.
    const awareness = new Awareness(doc);
    publishPresence(awareness, activeRef.current, meRef.current);
    let closed = false;
    const close = () => {
      providerRef.current = null;
      provider.destroy();
      awareness.destroy();
      doc.destroy();
    };
    const giveUp = () => {
      if (closed) return;
      closed = true;
      close();
      setGaveUp(docId);
    };
    const timeout = setTimeout(giveUp, LIVE_CONNECT_TIMEOUT);
    const provider = new RtdbYjsProvider(rtdb, docId, doc, {
      basePath: REVIEW_RTDB_BASE,
      awareness,
      onSynced: async (degraded) => {
        if (closed) return;
        clearTimeout(timeout);
        if (degraded) {
          giveUp();
          return;
        }
        const mine = await provider.claimSeed();
        if (closed) return;
        // A pending connector edit already sits in the stored copy. Seed only if
        // no one else is applying it, or two whole-box inserts would double it.
        const claimEdit = async () => {
          const token = tokenRef.current;
          return !token || (await provider.claimExternalEdit(token));
        };
        let seedIt = mine && (await claimEdit());
        // Claimed, yet nothing was ever written: whoever claimed it left before
        // seeding, or the box was empty then and the stored copy has text now
        // (an older copy of the app). Give a teammate seeding this very moment
        // time to land, then seed, so the stored text is never saved over.
        if (!mine && !storedEmptyRef.current && doc.store.clients.size === 0) {
          await new Promise((resolve) => setTimeout(resolve, SEED_GRACE));
          if (closed) return;
          seedIt = doc.store.clients.size === 0 && (await claimEdit());
        }
        if (closed) return;
        if (seedIt) seedRef.current(doc);
        setLive({ doc, awareness });
      },
    });
    providerRef.current = provider;
    return () => {
      clearTimeout(timeout);
      setLive(null);
      if (closed) return;
      closed = true;
      close();
    };
  }, [rtdb, docId]);

  // The box came on screen or went off it: publish or drop our presence.
  const meUid = me?.uid;
  const meName = me?.name ?? null;
  useEffect(() => {
    const awareness = providerRef.current?.awareness;
    if (awareness) publishPresence(awareness, active, meRef.current);
  }, [active, meUid, meName]);

  // A connector edit landed in the stored copy: apply it to the live doc once,
  // on open or as it arrives, so the next save can't write the old text back.
  useEffect(() => {
    const provider = providerRef.current;
    if (!live || !externalEditAt || !provider) return;
    let stale = false;
    void provider.claimExternalEdit(externalEditAt).then((mine) => {
      if (mine && !stale) reseedRef.current(live.doc);
    });
    return () => {
      stale = true;
    };
  }, [live, externalEditAt]);

  if (live) return { state: 'live', doc: live.doc, awareness: live.awareness };
  if (!rtdb || !docId || gaveUp === docId) return { state: 'single', doc: null, awareness: null };
  return { state: 'connecting', doc: null, awareness: null };
}

/** The teammates in a live box, one face per person, yourself left out. */
export function useLivePeers(awareness: Awareness | null, meUid: string | null | undefined): Peer[] {
  const [peers, setPeers] = useState<Peer[]>([]);
  useEffect(() => {
    if (!awareness) return;
    const update = () => setPeers(peersFromAwareness(awareness.getStates(), awareness.clientID, meUid ?? ''));
    awareness.on('change', update);
    update();
    return () => awareness.off('change', update);
  }, [awareness, meUid]);
  return awareness ? peers : [];
}
