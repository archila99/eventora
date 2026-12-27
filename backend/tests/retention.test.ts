/** Suspending, closing and erasing accounts, the retention periods, and repeating erasures after a restore. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { hashPassword } from '../src/lib/password.js';
import { eventTimes } from '../src/lib/eventTime.js';
import { prisma } from '../src/lib/prisma.js';
import { createReservation, purchaseReservation } from '../src/services/bookingService.js';
import { ERASED, eraseAccount, redact, scheduleClosure, textOf } from '../src/services/closureService.js';
import { correctAccount, personalDataOf } from '../src/services/personalDataService.js';
import { applyRetention, reapplyErasures } from '../src/services/retentionService.js';
import { auditCount, make, overlap, send, setClock, signIn, useApi, withFailingAudit } from './harness.js';

useApi();
const DAY = 86_400_000; const reason = 'Retention test';
const user = (id: string) => prisma.user.findUniqueOrThrow({ where: { id } });
const daysAgo = (n: number, seconds = 0) => new Date(Date.now() - n * DAY + seconds * 1000);
const nothing = { accountsErased: 0, commentsEmptied: 0, auditRecordsDeleted: 0, failed: 0 };

test('a suspension stays reversible and is never erased by itself; a closure is explicit and can be called off', async () => {
  const f = await make(10, 2); const [suspended, closing] = f.attendees;
  await send(f.admin, 'PATCH', `/admin/users/${suspended.id}/deactivate`, { reason });
  await prisma.user.update({ where: { id: suspended.id }, data: { deletedAt: daysAgo(4000) } });
  const { dueAt } = await scheduleClosure(closing.id, f.admin.id); assert.ok(Math.abs(dueAt!.getTime() - Date.now() - 30 * DAY) < 10_000);
  assert.deepEqual(await scheduleClosure(closing.id, f.admin.id), { changed: false, dueAt }, 'repeating it keeps the date');
  assert.equal((await send(closing, 'GET', '/auth/me')).status, 401); assert.deepEqual(await applyRetention(), nothing);
  for (const u of [suspended, closing]) {
    assert.equal((await user(u.id)).email, u.email); assert.equal((await send(f.admin, 'PATCH', `/admin/users/${u.id}/reactivate`, { reason })).status, 200);
    const now = await user(u.id); assert.equal(now.deletedAt, null); assert.equal(now.closureDueAt, null);
  }
});

test('erasure happens thirty days later to the second, removes the identity and keeps every booking', async () => {
  const f = await make(10, 2); const [buyer, other] = f.attendees; const password = 'Quartz-lemur-42-violin'; const id = f.event.id;
  await prisma.user.update({ where: { id: buyer.id }, data: { password: await hashPassword(password), name: 'Ada Example' } });
  const [ticket] = await purchaseReservation((await createReservation(id, buyer.id, 1)).id, buyer.id); const held = await createReservation(id, buyer.id, 1);
  const comment = (await send(buyer, 'POST', `/events/${id}/comments`, { content: 'Parent' })).body; const reply = (await send(other, 'POST', `/events/${id}/comments`, { content: 'Reply', parentId: comment.id })).body;
  await prisma.passwordResetToken.create({ data: { userId: buyer.id, tokenHash: randomUUID(), expiresAt: new Date(Date.now() + DAY) } });
  await send(f.admin, 'PATCH', `/admin/users/${buyer.id}/deactivate`, { reason: 'Ada asked for it' });
  const { dueAt } = await scheduleClosure(buyer.id, f.admin.id);
  assert.equal((await prisma.reservation.findUniqueOrThrow({ where: { id: held.id } })).cancellationReason, 'ACCOUNT_DEACTIVATED', 'the hold is free for others at once');
  assert.equal(await prisma.passwordResetToken.count({ where: { userId: buyer.id } }), 0);

  setClock(new Date(dueAt!.getTime() - 1000)); assert.equal((await applyRetention()).accountsErased, 0);
  setClock(dueAt!); assert.equal((await applyRetention()).accountsErased, 1); assert.equal((await applyRetention()).accountsErased, 0, 'once'); setClock(undefined);
  const erased = await user(buyer.id); assert.deepEqual([erased.name, erased.email, erased.password, erased.emailVerifiedAt, erased.closureDueAt], [ERASED.name, ERASED.email(buyer.id), '!', null, null]);
  for (const email of [buyer.email, erased.email]) for (const pass of [password, '!']) assert.equal((await send(null, 'POST', '/auth/login', { email, password: pass })).status, 401);
  assert.equal((await send(f.admin, 'PATCH', `/admin/users/${buyer.id}/reactivate`, { reason })).status, 409, 'it is final');
  const kept = await prisma.ticket.findUniqueOrThrow({ where: { id: ticket.id } }); assert.equal(kept.status, 'SOLD'); assert.equal(kept.userId, buyer.id);
  const comments = (await send(null, 'GET', `/events/${id}/comments`)).body.items; assert.equal(comments.find((c: any) => c.id === comment.id).user.name, ERASED.name); assert.equal(comments.find((c: any) => c.id === reply.id).parentId, comment.id);
  const everything = JSON.stringify([await prisma.user.findMany(), await prisma.auditLog.findMany()]); for (const trace of ['Ada', buyer.email]) assert.ok(!everything.includes(trace), trace);
  assert.equal(await auditCount('ACCOUNT_ERASED', buyer.id), 1); assert.equal(await auditCount('USER_DEACTIVATED', buyer.id), 1, 'the record stays, without its text');
});

test('erasing an artist cancels and refunds upcoming events, keeps past ones and leaves written text to a person', async () => {
  const f = await make(10, 2); const id = f.event.id; const [buyer, holder] = f.attendees;
  await send(f.artist, 'PATCH', `/events/${id}`, { title: 'Ada live', description: 'By Ada' });
  const past = await prisma.event.create({ data: { artistId: f.artist.id, locationId: f.location.id, timeSlotId: f.slot.id, date: '2025-01-10', ...eventTimes('2025-01-10', '13:00', '17:00'), capacity: 5, title: 'Earlier' } });
  const [ticket] = await purchaseReservation((await createReservation(id, buyer.id, 1)).id, buyer.id); const held = await createReservation(id, holder.id, 1);
  // Nothing at all happens if any part fails.
  await assert.rejects(withFailingAudit(() => eraseAccount(f.artist.id, f.admin.id), 'ACCOUNT_ERASED')); assert.equal((await user(f.artist.id)).email, f.artist.email); assert.equal((await prisma.event.findUniqueOrThrow({ where: { id } })).status, 'APPROVED');
  assert.deepEqual(await eraseAccount(f.artist.id, f.admin.id), { changed: true, eventsCancelled: 1 }); assert.deepEqual(await eraseAccount(f.artist.id, f.admin.id), { changed: false, eventsCancelled: 0 });
  assert.equal((await prisma.event.findUniqueOrThrow({ where: { id } })).status, 'CANCELLED'); assert.equal((await prisma.event.findUniqueOrThrow({ where: { id: past.id } })).status, 'APPROVED');
  assert.equal((await prisma.ticket.findUniqueOrThrow({ where: { id: ticket.id } })).refundReason, 'EVENT_CANCELLED'); assert.equal((await prisma.reservation.findUniqueOrThrow({ where: { id: held.id } })).cancellationReason, 'EVENT_CANCELLED');
  assert.equal((await send(buyer, 'GET', '/tickets/my')).body.items.length, 1);
  assert.ok((await textOf({ userId: f.artist.id })).some(t => t.id === id && t.text.includes('By Ada')), 'reported for review, not silently kept');
  await redact('event', id, f.admin.id); assert.deepEqual((await textOf({ phrase: 'ada live' })), []); assert.equal(await prisma.auditLog.count({ where: { details: { contains: 'Ada' } } }), 0);
});

test('only an administrator can decide it, never about an administrator, and a change under way comes first', async () => {
  const f = await make(10, 2); const rival = await make(10, 0); const [a, b] = f.attendees;
  for (const work of [() => scheduleClosure(b.id, a.id), () => eraseAccount(b.id, f.artist.id), () => eraseAccount(f.admin.id, rival.admin.id), () => scheduleClosure(f.admin.id, f.admin.id), () => eraseAccount(f.admin.id, null), () => redact('event', f.event.id, a.id)]) await assert.rejects(work, { status: 403 });
  await assert.rejects(prisma.user.update({ where: { id: f.admin.id }, data: { deletedAt: new Date(), closureDueAt: new Date() } }), /User_closure_valid/);
  await assert.rejects(prisma.user.update({ where: { id: a.id }, data: { deletedAt: new Date(), anonymisedAt: new Date() } }), /User_anonymised_complete/);
  const [hold, done] = await overlap(() => createReservation(f.event.id, a.id, 1), () => eraseAccount(a.id, f.admin.id)); assert.equal(done.changed, true);
  assert.equal((await prisma.reservation.findUniqueOrThrow({ where: { id: hold.id } })).status, 'CANCELLED');
  // Reactivated just before the maintenance reached it.
  await scheduleClosure(b.id, f.admin.id); await send(f.admin, 'PATCH', `/admin/users/${b.id}/reactivate`, { reason }); assert.equal((await eraseAccount(b.id, null, { onlyIfDue: true })).changed, false);
});

test('hidden and withdrawn text goes after ninety days and audit records after twelve months, not before', async () => {
  const f = await make(10, 1); const eventId = f.event.id; const [author] = f.attendees; const by = { hiddenById: f.admin.id, hiddenReason: reason };
  const row = (data: object) => prisma.eventComment.create({ data: { eventId, userId: author.id, content: 'Words', ...data } });
  const old = await row({ withdrawnAt: daysAgo(90, -5) }); const hidden = await row({ hiddenAt: daysAgo(90, -5), ...by }); const fresh = await row({ withdrawnAt: daysAgo(90, 60) }); const freshHidden = await row({ hiddenAt: daysAgo(90, 60), ...by }); const visible = await row({ createdAt: daysAgo(900) });
  const reply = await row({ parentId: old.id, userId: f.artist.id });
  const yearAgo = new Date(); yearAgo.setUTCMonth(yearAgo.getUTCMonth() - 12);
  const record = (createdAt: Date) => prisma.auditLog.create({ data: { action: 'TEST', entityType: 'Event', entityId: eventId, userId: f.admin.id, createdAt } });
  const gone = await record(new Date(yearAgo.getTime() - 5000)); const kept = await record(new Date(yearAgo.getTime() + 60_000));
  assert.deepEqual(await applyRetention(), { ...nothing, commentsEmptied: 2, auditRecordsDeleted: 1 }); assert.deepEqual(await applyRetention(), nothing, 'a second run finds nothing');
  const texts = new Map((await prisma.eventComment.findMany({ where: { eventId } })).map(c => [c.id, c.content]));
  assert.deepEqual([old, hidden, fresh, freshHidden, visible, reply].map(c => texts.get(c.id)), ['', '', 'Words', 'Words', 'Words', 'Words']);
  assert.equal((await prisma.eventComment.findUniqueOrThrow({ where: { id: reply.id } })).parentId, old.id);
  assert.equal(await prisma.auditLog.count({ where: { id: gone.id } }), 0); assert.equal(await prisma.auditLog.count({ where: { id: kept.id } }), 1);
  const seen = (await send(f.admin, 'GET', `/events/${eventId}/comments`)).body.items.find((c: any) => c.id === hidden.id); assert.equal(seen.state, 'HIDDEN'); assert.equal(seen.content, null);
  assert.equal((await send(f.admin, 'POST', `/admin/comments/${hidden.id}/restore`, { reason })).status, 409); assert.equal((await send(f.admin, 'POST', `/admin/comments/${freshHidden.id}/restore`, { reason })).status, 200);
});

test('large amounts are deleted in steps, and one failing account does not stop the others', async () => {
  const f = await make(10, 2); const [a, b] = f.attendees;
  await prisma.auditLog.createMany({ data: Array.from({ length: 1201 }, () => ({ action: 'TEST', entityType: 'Event', entityId: f.event.id, userId: f.admin.id, createdAt: daysAgo(800) })) });
  for (const u of [a, b]) await prisma.user.update({ where: { id: u.id }, data: { deletedAt: daysAgo(31), closureDueAt: daysAgo(1) } });
  const error = console.error; const lines: string[] = []; console.error = line => { lines.push(line); };
  try {
    let first = true; const result = await withFailingAudit(async () => { const r = await applyRetention(); first = false; return r; }, 'ACCOUNT_ERASED'); assert.equal(first, false);
    assert.deepEqual(result, { ...nothing, auditRecordsDeleted: 1201, failed: 2 }); assert.ok(!lines.join().includes('@example.invalid'));
  } finally { console.error = error; }
  assert.deepEqual(await applyRetention(), { ...nothing, accountsErased: 2 });
});

test('after a restore the record repeats erasures, closures and removed texts, and a damaged one changes nothing', async () => {
  // The database is now as an old backup would be: everybody is still in it, with working sessions.
  const f = await make(10, 4); const [erased, silent, closing, bystander] = f.attendees; const eventId = f.event.id; const at = '2026-01-02T03:04:05Z';
  const comment = (userId: string) => prisma.eventComment.create({ data: { eventId, userId, content: 'Words' } }); const [kept, removed, single] = [await comment(erased.id), await comment(silent.id), await comment(bystander.id)];
  const due = new Date(Date.now() + 5 * DAY).toISOString().replace(/\.\d+Z/, 'Z');
  const record = `erased ${erased.id} ${at}\nerased ${silent.id} ${at} comments\nclosing ${closing.id} ${due}\ncomment ${single.id} ${at}\nerased ${randomUUID()} ${at}\n`;
  for (const damage of ['erased\n', `erased ${bystander.id} yesterday\n`, `closing ${closing.id} ${due} comments\n`]) await assert.rejects(reapplyErasures(record + damage), /damaged at line 6/);
  assert.equal((await user(erased.id)).email, erased.email);
  assert.deepEqual(await reapplyErasures(record), { accountsErased: 2, closuresRestored: 1, textsRedacted: 1, commentsWithdrawn: 0 });
  for (const u of [erased, silent]) assert.equal((await user(u.id)).email, ERASED.email(u.id));
  assert.deepEqual((await Promise.all([kept, removed, single].map(c => prisma.eventComment.findUniqueOrThrow({ where: { id: c.id } })))).map(c => c.content), ['Words', '', '']);
  assert.equal((await user(closing.id)).closureDueAt!.toISOString(), due.replace('Z', '.000Z')); assert.equal((await user(bystander.id)).deletedAt, null);
  for (const u of [erased, silent, closing]) assert.equal((await send(u, 'GET', '/auth/me')).status, 401);
  assert.equal((await reapplyErasures(record)).accountsErased, 0, 'repeating it is harmless'); await signIn(bystander); assert.equal((await send(bystander, 'GET', '/auth/me')).status, 200);
});

test('after a restore, comments withdrawn since the backup are withdrawn again, with their old date', async () => {
  const f = await make(10, 2); const [author, other] = f.attendees; const path = `/events/${f.event.id}/comments`;
  const post = async (content: string, parentId?: string) => (await send(author, 'POST', path, { content, parentId })).body.id as string;
  const [withdrawn, untouched, old] = [await post('Regretted'), await post('Kept'), await post('Long ago')]; const reply = (await send(other, 'POST', path, { content: 'Answer', parentId: withdrawn })).body.id;
  assert.equal((await send(author, 'DELETE', `${path}/${withdrawn}`)).status, 200); await prisma.eventComment.update({ where: { id: old }, data: { withdrawnAt: daysAgo(47) } });
  // The real query of deploy/erasures.sh.
  const lines = (await prisma.$queryRawUnsafe<Array<Record<string, string>>>(readFileSync(new URL('../../deploy/erasures.sql', import.meta.url), 'utf8'))).map(row => Object.values(row)[0]);
  const record = lines.filter(line => [withdrawn, untouched, old, reply].some(id => line.includes(id))); assert.equal(record.length, 1, 'older ones are in every backup already'); assert.match(record[0], new RegExp(`^withdrawn ${withdrawn} \\d{4}-`));
  assert.ok(!lines.join().includes('Regretted') && !lines.join().includes(author.id), 'neither text nor author');
  // As in a backup from before.
  await prisma.eventComment.update({ where: { id: withdrawn }, data: { withdrawnAt: null } }); assert.match(JSON.stringify((await send(null, 'GET', path)).body), /Regretted/);
  assert.deepEqual(await reapplyErasures(`${record[0]}\nwithdrawn ${randomUUID()} 2026-01-02T03:04:05Z\n`), { accountsErased: 0, closuresRestored: 0, textsRedacted: 0, commentsWithdrawn: 1 });
  const seen = (await send(null, 'GET', path)).body.items; assert.ok(!JSON.stringify(seen).includes('Regretted')); assert.equal(seen.find((c: any) => c.id === withdrawn).state, 'WITHDRAWN'); assert.equal(seen.find((c: any) => c.id === untouched).content, 'Kept'); assert.equal(seen.find((c: any) => c.id === reply).content, 'Answer');
  const row = await prisma.eventComment.findUniqueOrThrow({ where: { id: withdrawn } }); assert.equal(row.withdrawnAt!.toISOString().slice(0, 19) + 'Z', record[0].split(' ')[2]); assert.equal(row.content, 'Regretted', 'its 90 days go on');
  assert.equal((await reapplyErasures(record[0])).commentsWithdrawn, 0, 'repeating it changes nothing');
});

test('a copy of personal data is complete, and holds no secret and nothing about anybody else', async () => {
  const f = await make(10, 2); const [person, other] = f.attendees; const eventId = f.event.id; const hash = await hashPassword('Quartz-lemur-42-violin');
  await prisma.user.update({ where: { id: person.id }, data: { password: hash } }); await prisma.passwordResetToken.create({ data: { userId: person.id, tokenHash: 'reset-token-hash', expiresAt: new Date(Date.now() + DAY) } });
  const reservation = await createReservation(eventId, person.id, 1); const [ticket] = await purchaseReservation(reservation.id, person.id); await purchaseReservation((await createReservation(eventId, other.id, 1)).id, other.id);
  const mine = (await send(person, 'POST', `/events/${eventId}/comments`, { content: 'My words' })).body.id; await send(other, 'POST', `/events/${eventId}/comments`, { content: 'Their words', parentId: mine });
  await send(f.admin, 'POST', `/admin/comments/${mine}/hide`, { reason: 'Off topic' }); await send(f.admin, 'PATCH', `/admin/users/${person.id}/deactivate`, { reason: 'Asked about it' });
  const data = await personalDataOf(person.id, f.admin.id); const text = JSON.stringify(data);
  assert.equal(data.account.email, person.email); assert.deepEqual(data.reservations.map(r => r.id), [reservation.id]); assert.deepEqual(data.tickets.map(t => t.id), [ticket.id]); assert.deepEqual(data.comments.map(c => [c.content, c.hiddenReason]), [['My words', 'Off topic']]);
  assert.ok(data.ownActions.some(a => a.action === 'PURCHASE')); assert.match(data.decisionsAboutTheAccount.find(a => a.action === 'USER_DEACTIVATED')!.details!, /Asked about it/);
  const sessions = await prisma.session.findMany(); for (const secret of [hash, 'reset-token-hash', 'password', 'tokenHash', 'Their words', other.id, other.email, f.admin.id, f.admin.email, f.artist.email, ...sessions.map(s => s.tokenHash)]) assert.ok(!text.includes(secret), secret);
  assert.equal(await auditCount('PERSONAL_DATA_EXPORTED', person.id), 1);
  const artist = await personalDataOf(f.artist.id, f.admin.id); assert.deepEqual(artist.events.map(e => e.id), [eventId]); assert.ok(artist.sessions.length); assert.ok(!JSON.stringify(artist).includes(person.id), 'artists never learn who bought');
  for (const [who, whom] of [[person, other], [f.artist, person], [f.admin, f.admin]]) await assert.rejects(personalDataOf(whom.id, who.id));
  await assert.rejects(personalDataOf(randomUUID(), f.admin.id), /not found/); await eraseAccount(person.id, f.admin.id); await assert.rejects(personalDataOf(person.id, f.admin.id), /erased already/);
});

test('a correction changes only the name or address, signs out after a new address, and keeps both out of the audit log', async () => {
  const f = await make(10, 2); const [person, other] = f.attendees; const password = 'Quartz-lemur-42-violin'; await prisma.user.update({ where: { id: person.id }, data: { password: await hashPassword(password) } });
  await correctAccount(person.id, f.admin.id, 'name', '  Ada Example '); assert.equal((await user(person.id)).name, 'Ada Example'); assert.equal((await send(person, 'GET', '/auth/me')).status, 200);
  const email = `new_${randomUUID()}@example.invalid`; await prisma.passwordResetToken.create({ data: { userId: person.id, tokenHash: randomUUID(), expiresAt: new Date(Date.now() + DAY) } });
  await correctAccount(person.id, f.admin.id, 'email', email.toUpperCase().replace('EXAMPLE.INVALID', 'example.invalid')); assert.equal((await user(person.id)).email, email);
  assert.equal((await send(person, 'GET', '/auth/me')).status, 401); assert.equal(await prisma.passwordResetToken.count({ where: { userId: person.id } }), 0);
  assert.equal((await send(null, 'POST', '/auth/login', { email: person.email, password })).status, 401); assert.equal((await send(null, 'POST', '/auth/login', { email, password })).status, 200);
  await assert.rejects(correctAccount(person.id, f.admin.id, 'email', other.email), /Another account/); await assert.rejects(correctAccount(person.id, f.admin.id, 'email', 'nonsense'), /not a valid/);
  for (const name of ['  ', 'x'.repeat(101)]) await assert.rejects(correctAccount(person.id, f.admin.id, 'name', name), /1 to 100/); assert.equal((await user(person.id)).email, email);
  for (const [who, whom] of [[person, other], [f.artist, person], [f.admin, f.admin]]) await assert.rejects(correctAccount(whom.id, who.id, 'name', 'Mallory'));
  const records = await prisma.auditLog.findMany({ where: { action: 'ACCOUNT_CORRECTED', entityId: person.id } }); assert.deepEqual(records.map(r => r.details), ['{"field":"name"}', '{"field":"email"}']); assert.ok(records.every(r => r.userId === f.admin.id));
});
