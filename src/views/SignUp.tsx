import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Users,
  HeartHandshake,
  Zap,
  ArrowRight,
  Check,
  CheckCircle2,
  X,
  Loader2,
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { cn, getUserInitials } from '../lib/utils';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { collection, addDoc, serverTimestamp } from 'firebase/firestore';
import { useSeason, getAutoSemesterAndSchoolYearTags, SEASON_ORDER, SEASONS, seasonYear, SeasonId } from '../lib/seasons';
import { normalizeTagList } from '../lib/tags';
import { YEARS } from '../lib/contactYear';
import { useAuth } from '../components/AuthProvider';
import { useLanguage } from '../components/LanguageProvider';
import { visibleToOf } from '../lib/permissions';
import { signUpAgeDecision } from '../../packages/core/src/signup';

export { YEARS };

export const GENDERS = ['Male', 'Female', 'Other'];

export const SPIRITUAL_BACKGROUNDS: { value: string; label: string }[] = [
  { value: 'Exploring', label: 'Exploring faith' },
  { value: 'Christian', label: 'Christian' },
  { value: 'Catholic', label: 'Catholic' },
  { value: 'Other', label: 'Other religion / background' },
  { value: 'None', label: 'Prefer not to say' },
];

export const INTERESTS = [
  'Home fellowship',
  'Bible study',
  'Outreach/Gospel',
  'Prayer group',
  '1:1 mentorship',
  'Group activities/outings',
];

const emptyForm = {
  name: '',
  gender: '',
  year: '',
  yearOther: '',
  major: '',
  phone: '',
  email: '',
  spiritualBackground: '',
  interests: [] as string[],
  prayerRequest: '',
  notes: '',
  botField: '',
};

export type SignUpFormState = typeof emptyForm;

const inputCls =
  'w-full h-11 px-3.5 bg-surface-container rounded-xl border border-outline-variant focus:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary transition-colors text-base md:text-sm text-on-surface placeholder:text-on-surface-variant/75';
const textareaCls =
  'w-full px-3.5 py-3 bg-surface-container rounded-xl border border-outline-variant focus:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary transition-colors text-base md:text-sm text-on-surface placeholder:text-on-surface-variant/75 resize-none';
// Option pills: 44px on the phone branch (the form's own breakpoint is 720px),
// the quieter 36px pill once the two-panel desktop layout takes over.
const chipCls =
  'inline-flex items-center gap-1.5 min-h-11 md:min-h-9 px-3 py-1.5 rounded-full border text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary transition-colors cursor-pointer';

const EMAIL_PATTERN = /^\S+@\S+\.\S+$/;
const INVALID_EMAIL_MESSAGE = 'Enter a valid email address.';

interface SignUpProps {
  onBack?: () => void;
  onSubmitted?: (name: string) => void;
  isMobile?: boolean;
}

export default function SignUp({ onBack: onBackProp, onSubmitted, isMobile: isMobileProp }: SignUpProps) {
  const navigate = useNavigate();
  const auth = useAuth();
  const { t } = useLanguage();
  const season = useSeason();
  // The season strip writes settings/season, which the rules allow only for
  // approved managers and admins. The public sign-up page is open to anyone,
  // so a signed-out visitor saw the controls and a click failed with
  // "Missing or insufficient permissions" (Sentry CAMPUS-TRACKER-WEB-4).
  const canSetSeason = auth.isManager && auth.isApproved;

  const [isSubmitted, setIsSubmitted] = useState(false);
  const [form, setForm] = useState<SignUpFormState>(emptyForm);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [emailTouched, setEmailTouched] = useState(false);
  const [ageInput, setAgeInput] = useState('');
  const [ageStatus, setAgeStatus] = useState<'unconfirmed' | 'ok' | 'underage'>('unconfirmed');
  const [ageError, setAgeError] = useState<string | null>(null);

  const [isMobileViewport, setIsMobileViewport] = useState(
    typeof window !== 'undefined' ? window.innerWidth <= 720 : false,
  );

  useEffect(() => {
    const checkViewport = () => setIsMobileViewport(window.innerWidth <= 720);
    window.addEventListener('resize', checkViewport);
    return () => window.removeEventListener('resize', checkViewport);
  }, []);

  const isMobile = isMobileProp !== undefined ? isMobileProp : isMobileViewport;

  const handleBack = () => {
    if (onBackProp) {
      onBackProp();
    } else {
      navigate('/');
    }
  };

  const set = <K extends keyof SignUpFormState>(k: K, v: SignUpFormState[K]) =>
    setForm((prev) => ({ ...prev, [k]: v }));

  const toggleInterest = (i: string) =>
    setForm((prev) => ({
      ...prev,
      interests: prev.interests.includes(i) ? prev.interests.filter((x) => x !== i) : [...prev.interests, i],
    }));

  const yearValue = form.year === 'Other' ? form.yearOther.trim() : form.year;

  const resetForm = () => {
    setForm(emptyForm);
    setError(null);
    setEmailTouched(false);
    setIsSubmitted(false);
    setAgeInput('');
    setAgeStatus('unconfirmed');
    setAgeError(null);
  };

  const confirmAge = () => {
    const decision = signUpAgeDecision(ageInput);
    if (decision === 'invalid') {
      setAgeError(t('signup.age_gate_invalid'));
      return;
    }
    setAgeError(null);
    setAgeStatus(decision);
  };

  const validate = () => {
    if (!form.name.trim()) return 'Please enter your full name.';
    if (!form.gender) return 'Please select your gender.';
    if (!form.year) return 'Please select your year.';
    if (form.year === 'Other' && !yearValue) return 'Please tell us your year.';
    if (!form.major.trim()) return 'Please enter your major.';
    if (!EMAIL_PATTERN.test(form.email.trim())) return 'Please enter a valid email address.';
    if (!form.phone.trim()) return 'Please enter your phone number.';
    if (!form.interests || form.interests.length === 0) return 'Please select at least one area you are interested in.';
    return null;
  };

  const submit = async () => {
    setError(null);
    setEmailTouched(true);

    // Anti-abuse honeypot check
    if (form.botField) {
      setIsSubmitted(true);
      if (onSubmitted) onSubmitted(form.name);
      return;
    }

    const err = validate();
    if (err) {
      setError(err);
      return;
    }

    setLoading(true);
    try {
      const autoTags = getAutoSemesterAndSchoolYearTags();
      const allTags = normalizeTagList([
        'New Sign Up',
        ...autoTags,
        ...season.tags,
        ...(season.clubRush ? ['club-rush'] : []),
      ]);

      const now = new Date();
      const contactData: Record<string, any> = {
        name: form.name.trim(),
        gender: form.gender || null,
        year: yearValue || null,
        major: form.major || null,
        phone: form.phone.trim() || null,
        email: form.email.trim() || null,
        spiritualBackground: form.spiritualBackground || null,
        interests: form.interests,
        prayerRequest: form.prayerRequest.trim() || null,
        notes: form.notes.trim() || null,
        // The public form is filled in by a stranger, so nothing it submits
        // may assert membership (#1152): they are a student, and never in the
        // church life. No stamp — nobody has decided about them yet, so they
        // land in Not sorted yet for a Full-timer to confirm.
        isStudent: true,
        inChurchLife: false,
        stage: '',
        initials: getUserInitials(form.name),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
        createdTime: now.toISOString(),
        lastSeen: now.toLocaleDateString(),
        tags: allTags,
      };
      if (auth?.user?.uid) {
        contactData.createdBy = auth.user.uid;
        contactData.createdByName = auth.user.displayName || auth.user.email || null;
        contactData.lastContactedById = auth.user.uid;
        contactData.lastContactedBy = auth.user.displayName || auth.user.email || null;
        contactData.lastContactedDate = now.toISOString();
      }
      // Unauthenticated sign-ups have no ties: an empty list keeps them
      // readable by Full-timers (who read the whole roster) and hides them
      // from Trainees until someone is put on them (#1024 phase 4).
      contactData.visibleTo = visibleToOf({
        createdBy: contactData.createdBy as string | undefined,
      });

      const contactRef = await addDoc(collection(db, 'contacts'), contactData);

      // The server writes the Full-timers' broadcast for this sign-up: the
      // rules no longer let a signed-out visitor write notifications, so a
      // stranger cannot push arbitrary alerts to the team.
      try {
        const res = await fetch('/api/signup-notify', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ contactId: contactRef.id }),
        });
        if (!res.ok) throw new Error(`signup-notify returned ${res.status}`);
      } catch (notifyError) {
        console.error('Failed to broadcast admin notification:', notifyError);
      }

      setIsSubmitted(true);
      if (onSubmitted) {
        setTimeout(() => onSubmitted(form.name), 1800);
      }
    } catch (submitError) {
      handleFirestoreError(submitError, OperationType.CREATE, 'contacts');
    } finally {
      setLoading(false);
    }
  };

  const firstName = form.name.trim().split(' ')[0] || 'friend';

  const emailLooksValid = EMAIL_PATTERN.test(form.email.trim());
  const emailError = emailTouched && form.email.trim() !== '' && !emailLooksValid ? INVALID_EMAIL_MESSAGE : null;

  // Required fields in the order they appear on the form, so "next" always
  // points at the field the visitor would reach by scrolling down.
  const requiredFields = [
    { label: 'your full name', complete: form.name.trim() !== '' },
    { label: 'your gender', complete: form.gender !== '' },
    { label: 'your year', complete: yearValue !== '' },
    { label: 'your major', complete: form.major.trim() !== '' },
    { label: 'your cell number', complete: form.phone.trim() !== '' },
    {
      label: form.email.trim() !== '' ? 'a valid email address' : 'your email',
      complete: emailLooksValid,
    },
    { label: 'at least one interest', complete: form.interests.length > 0 },
  ];
  const requiredLeft = requiredFields.filter((field) => !field.complete);
  const isFormValid = requiredLeft.length === 0;
  const requiredGuidance = isFormValid
    ? 'Ready to send.'
    : `${requiredLeft.length} required field${requiredLeft.length === 1 ? '' : 's'} left — next: ${requiredLeft[0].label}.`;

  // ── Form Body (Shared between Desktop & Mobile) ──────────
  const formBody = (
    <div>
      <div className="flex flex-col gap-1.5 mb-3.5">
        <label htmlFor="signup-name" className="text-[13px] font-medium text-on-surface-variant">
          Full name <span className="text-error">*</span>
        </label>
        <input
          id="signup-name"
          className={inputCls}
          value={form.name}
          onChange={(e) => set('name', e.target.value)}
          placeholder="e.g. Naomi Park"
          autoComplete="name"
        />
      </div>

      <div className="flex flex-col gap-1.5 mb-3.5">
        <span id="signup-gender-label" className="text-[13px] font-medium text-on-surface-variant">
          Gender <span className="text-error">*</span>
        </span>
        <div className="su-chips" role="group" aria-labelledby="signup-gender-label">
          {GENDERS.map((g) => (
            <button
              type="button"
              key={g}
              onClick={() => set('gender', form.gender === g ? '' : g)}
              aria-pressed={form.gender === g}
              className={cn(
                chipCls,
                form.gender === g
                  ? 'bg-stage-accent-soft text-stage-accent border-stage-accent/40 font-medium'
                  : 'border-outline-variant text-on-surface-variant hover:border-outline hover:text-on-surface',
              )}
            >
              {g}
            </button>
          ))}
        </div>
      </div>

      <div className="flex flex-col gap-1.5 mb-3.5">
        <span id="signup-year-label" className="text-[13px] font-medium text-on-surface-variant">
          Year <span className="text-error">*</span>
        </span>
        <div className="su-chips" role="group" aria-labelledby="signup-year-label">
          {YEARS.map((y) => (
            <button
              type="button"
              key={y}
              onClick={() => set('year', form.year === y ? '' : y)}
              aria-pressed={form.year === y}
              className={cn(
                chipCls,
                form.year === y
                  ? 'bg-stage-accent-soft text-stage-accent border-stage-accent/40 font-medium'
                  : 'border-outline-variant text-on-surface-variant hover:border-outline hover:text-on-surface',
              )}
            >
              {y}
            </button>
          ))}
        </div>
        {form.year === 'Other' && (
          <label htmlFor="signup-year-other" className="sr-only">{t("signup.other_year_label")}</label>
        )}
        {form.year === 'Other' && (
          <input
            id="signup-year-other"
            className={cn(inputCls, 'mt-2')}
            value={form.yearOther}
            onChange={(e) => set('yearOther', e.target.value)}
            placeholder="Tell us where you're at — gap year, post-grad…"
            autoFocus
          />
        )}
      </div>

      <div className="flex flex-col gap-1.5 mb-3.5">
        <label htmlFor="signup-major" className="text-[13px] font-medium text-on-surface-variant">
          Major <span className="text-error">*</span>
        </label>
        <input
          id="signup-major"
          className={inputCls}
          value={form.major}
          onChange={(e) => set('major', e.target.value)}
          placeholder="Computer Science"
        />
      </div>

      <div className="flex flex-col gap-1.5 mb-3.5">
        <label htmlFor="signup-phone" className="text-[13px] font-medium text-on-surface-variant">
          Cell number <span className="text-error">*</span>
        </label>
        <input
          id="signup-phone"
          className={inputCls}
          type="tel"
          inputMode="tel"
          autoComplete="tel"
          value={form.phone}
          onChange={(e) => set('phone', e.target.value)}
          placeholder="(___) ___-____"
        />
      </div>

      <div className="flex flex-col gap-1.5 mb-3.5">
        <label htmlFor="signup-email" className="text-[13px] font-medium text-on-surface-variant">
          Email <span className="text-error">*</span>
        </label>
        <input
          id="signup-email"
          className={cn(inputCls, emailError && 'border-error')}
          type="email"
          inputMode="email"
          autoComplete="email"
          value={form.email}
          onChange={(e) => set('email', e.target.value)}
          onBlur={() => setEmailTouched(true)}
          aria-invalid={emailError ? true : undefined}
          aria-describedby={emailError ? 'signup-email-error' : undefined}
          placeholder="you@umail.edu"
        />
        {emailError && (
          <p id="signup-email-error" className="text-xs text-error">
            {emailError}
          </p>
        )}
      </div>

      <div className="flex flex-col gap-1.5 mb-3.5">
        <span id="signup-faith-label" className="text-[13px] font-medium text-on-surface-variant">
          Where are you with faith right now? (optional)
        </span>
        <div className="su-chips" role="group" aria-labelledby="signup-faith-label">
          {SPIRITUAL_BACKGROUNDS.map((s) => {
            const active = form.spiritualBackground === s.value;
            return (
              <button
                type="button"
                key={s.value}
                onClick={() => set('spiritualBackground', active ? '' : s.value)}
                aria-pressed={active}
                className={cn(
                  chipCls,
                  active
                    ? 'bg-stage-accent-soft text-stage-accent border-stage-accent/40 font-medium'
                    : 'border-outline-variant text-on-surface-variant hover:border-outline hover:text-on-surface',
                )}
              >
                {s.label}
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex flex-col gap-2 mb-4">
        <span id="signup-interests-label" className="text-[13px] font-medium text-on-surface-variant">
          What are you drawn to? <span className="text-error">*</span>
        </span>
        <div className="su-chips" role="group" aria-labelledby="signup-interests-label">
          {INTERESTS.map((i) => {
            const active = form.interests.includes(i);
            return (
              <button
                type="button"
                key={i}
                onClick={() => toggleInterest(i)}
                aria-pressed={active}
                className={cn(
                  chipCls,
                  active
                    ? 'bg-stage-accent-soft text-stage-accent border-stage-accent/40 font-medium'
                    : 'border-outline-variant text-on-surface-variant hover:border-outline hover:text-on-surface',
                )}
              >
                {active && <Check className="w-3.5 h-3.5" aria-hidden="true" />}
                {i}
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex flex-col gap-1.5 mb-3.5">
        <label htmlFor="signup-prayer" className="text-[13px] font-medium text-on-surface-variant">
          Anything we can pray for? (optional)
        </label>
        <textarea
          id="signup-prayer"
          rows={3}
          className={textareaCls}
          value={form.prayerRequest}
          onChange={(e) => set('prayerRequest', e.target.value)}
          placeholder={t('signup.prayer_placeholder')}
        />
      </div>

      <div className="flex flex-col gap-1.5 mb-3.5">
        <label htmlFor="signup-notes" className="text-[13px] font-medium text-on-surface-variant">
          Anything else? (optional)
        </label>
        <textarea
          id="signup-notes"
          rows={2}
          className={textareaCls}
          value={form.notes}
          onChange={(e) => set('notes', e.target.value)}
          placeholder="Allergies, schedule conflicts, questions…"
        />
      </div>

      {/* Anti-abuse: honeypot field (hidden from screen readers & users) */}
      <div className="absolute left-[-9999px] top-auto w-1 h-1 overflow-hidden" aria-hidden="true">
        <label htmlFor="botField">Leave this field blank</label>
        <input
          id="botField"
          name="botField"
          type="text"
          tabIndex={-1}
          autoComplete="off"
          value={form.botField}
          onChange={(e) => set('botField', e.target.value)}
        />
      </div>
    </div>
  );

  const formHead = (
    <div>
      <h1 className="font-serif text-2xl lg:text-3xl font-medium tracking-tight text-on-surface mt-1 mb-1">
        Tell us about you.
      </h1>
      <p className="text-sm text-on-surface-variant leading-relaxed mb-4">
        Just the basics. Fields marked with * are required.
      </p>
    </div>
  );

  const successBody = (
    <div className="su-done">
      <div className="su-done-ic">
        <CheckCircle2 className="w-8 h-8" aria-hidden="true" />
      </div>
      <h1 className="font-serif text-2xl lg:text-3xl font-medium tracking-tight text-on-surface">
        {`Thank you for signing up, ${firstName}.`}
      </h1>
      <p className="text-[15px] leading-relaxed text-on-surface-variant max-w-[46ch]">
        We will be in contact!
      </p>
      <div className="flex items-center gap-3 mt-2">
        <button
          type="button"
          onClick={handleBack}
          className="inline-flex items-center gap-1.5 px-4 h-11 rounded-full border border-outline-variant text-sm text-on-surface hover:bg-surface-container-high focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary transition-colors cursor-pointer"
        >
          &larr; Back to app
        </button>
        <button
          type="button"
          onClick={resetForm}
          className="px-5 h-11 rounded-full bg-primary text-on-primary text-sm font-medium hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary transition-colors cursor-pointer"
        >
          Add another
        </button>
      </div>
      <div className="su-note mt-4 text-[13px] text-on-surface-variant/80">
        {t('signup.contact_note')}
      </div>
    </div>
  );

  // ── Staff Preview Strip (Season Override + Club Rush Toggle) ────
  const adminStrip = (
    <div className="su-admin">
      <div className="su-admin-r ml-auto">
        <span className="su-admin-lbl">Tagging sign-ups for</span>
        <select
          className="su-admin-sel"
          value={season.activeId}
          onChange={(e) => season.setSeason(e.target.value as SeasonId)}
        >
          {SEASON_ORDER.map((id) => (
            <option key={id} value={id}>
              {SEASONS[id].label} '{seasonYear()}{id === season.autoId ? ' (now)' : ''}
            </option>
          ))}
        </select>
        {!season.isAuto && (
          <button
            type="button"
            className="su-admin-reset"
            onClick={() => season.resetSeason()}
            title="Back to the current term"
          >
            reset
          </button>
        )}
        <button
          type="button"
          className={cn('su-admin-toggle', season.clubRush && 'on')}
          onClick={() => season.toggleClubRush()}
          title="Turn on during the busy intake weeks"
        >
          <span className="su-admin-knob" />
          Club rush
        </button>
        <button
          type="button"
          className={cn('su-admin-toggle', season.bfa && 'on')}
          onClick={() => season.toggleBfa?.()}
          title="Tag these sign-ups for BFA"
        >
          <span className="su-admin-knob" />
          BFA
        </button>
      </div>
    </div>
  );

  // ── COPPA neutral age gate (shown before any personal-information fields) ──
  const ageGate = (
    <div className="signup-wrap min-h-screen bg-surface flex items-center justify-center px-4 py-10">
      <div className="w-full max-w-md">
        <div className="su-brand mb-6">
          <div className="w-10 h-10 rounded-xl bg-primary flex items-center justify-center font-serif text-lg font-semibold text-on-primary shrink-0">
            C
          </div>
          <div>
            <div className="su-brand-name">{'CISA Campus'}</div>
            <div className="su-brand-sub">{`Christian Fellowship · ${season.label}`}</div>
          </div>
        </div>

        <div className="bg-surface-container rounded-2xl border border-outline-variant p-6">
          <h1 className="font-serif text-2xl font-medium tracking-tight text-on-surface mb-1">
            {t('signup.age_gate_title')}
          </h1>
          <p className="text-sm text-on-surface-variant leading-relaxed mb-4">
            {t('signup.age_gate_intro')}
          </p>

          {ageStatus === 'underage' ? (
            <div role="alert" className="bg-error/10 text-on-surface rounded-xl px-4 py-3 text-sm space-y-1">
              <p className="font-medium">{t('signup.age_gate_underage_title')}</p>
              <p>{t('signup.age_gate_underage_body')}</p>
            </div>
          ) : (
            <>
              <label
                htmlFor="signup-age"
                className="block text-[13px] font-medium text-on-surface-variant mb-1.5"
              >
                {t('signup.age_gate_label')}
              </label>
              <input
                id="signup-age"
                className={inputCls}
                type="text"
                inputMode="numeric"
                autoComplete="off"
                value={ageInput}
                onChange={(e) => {
                  setAgeInput(e.target.value);
                  if (ageError) setAgeError(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') confirmAge();
                }}
              />
              {ageError && (
                <p role="alert" className="text-xs text-error mt-1.5">
                  {ageError}
                </p>
              )}
              <button
                type="button"
                onClick={confirmAge}
                className="mt-4 inline-flex items-center justify-center gap-2 w-full px-5 h-11 rounded-full bg-primary text-on-primary text-sm font-medium hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary transition-colors cursor-pointer"
              >
                {t('signup.age_gate_continue')}
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </button>
            </>
          )}

          <button
            type="button"
            onClick={handleBack}
            className="mt-3 w-full text-sm text-on-surface-variant hover:text-on-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary transition-colors px-3 py-2 rounded-lg cursor-pointer"
          >
            {t('signup.age_gate_back')}
          </button>
        </div>
      </div>
    </div>
  );

  if (!isSubmitted && ageStatus !== 'ok') {
    return ageGate;
  }

  // ═══════════════════ MOBILE — Native Single-Column Flow ═══════════════════
  if (isMobile) {
    return (
      <div className="signup-wrap sum min-h-screen bg-surface flex flex-col">
        {canSetSeason && adminStrip}

        {isSubmitted ? (
          <div className="sum-body sum-done-wrap flex-1 flex flex-col justify-center">{successBody}</div>
        ) : (
          <>
            {/* Compact, warm hero */}
            <div className="sum-hero">
              <div className="sum-hero-top">
                <div className="w-9 h-9 rounded-xl bg-primary flex items-center justify-center font-serif text-base font-semibold text-on-primary shrink-0">
                  C
                </div>
                <div className="sum-brand min-w-0">
                  <div className="font-semibold text-[15px] text-on-surface leading-tight">CISA Campus</div>
                  <div className="text-xs text-on-surface-variant">Christian Fellowship · {season.label}</div>
                </div>
                <button
                  type="button"
                  className="sum-back focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                  onClick={handleBack}
                  aria-label="Back to app"
                >
                  <X className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>

              {season.clubRush && (
                <div className="su-clubrush">
                  <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-stage-accent-soft text-stage-accent text-xs font-semibold">
                    <span className="w-1.5 h-1.5 rounded-full bg-stage-accent" />
                    {season.active.label} intake · club rush
                  </span>
                </div>
              )}

              <h2 className="sum-hero-title">Hey — we'd love to know you.</h2>
              <p className="sum-hero-lead">
                A community of students figuring out what it means to follow Jesus here. No pressure — just real
                conversations. Takes about two minutes.
              </p>

              <div className="sum-trust">
                {[
                  { icon: Users, label: 'Real people' },
                  { icon: HeartHandshake, label: 'Honest faith' },
                  { icon: Zap, label: '2 minutes' },
                ].map((x) => (
                  <span key={x.label} className="sum-trust-item">
                    <x.icon className="w-3.5 h-3.5" aria-hidden="true" />
                    {x.label}
                  </span>
                ))}
              </div>
            </div>

            {/* The form */}
            <div className="sum-body flex-1">
              {formHead}
              <AnimatePresence>
                {error && (
                  <motion.div
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: 'auto' }}
                    exit={{ opacity: 0, height: 0 }}
                    className="overflow-hidden mb-3"
                  >
                    <div className="bg-error/10 text-error px-4 py-2.5 rounded-xl text-sm font-medium">{error}</div>
                  </motion.div>
                )}
              </AnimatePresence>

              {formBody}
              <div className="su-note mt-3">{t('signup.privacy_note')}</div>
            </div>

            {/* In-flow action bar — follows the privacy note, never over a field */}
            <div className="sum-bar">
              <div className={cn('su-fields-state', isFormValid && 'ready')} role="status">
                <span className="su-fields-state-dot" aria-hidden="true" />
                <span>{requiredGuidance}</span>
              </div>
              <button
                type="button"
                className="sum-bar-sec px-4 text-sm text-on-surface-variant hover:text-on-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary transition-colors cursor-pointer"
                onClick={handleBack}
              >
                Cancel
              </button>
              <button
                type="button"
                className="sum-bar-pri inline-flex items-center gap-2 px-5 h-12 rounded-xl bg-primary text-on-primary text-sm font-medium hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary transition-colors disabled:opacity-50 cursor-pointer"
                onClick={submit}
                disabled={loading || !isFormValid}
              >
                {loading ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" /> Sending…
                  </>
                ) : (
                  <>
                    Send it <ArrowRight className="w-4 h-4" aria-hidden="true" />
                  </>
                )}
              </button>
            </div>
          </>
        )}
      </div>
    );
  }

  // ═══════════════════ DESKTOP — Two-Panel Welcome ═══════════════════
  return (
    <div className="signup-wrap min-h-screen bg-surface flex flex-col">
      {canSetSeason && adminStrip}

      <div className="signup flex-1">
        {/* ── Left: A warm welcome ── */}
        <div className="signup-hero">
          <div className="su-brand">
            <div className="w-10 h-10 rounded-xl bg-primary flex items-center justify-center font-serif text-lg font-semibold text-on-primary  shrink-0">
              C
            </div>
            <div>
              <div className="su-brand-name">CISA Campus</div>
              <div className="su-brand-sub">Christian Fellowship · {season.label}</div>
            </div>
            <button
              type="button"
              className="ml-auto text-[13px] text-on-surface-variant hover:text-on-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary transition-colors whitespace-nowrap cursor-pointer px-3 py-1.5 rounded-lg hover:bg-surface-container-high"
              onClick={handleBack}
            >
              &larr; Back to app
            </button>
          </div>

          <div>
            {season.clubRush && (
              <div className="su-clubrush">
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-stage-accent-soft text-stage-accent text-xs font-semibold">
                  <span className="w-1.5 h-1.5 rounded-full bg-stage-accent" />
                  {season.active.label} intake · club rush
                </span>
              </div>
            )}
            <h2 className="su-hero-title">
              Hey — we'd love
              <br />
              to know you.
            </h2>
            <p className="su-hero-lead">
              We're a community of students figuring out what it means to follow Jesus on this campus. No assumptions,
              no pressure — just real conversations, shared meals, and questions held with honesty.
            </p>
          </div>

          <div className="su-feats">
            {[
              {
                icon: Users,
                title: 'Real people',
                body: 'Show up to a meal, a small group, or just a coffee.',
              },
              {
                icon: HeartHandshake,
                title: 'Honest faith',
                body: 'Bring your questions. Nothing is off-limits.',
              },
              {
                icon: Zap,
                title: 'Two minutes',
                body: "This takes about 120 seconds. We'll reach out within two days.",
              },
            ].map((item) => (
              <div key={item.title} className="su-feat">
                <div className="su-feat-ic">
                  <item.icon className="w-4 h-4" aria-hidden="true" />
                </div>
                <div>
                  <div className="su-feat-t">{item.title}</div>
                  <div className="su-feat-b">{item.body}</div>
                </div>
              </div>
            ))}
          </div>

          <div className="su-note mt-auto">
            {t('signup.privacy_note_removable')}
          </div>
        </div>

        {/* ── Right: The form ── */}
        <div className="signup-form">
          {isSubmitted ? (
            successBody
          ) : (
            <>
              {formHead}

              <AnimatePresence>
                {error && (
                  <motion.div
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: 'auto' }}
                    exit={{ opacity: 0, height: 0 }}
                    className="overflow-hidden mb-4"
                  >
                    <div className="bg-error/10 text-error px-4 py-3 rounded-xl text-sm font-medium">{error}</div>
                  </motion.div>
                )}
              </AnimatePresence>

              <div>
                {formBody}
                <div className={cn('su-fields-state', isFormValid && 'ready')} role="status">
                  <span className="su-fields-state-dot" aria-hidden="true" />
                  <span>{requiredGuidance}</span>
                </div>
                <div className="flex items-center justify-between mt-3">
                  <button
                    type="button"
                    className="text-sm text-on-surface-variant hover:text-on-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary transition-colors px-3 py-2 cursor-pointer"
                    onClick={handleBack}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="inline-flex items-center gap-2 px-5 h-11 rounded-full bg-primary text-on-primary text-sm font-medium hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary transition-colors disabled:opacity-50 cursor-pointer"
                    onClick={submit}
                    disabled={loading || !isFormValid}
                  >
                    {loading ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" /> Sending…
                      </>
                    ) : (
                      <>
                        Send it <ArrowRight className="w-4 h-4" aria-hidden="true" />
                      </>
                    )}
                  </button>
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
