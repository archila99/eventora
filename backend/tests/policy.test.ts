import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as policy from '../src/lib/policy.js';
import type { Actor, Refusal } from '../src/lib/policy.js';

const actor = (role: Actor['role'], changes: Partial<Actor> = {}): Actor => ({ id: role, role, active: true, verified: true, ...changes });
const [customer, artist, admin] = [actor('USER'), actor('ARTIST'), actor('ADMIN')];
const now = new Date('2030-06-01T12:00:00Z');
const event = { artistId: artist.id, status: 'APPROVED', startsAt: new Date(now.getTime() + 1), hiddenAt: null, accountRestrictedAt: null };
const hidden = [{ ...event, hiddenAt: now }, { ...event, accountRestrictedAt: now }, { ...event, hiddenAt: now, accountRestrictedAt: now }];
const started = { ...event, startsAt: now };
const cancelled = { ...event, status: 'CANCELLED' };
/** 200 stands for allowed. */
const codes = (rule: (a: Actor) => Refusal) => [customer, artist, admin].map(a => rule(a)?.status ?? 200);

test('each kind of change is open to the right roles only', () => {
  assert.deepEqual(codes(policy.canPublishEvent), [403, 200, 403]);
  assert.deepEqual(codes(policy.canManageVenues), [403, 403, 200]);
  assert.deepEqual(codes(policy.canRefundTicket), [403, 403, 200]);
  assert.deepEqual(codes(a => policy.canChangeCapacity(a, event)), [403, 403, 200]);
  assert.deepEqual(codes(a => policy.canReserveEvent(a, event, now)), [200, 403, 403]);
  assert.deepEqual(codes(a => policy.canPurchaseReservation(a, { userId: a.id }, event, now)), [200, 403, 403]);
  assert.deepEqual(codes(a => policy.canComment(a, event)), [200, 200, 200]);
  assert.deepEqual(codes(a => policy.canDeactivateAccount(a, { role: 'USER' })), [403, 403, 200]);
});

test('a deactivated account may do nothing, whatever its role', () => {
  const off = (role: Actor['role']) => actor(role, { active: false });
  for (const refusal of [policy.canPublishEvent(off('ARTIST')), policy.canManageVenues(off('ADMIN')), policy.canRefundTicket(off('ADMIN')), policy.canCancelEvent(off('ADMIN'), event, now),
    policy.canChangeCapacity(off('ADMIN'), event), policy.canReserveEvent(off('USER'), event, now), policy.canPurchaseReservation(off('USER'), { userId: 'USER' }, event, now),
    policy.canComment(off('USER'), event), policy.canDeactivateAccount(off('ADMIN'), { role: 'USER' })]) assert.equal(refusal?.status, 401);
});

test('bookings need a verified customer, their own reservation and an open event', () => {
  const unverified = actor('USER', { verified: false });
  assert.equal(policy.canReserveEvent(unverified, event, now)?.status, 403);
  assert.equal(policy.canPurchaseReservation(unverified, { userId: unverified.id }, event, now)?.status, 403);
  assert.equal(policy.canReserveEvent(customer, cancelled, now)?.status, 409);
  assert.equal(policy.canPurchaseReservation(customer, { userId: customer.id }, cancelled, now)?.status, 409);
  // The same answer for both, so that nobody learns which reservations exist.
  assert.deepEqual(policy.canPurchaseReservation(customer, { userId: 'someone else' }, event, now), policy.canPurchaseReservation(customer, undefined, event, now));
});

test('artists change only their own events, and nobody changes one that started or was cancelled', () => {
  assert.deepEqual(codes(a => policy.canEditEvent(a, event, now)), [403, 200, 403]);
  assert.deepEqual(codes(a => policy.canCancelEvent(a, event, now)), [403, 200, 200]);
  const other = actor('ARTIST', { id: 'other' });
  assert.equal(policy.canEditEvent(other, event, now)?.status, 403); assert.equal(policy.canCancelEvent(other, event, now)?.status, 403);
  for (const late of [started, cancelled]) {
    assert.equal(policy.canEditEvent(artist, late, now)?.status, 409);
    for (const a of [artist, admin]) assert.equal(policy.canCancelEvent(a, late, now)?.status, 409);
    assert.equal(policy.canReserveEvent(customer, late, now)?.status, 409);
    assert.equal(policy.canPurchaseReservation(customer, { userId: customer.id }, late, now)?.status, 409);
  }
});

test('a hidden event exists only for its artist and administrators, and nobody can book it', () => {
  const [other, off] = [actor('ARTIST', { id: 'other' }), actor('ARTIST', { active: false })];
  for (const viewer of [null, customer, artist, admin]) assert.equal(policy.canViewEvent(viewer, event), null);
  for (const e of hidden) {
    for (const viewer of [null, customer, other, off]) assert.equal(policy.canViewEvent(viewer, e)?.status, 404);
    for (const viewer of [artist, admin]) assert.equal(policy.canViewEvent(viewer, e), null);
    assert.equal(policy.canReserveEvent(customer, e, now)?.status, 404);
    assert.equal(policy.canPurchaseReservation(customer, { userId: customer.id }, e, now)?.status, 409);
    assert.deepEqual([customer, artist, admin].map(a => policy.canComment(a, e)?.status), [404, 409, 409]);
    assert.equal(policy.canEditEvent(other, e, now)?.status, 404); assert.equal(policy.canEditEvent(artist, e, now), null);
  }
  assert.deepEqual(codes(a => policy.canHideEvent(a, event)), [403, 403, 200]);
  assert.deepEqual(codes(a => policy.canRestoreEvent(a, hidden[0])), [403, 403, 200]);
  assert.equal(policy.canHideEvent(admin, hidden[0])?.status, 409); assert.equal(policy.canRestoreEvent(admin, event)?.status, 409);
  assert.equal(policy.canRestoreEvent(admin, hidden[1])?.status, 409, 'moderation cannot lift the account restriction');
});

test('authors withdraw, administrators moderate, and neither can undo the other', () => {
  const comment = { userId: customer.id, withdrawnAt: null, hiddenAt: null };
  const [withdrawn, hiddenOne, both] = [{ ...comment, withdrawnAt: now }, { ...comment, hiddenAt: now }, { ...comment, withdrawnAt: now, hiddenAt: now }];
  assert.deepEqual(codes(a => policy.canWithdrawComment(a, comment)), [200, 403, 403]);
  assert.deepEqual(codes(a => policy.canHideComment(a, comment)), [403, 403, 200]);
  assert.deepEqual(codes(a => policy.canRestoreComment(a, { ...hiddenOne, textDeleted: false })), [403, 403, 200]);
  assert.equal(policy.canWithdrawComment(customer, hiddenOne), null); assert.equal(policy.canWithdrawComment(customer, withdrawn)?.status, 409);
  for (const c of [withdrawn, both]) { assert.equal(policy.canHideComment(admin, c)?.status, 409); assert.equal(policy.canRestoreComment(admin, { ...c, textDeleted: false })?.status, 409); }
  assert.equal(policy.canRestoreComment(admin, { ...hiddenOne, textDeleted: true })?.status, 409, 'nothing is left to show');
  assert.equal(policy.canReply(artist, comment), null); assert.equal(policy.canReply(customer, comment)?.status, 403);
  for (const c of [withdrawn, hiddenOne, both]) assert.equal(policy.canReply(artist, c)?.status, 409);
});

test('administrator accounts cannot be managed, and refusals carry their status', () => {
  assert.equal(policy.canDeactivateAccount(admin, { role: 'ADMIN' })?.status, 403);
  assert.doesNotThrow(() => policy.authorize(null));
  assert.throws(() => policy.authorize({ status: 409, message: 'no' }), { status: 409, message: 'no' });
});
