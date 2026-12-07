import React, { useState } from "react";
import { doc, updateDoc, arrayUnion, deleteField } from "firebase/firestore";
import { db, handleFirestoreError, OperationType } from "../../lib/firebase";
import { useLanguage } from "../LanguageProvider";
import type { Contact, Stage } from "../../types";

/**
 * Stage auto-move (Dec 2026): a Group or Church meeting step the person's
 * notes point to. The Cloud Function writes the suggestion; a teammate who may
 * move the person accepts it (an ordinary move, with its undo) or dismisses
 * it, and a dismissed step is never suggested again for this person.
 * Shown only while the suggested step is still ahead of where they are.
 */
type SuggestionContact = Pick<Contact, "stage" | "stageSuggestion">;
type StageRow = Pick<Stage, "label" | "order">;

export function isSuggestionAhead(contact: SuggestionContact, stages: StageRow[]): boolean {
  const s = contact.stageSuggestion;
  if (!s) return false;
  const sorted = [...stages].sort((a, b) => a.order - b.order);
  const want = sorted.findIndex((x) => x.label === s.stage);
  const now = sorted.findIndex((x) => x.label === (contact.stage || ""));
  return want !== -1 && want > now;
}

export default function StageSuggestionBanner({
  contact,
  stages,
  onAccept,
}: {
  contact: Pick<Contact, "id" | "stage" | "stageSuggestion">;
  stages: StageRow[];
  onAccept(stage: string): void | Promise<void>;
}) {
  const { t } = useLanguage();
  const [busy, setBusy] = useState(false);
  const [hidden, setHidden] = useState(false);
  const suggestion = contact.stageSuggestion;

  if (hidden || !suggestion || !isSuggestionAhead(contact, stages)) return null;

  const accept = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await onAccept(suggestion.stage);
      setHidden(true);
    } finally {
      setBusy(false);
    }
  };

  const dismiss = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await updateDoc(doc(db, "contacts", contact.id), {
        stageSuggestion: deleteField(),
        stageSuggestionDismissed: arrayUnion(suggestion.stage),
      });
      setHidden(true);
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `contacts/${contact.id}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      data-testid="stage-suggestion-banner"
      className="px-5 py-3 bg-surface-variant/40 border-b border-outline-variant/40"
    >
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <p className="text-sm text-on-surface-variant">
          {t('modals.contactDetails.stage_suggestion', 'Move to {stage}? {reason}.')
            .replace('{stage}', suggestion.stage)
            .replace('{reason}', suggestion.reason)}
        </p>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={accept}
            className="px-3 py-1.5 rounded-full border border-outline-variant text-on-surface font-medium text-sm hover:bg-surface-variant/60 transition-colors disabled:opacity-40"
          >
            {t('modals.contactDetails.stage_suggestion_move', 'Move')}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={dismiss}
            className="px-3 py-1.5 rounded-full border border-outline-variant text-on-surface font-medium text-sm hover:bg-surface-variant/60 transition-colors disabled:opacity-40"
          >
            {t('modals.contactDetails.stage_suggestion_dismiss', 'Dismiss')}
          </button>
        </div>
      </div>
    </div>
  );
}
