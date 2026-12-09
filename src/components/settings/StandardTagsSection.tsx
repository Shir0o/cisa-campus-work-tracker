// Standard tags (#2055, ADR 0039) — the Full-timer editor for the team-wide
// `settings/standard_tags` list. The Combine tags page carried the only
// editor, and cutting it left the list read-only even though the rules and
// ADR 0039 still call it editable data. One ordered list drives the
// suggestion chips on the new-contact, contact-edit and contact-overview
// screens; removing a tag here only edits this list, never a contact.
//
// The live subscription is the source of truth while the editor is clean, so
// a change made on another device still lands. The first local edit takes
// over (`draft`), and only Save writes it back — the whole list, in the
// displayed order, through the existing writer.
import React, { useState } from 'react';
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { useStandardTags, saveStandardTags } from '../../lib/standardTags';
import { normalizeTag } from '../../lib/tags';
import { useLanguage } from '../LanguageProvider';

/** The rules refuse a longer list, so the editor stops here rather than
 *  letting a save fail at the last step. */
const MAX_STANDARD_TAGS = 200;

export default function StandardTagsSection() {
  const stored = useStandardTags();
  const { t } = useLanguage();
  const [draft, setDraft] = useState<string[] | null>(null);
  const [input, setInput] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const tags = draft ?? stored;
  const dirty = draft !== null;

  const edit = (next: string[]) => {
    setDraft(next);
    setProblem(null);
    setNotice(null);
  };

  const add = () => {
    const tag = normalizeTag(input);
    if (!tag) {
      setProblem(t('settings.standard_tags.need_tag', 'Enter a tag.'));
      return;
    }
    if (tags.some((existing) => existing.toLowerCase() === tag.toLowerCase())) {
      setProblem(t('settings.standard_tags.duplicate', 'That tag is already standard.'));
      return;
    }
    if (tags.length >= MAX_STANDARD_TAGS) {
      setProblem(
        t('settings.standard_tags.full', 'You can keep at most {max} standard tags.').replace(
          '{max}',
          String(MAX_STANDARD_TAGS),
        ),
      );
      return;
    }
    edit([...tags, tag]);
    setInput('');
  };

  const remove = (index: number) => edit(tags.filter((_, i) => i !== index));

  const move = (index: number, delta: -1 | 1) => {
    const next = [...tags];
    const target = index + delta;
    [next[index], next[target]] = [next[target], next[index]];
    edit(next);
  };

  const save = async () => {
    setSaving(true);
    setProblem(null);
    setNotice(null);
    try {
      await saveStandardTags(tags);
      // Clears back to the subscription: Firestore's local cache has already
      // delivered this write, so the mirror is the list just saved.
      setDraft(null);
      setNotice(t('settings.standard_tags.saved', 'Standard tags saved'));
    } catch {
      setProblem(
        t('settings.standard_tags.save_failed', 'Your standard tags could not save. Try again.'),
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="mt-10">
      <div className="mb-4">
        <h2 className="font-serif text-2xl text-on-surface">
          {t('settings.standard_tags.title', 'Standard tags')}
        </h2>
        <p className="text-sm text-on-surface-variant mt-1 max-w-2xl leading-relaxed">
          {t(
            'settings.standard_tags.sub',
            'The tags offered as suggestions when tagging someone. Removing one here only edits this list — it never changes a tag on a contact.',
          )}
        </p>
      </div>

      <div className="max-w-2xl rounded-xl border border-outline-variant/40 bg-surface-container p-6 space-y-4">
        {tags.length === 0 ? (
          <p className="text-sm text-on-surface-variant">
            {t(
              'settings.standard_tags.empty',
              'No standard tags yet. Anyone tagging a contact starts from a blank list.',
            )}
          </p>
        ) : (
          <ul className="space-y-2">
            {tags.map((tag, index) => (
              <li
                key={tag}
                className="flex items-center gap-2 rounded-lg border border-outline-variant/40 bg-surface px-4 py-2.5"
              >
                <span className="flex-1 min-w-0 truncate text-sm text-on-surface">{tag}</span>
                <button
                  type="button"
                  onClick={() => move(index, -1)}
                  disabled={index === 0}
                  aria-label={t('settings.standard_tags.move_up', 'Move {tag} up').replace('{tag}', tag)}
                  className="inline-flex items-center justify-center w-9 h-9 rounded-full text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface transition-colors disabled:opacity-30 disabled:hover:bg-transparent"
                >
                  <ArrowUp className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => move(index, 1)}
                  disabled={index === tags.length - 1}
                  aria-label={t('settings.standard_tags.move_down', 'Move {tag} down').replace('{tag}', tag)}
                  className="inline-flex items-center justify-center w-9 h-9 rounded-full text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface transition-colors disabled:opacity-30 disabled:hover:bg-transparent"
                >
                  <ArrowDown className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => remove(index)}
                  aria-label={t('settings.standard_tags.remove', 'Remove {tag}').replace('{tag}', tag)}
                  className="inline-flex items-center justify-center w-9 h-9 rounded-full text-on-surface-variant hover:bg-error/10 hover:text-error transition-colors"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </li>
            ))}
          </ul>
        )}

        <div className="flex flex-col gap-2 sm:flex-row">
          <input
            type="text"
            value={input}
            onChange={(e) => {
              setInput(e.target.value);
              setProblem(null);
              setNotice(null);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                add();
              }
            }}
            aria-label={t('settings.standard_tags.new_tag', 'New standard tag')}
            placeholder={t('settings.standard_tags.new_tag_placeholder', 'e.g. BFA table')}
            className="min-w-0 flex-1 px-4 py-2.5 rounded-sm pointer-coarse:min-h-11 bg-surface border border-outline-variant focus:border-primary outline-none text-on-surface placeholder:text-on-surface-variant/60"
          />
          <button
            type="button"
            onClick={add}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-[14px] bg-surface-container-high border border-outline-variant/50 text-on-surface font-medium text-sm hover:bg-surface-variant transition-colors min-h-11"
          >
            <Plus className="w-4 h-4" />
            {t('settings.standard_tags.add', 'Add tag')}
          </button>
        </div>

        {problem && (
          <p role="alert" className="text-sm text-error">
            {problem}
          </p>
        )}
        {notice && (
          <p role="status" className="text-sm text-success">
            {notice}
          </p>
        )}

        <div className="flex justify-end border-t border-outline-variant/40 pt-4">
          <button
            type="button"
            onClick={save}
            disabled={!dirty || saving}
            aria-label={t('settings.standard_tags.save', 'Save standard tags')}
            className="inline-flex items-center justify-center px-5 py-2.5 rounded-[14px] bg-primary text-on-primary font-medium text-sm hover:opacity-90 transition-opacity disabled:opacity-50 min-h-[44px]"
          >
            {saving
              ? t('settings.standard_tags.saving', 'Saving…')
              : t('actions.save', 'Save')}
          </button>
        </div>
      </div>
    </section>
  );
}
