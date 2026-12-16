import { describe, expect, it } from 'vitest';
import { roleClaimFor, mergeRoleClaim } from '../src/roleClaim';
import { OWNER_EMAIL } from '../src/permissions';

describe('roleClaimFor', () => {
  it('gives an approved stored admin the admin claim', () => {
    expect(roleClaimFor({ role: 'admin', approved: true, email: 'a@example.com' })).toBe('admin');
  });

  it('gives an approved Trainee — or a cut legacy role — only the manager claim', () => {
    expect(roleClaimFor({ role: 'manager', approved: true, email: 'a@example.com' })).toBe('manager');
    expect(roleClaimFor({ role: 'operator', approved: true, email: 'a@example.com' })).toBeNull();
    expect(roleClaimFor({ role: 'viewer', approved: true, email: 'a@example.com' })).toBeNull();
    expect(roleClaimFor({ approved: true, email: 'a@example.com' })).toBeNull();
  });

  it('gives an unapproved account no claim, full-timer included', () => {
    expect(roleClaimFor({ role: 'admin', approved: false, email: 'a@example.com' })).toBeNull();
    expect(roleClaimFor({ role: 'manager', approved: false, email: 'a@example.com' })).toBeNull();
    expect(roleClaimFor({ role: 'admin', email: 'a@example.com' })).toBeNull();
  });

  it('treats the verified owner address as a Full-timer whatever the doc says', () => {
    expect(roleClaimFor({ role: 'manager', approved: true, email: OWNER_EMAIL, emailVerified: true })).toBe('admin');
    expect(roleClaimFor({ role: 'admin', approved: false, email: OWNER_EMAIL, emailVerified: true })).toBe('admin');
    expect(roleClaimFor({ email: OWNER_EMAIL, emailVerified: true })).toBe('admin');
  });

  it('does not trust the owner address when it is unverified or a different address', () => {
    expect(roleClaimFor({ role: 'manager', approved: true, email: OWNER_EMAIL, emailVerified: false })).toBe('manager');
    expect(roleClaimFor({ role: 'manager', approved: true, email: 'not-the-owner@example.com', emailVerified: true })).toBe('manager');
  });
});

describe('mergeRoleClaim', () => {
  it('adds the role and keeps every other claim', () => {
    expect(mergeRoleClaim({ admin: true }, 'admin')).toEqual({ admin: true, role: 'admin' });
  });

  it('replaces a demoted role', () => {
    expect(mergeRoleClaim({ admin: true, role: 'admin' }, 'manager')).toEqual({ admin: true, role: 'manager' });
  });

  it('removes the role for a cut legacy account', () => {
    expect(mergeRoleClaim({ admin: true, role: 'admin' }, null)).toEqual({ admin: true });
  });

  it('writes nothing when the claim already matches', () => {
    expect(mergeRoleClaim({ role: 'admin' }, 'admin')).toBeNull();
    expect(mergeRoleClaim(undefined, null)).toBeNull();
    expect(mergeRoleClaim({ admin: true }, null)).toBeNull();
  });
});
