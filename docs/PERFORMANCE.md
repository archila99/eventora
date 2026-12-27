# Performance

How the lists behave with much data, before and after they were given [pages](ARCHITECTURE.md#long-lists) and
[indexes](DATABASE.md#indexes-for-lists) on 25 December 2026. These are measurements on one laptop. They compare two versions of Eventora; they do not say how many visitors a
real server can handle.

## Under load

50 simulated visitors without pauses, one minute per run. "Before" is commit `1e43410`. Times are the median, 95th percentile, 99th
percentile and maximum, in milliseconds.

| Workload | | Requests per second | Response time | Peak memory | Longest pause |
|---|---|---|---|---|---|
| Home page visit, 320 upcoming events: the list alone | Before | – | 130 / 203 / 222 / 353 | 376 MB | 77 ms |
| | After | – | 13 / 17 / 19 / 35 | 247 MB | 13 ms |
| Home page visit: list, details and comments | Before | 631 | 82 / 181 / 210 / 353 | 376 MB | 77 ms |
| | After | 4,398 | 11 / 16 / 18 / 35 | 247 MB | 13 ms |
| Mixed: browsing, booking, comments, publishing, administration | Before | 540 | 84 / 188 / 230 / 436 | 453 MB | 93 ms |
| | After | 3,342 | 13 / 25 / 29 / 59 | 243 MB | 13 ms |

The list now sends 24 events instead of all 320, so this is **not the same work done faster**. It is what a visitor needs for the
same screen. No request failed unexpectedly in any run. Refused bookings, for example for a full event, are expected and not counted as failures.

- **Production settings:** with `NODE_ENV=production` and the restricted database role, a home page visit went from 643 to 4,113
  requests per second. The table above uses development settings in both versions.
- **More events:** with 3,100 upcoming events and 10 visitors, the list took 1,681 ms (median) before and 3.4 ms after.
- **Booking did not change:** 2,379 and 2,417 requests per second for different events, 597 and 599 for one event that everybody wants.
  Those requests take turns on purpose. Event details and comments stayed within the variation between runs.

## One request at a time

10,000 events, 200,000 reservations, 300,000 tickets, 400,000 audit records. Both versions make the same number of database statements for a
list, whatever its length. One request for old purchases made the server use 5.6 GB of memory.

| List | Size before | Size after | Time before | Time after |
|---|---|---|---|---|
| Public events, no filter | 8.2 MB, 10,001 events | 20 KB, 24 events | 1,768 ms | 2.7 ms |
| Public events from today | 2.5 MB, 3,101 events | 20 KB, 24 events | 220 ms | 2.0 ms |
| Administrator: events | 10 MB | 51 KB | 3,211 ms | 3.3 ms |
| Administrator: reservations | 179 MB | 30 KB | 7,371 ms | 17 ms |
| Administrator: purchases | 256 MB | 32 KB | 11,670 ms | 26 ms |
| Administrator: accounts | 2.1 MB | 10 KB | 47 ms | 2.7 ms |
| Audit records (200 before, 50 after) | 68 KB | 17 KB | 19 ms | 1.4 ms |
| My reservations (23 records, all of them) | 16 KB | 16 KB | 9.2 ms | 1.8 ms |

**Reading everything** is still possible, in pages. All 3,101 upcoming events took 225 ms in one response before. Now they take 171 ms in 32 requests of up to 100
events, or 322 ms in 130 requests of 24. Over a real network, that many requests would take longer than one.

## What helped

Public lists with the same data, one request at a time:

| Version | 3,101 events from today | All 10,001 events |
|---|---|---|
| Before | 218 ms | 1,746 ms |
| Indexes only | 221 ms | 1,741 ms |
| One pass over the ticket counts only | 81 ms | 262 ms |
| All code changes, no indexes | 3.5 ms (24 events) | 3.6 ms (24 events) |
| Code and indexes | 2.7 ms (24 events) | 2.3 ms (24 events) |

- **Counting in one pass** is the improvement for the same amount of data. In a separate test of that step alone, 10,000 events went from 1,741 to 0.8 ms.
- **Pages** made the largest difference, by doing less.
- **Indexes** did nothing for complete lists. With pages, the database reads 27 blocks instead of 589 for a page of events, and 105 instead of 7,938 for the audit
  records. Their benefit grows with the data.

The indexes take 14 MB together at this size. Adding single rows was not measurably slower: about 66,000 audit records per
second with the index and 64,000 without, and 45,200 and 45,600 reservations. That difference is within the variation between runs.

## How it was measured

- Apple laptop with 12 cores and 24 GB of memory, macOS, Node.js 22.21, PostgreSQL 14.24. [k6](https://k6.io), Eventora and the database shared it,
  so they competed for the processor.
- Generated data with a fixed seed: 100, 1,000 and 10,000 events. Both versions got copies of the same data.
- Compiled code, five seconds of warm-up, then the measurement. The home page workload ran twice for each version, taking turns, and the final version once more
  after its last corrections. The table shows the first run before and the last run after.
- Memory, processor use and pauses were recorded every second inside the server process.
- After the runs, checks of every database found no overselling, no broken ticket limit, and no missing or double audit record.

**Limits:** one computer, no real network, no slow devices, and visitors who never pause. The longest run took one minute, so slow memory growth would not
show. In the mixed run the faster version also stored more data. These measurements were not repeated on PostgreSQL 16, the production version. The [k6 scripts](../k6/README.md) in this
repository are simpler than the ones used here.
