// Public welcome-form (SignUp) — pure form options/validation shared by web
// and mobile, ported from src/views/SignUp.tsx. Values are kept byte-identical
// to that file's own constants (its comment notes Directory / Global Search
// filters depend on these strings matching). The Firestore write lives in
// ./data/signup.ts behind an injected db.

export const SIGNUP_MAJORS = [
  'Computer Science', 'Biology', 'Economics', 'Mech. Engineering', 'Psychology',
  'English Lit', 'Business', 'Architecture', 'Music', 'Math', 'Nursing',
  'Linguistics', 'Civil Eng.', 'Sociology',
];
export const SIGNUP_YEARS = [
  'High school junior', 'High school senior',
  'Freshman', 'Sophomore', 'Junior', 'Senior', 'Graduate', 'Other',
];
export const SIGNUP_GENDERS = ['Male', 'Female', 'Other'];
export const SIGNUP_HOW_HEARD = ['Friend', 'Org Fair', 'Welcome BBQ', 'Dorm flyer', 'Instagram', 'Other'];
export const SIGNUP_INTERESTS = [
  'Home fellowship',
  'Bible study',
  'Outreach/Gospel',
  'Prayer group',
  '1:1 mentorship',
  'Group activities/outings',
];
export const SIGNUP_SPIRITUAL_BACKGROUNDS: { value: string; label: string }[] = [
  { value: 'Exploring', label: 'Exploring faith' },
  { value: 'Christian', label: 'Christian' },
  { value: 'Catholic', label: 'Catholic' },
  { value: 'Other', label: 'Other religion / background' },
  { value: 'None', label: 'Prefer not to say' },
];

export interface SignUpFormState {
  name: string;
  gender: string;
  year: string;
  yearOther?: string;
  major: string;
  phone: string;
  email: string;
  spiritualBackground: string;
  howHeard?: string;
  interests: string[];
  prayerRequest: string;
  notes: string;
}

export const emptySignUpForm: SignUpFormState = {
  name: '',
  gender: '',
  year: '',
  yearOther: '',
  major: '',
  phone: '',
  email: '',
  spiritualBackground: '',
  interests: [],
  prayerRequest: '',
  notes: '',
};

/** Children's Online Privacy Protection Act (COPPA) neutral age gate: the
 * public forms must know whether the visitor is 13+ before collecting any
 * personal information. Ask for age without hinting at the threshold, then
 * decide. */
export const SIGNUP_MIN_AGE = 13;
export type SignUpAgeDecision = 'ok' | 'underage' | 'invalid';

export function signUpAgeDecision(age: string | number): SignUpAgeDecision {
  const text = typeof age === 'number' ? String(age) : age.trim();
  if (text === '') return 'invalid';
  const value = Number(text);
  if (!Number.isInteger(value) || value < 0 || value > 120) return 'invalid';
  return value < SIGNUP_MIN_AGE ? 'underage' : 'ok';
}

/** The year that gets saved: "Other" resolves to the typed text, trimmed. */
export function signUpYearValue(form: Pick<SignUpFormState, 'year' | 'yearOther'>): string {
  return form.year === 'Other' ? (form.yearOther || '').trim() : form.year;
}

/** What Edit a contact's Year control shows for a stored year (#1348). Anything
 * not on the list — including the literal "Other" — shows as Other plus the
 * stored text, so nothing is rewritten unless someone edits it. The inverse of
 * `signUpYearValue`. */
export function signUpYearToForm(
  stored: string | null | undefined,
): Required<Pick<SignUpFormState, 'year' | 'yearOther'>> {
  const value = (stored ?? '').trim();
  if (!value) return { year: '', yearOther: '' };
  if (value !== 'Other' && SIGNUP_YEARS.includes(value)) return { year: value, yearOther: '' };
  return { year: 'Other', yearOther: value };
}

/** Required-field checks: name, gender, year, major, email, phone (cell number) are mandatory. */
export function validateSignUpBasics(form: SignUpFormState): string | null {
  if (!form.name.trim()) return 'Please enter your full name.';
  if (!form.gender) return 'Please select your gender.';
  if (!form.year) return 'Please select your year.';
  if (form.year === 'Other' && !signUpYearValue(form)) return 'Please tell us your year.';
  if (!form.major.trim()) return 'Please enter your major.';
  const atIdx = form.email.indexOf('@');
  const dotIdx = form.email.lastIndexOf('.');
  const hasWhitespace = /\s/.test(form.email);
  if (!form.email.trim() || hasWhitespace || atIdx <= 0 || dotIdx <= atIdx + 1 || dotIdx === form.email.length - 1) {
    return 'Please enter a valid email address.';
  }
  if (!form.phone.trim()) return 'Please enter your phone number.';
  return null;
}

/** Required-field checks: interested in (interests) is mandatory. */
export function validateSignUpInterests(form: SignUpFormState): string | null {
  if (!form.interests || form.interests.length === 0) {
    return 'Please select at least one area you are interested in.';
  }
  return null;
}

/** Full-form validation check combining basics and interests. */
export function validateSignUp(form: SignUpFormState): string | null {
  return validateSignUpBasics(form) || validateSignUpInterests(form);
}

/** Anti-abuse math challenge check — retained for backward compatibility. */
export function checkMathAnswer(challenge: { a: number; b: number }, answer: string): boolean {
  return parseInt(answer, 10) === challenge.a + challenge.b;
}


