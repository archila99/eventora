import { test } from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { cleanupAuth } from '../src/jobs/cleanupAuth.js';
import { prisma } from '../src/lib/prisma.js';
import { eraseAccount, redact } from '../src/services/closureService.js';
import { make, sendFile, send, useApi } from './harness.js';

useApi();
type F = Awaited<ReturnType<typeof make>>;
const picture = (width = 40, height = 20) => sharp({ create: { width, height, channels: 3, background: '#c33' } });
const upload = async (f: F, body?: Buffer, type = 'image/jpeg') => sendFile(f.artist, '/events/photos', body ?? await picture().jpeg().toBuffer(), type);
const url = async (f: F) => { const r = await upload(f); assert.equal(r.status, 201); return (await r.json() as { imageUrl: string }).imageUrl; };
const publish = (f: F, imageUrl: string, n = 1) => send(f.artist, 'POST', '/events', { locationId: f.location.id, timeSlotId: f.slot.id, date: f.freeDate(n), capacity: 5, imageUrl });
const edit = (f: F, id: string, imageUrl: string) => send(f.artist, 'PATCH', `/events/${id}`, { imageUrl });
const get = (path: string) => sendFile(null, path.replace(/^\/api/, ''));

test('an uploaded photo is drawn again without hidden data, and shown with its event', async () => {
  const f = await make();
  const file = await picture(3000, 1500).withExif({ IFD0: { Copyright: 'SECRET-PLACE' } }).jpeg().toBuffer(); assert.ok(file.includes('SECRET-PLACE'));
  const { imageUrl } = await (await upload(f, file)).json() as { imageUrl: string };
  const event = await publish(f, imageUrl); assert.equal(event.status, 201, JSON.stringify(event.body)); assert.match(event.body.imageUrl, new RegExp(`^/api/events/${event.body.id}/image\\?v=`));
  const shown = await get(event.body.imageUrl); assert.deepEqual([shown.status, shown.headers.get('content-type'), shown.headers.get('x-content-type-options')], [200, 'image/webp', 'nosniff']);
  const data = Buffer.from(await shown.arrayBuffer()); const facts = await sharp(data).metadata();
  assert.deepEqual([facts.format, facts.width, facts.height, facts.exif], ['webp', 1600, 800, undefined]); assert.ok(!data.includes('SECRET-PLACE'));
  // A hidden event hides its photo too.
  await prisma.event.update({ where: { id: event.body.id }, data: { accountRestrictedAt: new Date() } }); assert.equal((await get(event.body.imageUrl)).status, 404);
});

test('only real JPEG, PNG and WebP pictures of a sensible size are accepted', async () => {
  const f = await make();
  for (const type of ['png', 'webp'] as const) assert.equal((await upload(f, await picture()[type]().toBuffer(), `image/${type}`)).status, 201, type);
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"><script>1</script></svg>');
  const jpeg = await picture().jpeg().toBuffer();
  for (const [body, type, status] of [[svg, 'image/jpeg', 400], [svg, 'image/svg+xml', 400], [Buffer.from('no picture'), 'image/png', 400], [await picture().gif().toBuffer(), 'image/png', 400], [jpeg.subarray(0, 200), 'image/jpeg', 400],
    [await picture(6000, 5000).png().toBuffer(), 'image/png', 400], [Buffer.alloc(3_000_001), 'image/jpeg', 413], [jpeg, 'text/plain', 415], [jpeg, 'multipart/form-data', 415]] as const) assert.equal((await upload(f, body, type)).status, status, `${type} ${body.length}`);
  assert.equal(await prisma.eventPhoto.count({ where: { artistId: f.artist.id } }), 2);
  assert.equal((await sendFile(f.artist, '/events/photos', jpeg, 'image/jpeg', { origin: 'https://evil.example' })).status, 403);
  assert.equal((await sendFile(f.artist, '/locations', jpeg, 'image/jpeg')).status, 415, 'pictures are accepted at one address only');
});

test('a photo can be used once and only by its artist, and is deleted when replaced', async () => {
  const f = await make(); const rival = await make(); const first = await url(f);
  for (const [who, image] of [[rival, first], [f, '/api/photos/none'], [f, '/api/photos/']] as const) { const r = await publish(who, image); assert.deepEqual([r.status, r.body.field], [400, 'imageUrl']); }
  assert.equal(await prisma.event.count({ where: { artistId: { in: [f.artist.id, rival.artist.id] } } }), 2, 'nothing was half saved');
  const { id } = (await publish(f, first)).body; assert.equal((await publish(f, first, 2)).status, 400, 'used already');
  const before = (await send(null, 'GET', `/events/${id}`)).body.imageUrl;
  assert.equal((await edit(f, id, '/api/photos/none')).status, 400); assert.equal((await get(before)).status, 200, 'a refused change keeps the old photo');
  const changed = await edit(f, id, await url(f)); assert.equal(changed.status, 200); assert.notEqual(changed.body.imageUrl, before);
  assert.equal(await prisma.eventPhoto.count({ where: { artistId: f.artist.id } }), 1);
  assert.equal((await edit(f, id, '/images/city-2.jpg')).status, 200); assert.equal(await prisma.eventPhoto.count({ where: { artistId: f.artist.id } }), 0);
});

test('unused photos are limited and deleted after a day, used ones stay', async () => {
  const f = await make(); const { id } = (await publish(f, await url(f))).body;
  for (let i = 0; i < 7; i++) await url(f);
  assert.equal(await prisma.eventPhoto.count({ where: { artistId: f.artist.id, eventId: null } }), 5);
  await cleanupAuth(); assert.equal(await prisma.eventPhoto.count({ where: { artistId: f.artist.id } }), 6);
  await prisma.eventPhoto.updateMany({ where: { artistId: f.artist.id }, data: { createdAt: new Date(Date.now() - 25 * 3_600_000) } });
  await cleanupAuth(); assert.deepEqual((await prisma.eventPhoto.findMany({ where: { artistId: f.artist.id } })).map(p => p.eventId), [id]);
});

test('erasing an artist or removing the text of an event deletes the photos', async () => {
  const f = await make(); const [a, b] = [(await publish(f, await url(f))).body.id, (await publish(f, await url(f), 2)).body.id];
  await redact('event', a, f.admin.id);
  assert.equal((await prisma.event.findUniqueOrThrow({ where: { id: a } })).imageUrl, null); assert.equal(await prisma.eventPhoto.count({ where: { artistId: f.artist.id } }), 1);
  await url(f); await eraseAccount(f.artist.id, f.admin.id);
  assert.equal((await prisma.event.findUniqueOrThrow({ where: { id: b } })).imageUrl, null); assert.equal(await prisma.eventPhoto.count({ where: { artistId: f.artist.id } }), 0);
});
