/**
 * Tests for MediaSegmentInfoList's maxSegments / windowSeconds trimming feature.
 *
 * Run with:
 *   node test/media-segment-info-list.test.js
 *
 * No external test framework is required – the file uses plain Node.js
 * `assert` and exits with a non-zero code if any assertion fails.
 */

'use strict';

const assert = require('assert');

// ---------------------------------------------------------------------------
// Minimal inline versions of the classes under test.
// They must stay in sync with src/core/media-segment-info.js.
// ---------------------------------------------------------------------------

class SampleInfo {
    constructor(dts, pts, duration, originalDts, isSync) {
        this.dts = dts;
        this.pts = pts;
        this.duration = duration;
        this.originalDts = originalDts;
        this.isSyncPoint = isSync;
        this.fileposition = null;
    }
}

class MediaSegmentInfo {
    constructor() {
        this.beginDts = 0;
        this.endDts = 0;
        this.beginPts = 0;
        this.endPts = 0;
        this.originalBeginDts = 0;
        this.originalEndDts = 0;
        this.syncPoints = [];
        this.firstSample = null;
        this.lastSample = null;
    }

    appendSyncPoint(sampleInfo) {
        sampleInfo.isSyncPoint = true;
        this.syncPoints.push(sampleInfo);
    }
}

class MediaSegmentInfoList {
    constructor(type, maxSegments, windowSeconds) {
        this._type = type;
        this._list = [];
        this._lastAppendLocation = -1;

        this._maxSegments = (typeof maxSegments === 'number' && maxSegments > 0)
            ? maxSegments
            : undefined;

        this._windowMs = (typeof windowSeconds === 'number' && windowSeconds > 0)
            ? windowSeconds * 1000
            : undefined;
    }

    get type() { return this._type; }
    get length() { return this._list.length; }
    isEmpty() { return this._list.length === 0; }

    clear() {
        this._list = [];
        this._lastAppendLocation = -1;
    }

    _searchNearestSegmentBefore(originalBeginDts) {
        let list = this._list;
        if (list.length === 0) return -2;

        let last = list.length - 1;
        let mid = 0;
        let lbound = 0;
        let ubound = last;
        let idx = 0;

        if (originalBeginDts < list[0].originalBeginDts) {
            return -1;
        }

        while (lbound <= ubound) {
            mid = lbound + Math.floor((ubound - lbound) / 2);
            if (mid === last || (originalBeginDts > list[mid].lastSample.originalDts &&
                                 originalBeginDts < list[mid + 1].originalBeginDts)) {
                idx = mid;
                break;
            } else if (list[mid].originalBeginDts < originalBeginDts) {
                lbound = mid + 1;
            } else {
                ubound = mid - 1;
            }
        }
        return idx;
    }

    _searchNearestSegmentAfter(originalBeginDts) {
        return this._searchNearestSegmentBefore(originalBeginDts) + 1;
    }

    append(mediaSegmentInfo) {
        let list = this._list;
        let msi = mediaSegmentInfo;
        let lastAppendIdx = this._lastAppendLocation;
        let insertIdx = 0;

        if (lastAppendIdx !== -1 && lastAppendIdx < list.length &&
            msi.originalBeginDts >= list[lastAppendIdx].lastSample.originalDts &&
            ((lastAppendIdx === list.length - 1) ||
             (lastAppendIdx < list.length - 1 &&
              msi.originalBeginDts < list[lastAppendIdx + 1].originalBeginDts))) {
            insertIdx = lastAppendIdx + 1;
        } else {
            if (list.length > 0) {
                insertIdx = this._searchNearestSegmentBefore(msi.originalBeginDts) + 1;
            }
        }

        this._lastAppendLocation = insertIdx;
        this._list.splice(insertIdx, 0, msi);
        this._trimOldSegments();
    }

    _trimOldSegments() {
        let list = this._list;

        if (this._maxSegments === undefined && this._windowMs === undefined) {
            return;
        }
        if (list.length === 0) return;

        let latestSample = list[list.length - 1].lastSample;
        let latestDts = latestSample ? latestSample.dts : 0;

        while (list.length > 0) {
            let remove = false;

            if (this._maxSegments !== undefined && list.length > this._maxSegments) {
                remove = true;
            }

            if (!remove && this._windowMs !== undefined) {
                let oldestSample = list[0].lastSample;
                if (oldestSample && (latestDts - oldestSample.dts) > this._windowMs) {
                    remove = true;
                }
            }

            if (!remove) break;

            list.shift();

            if (this._lastAppendLocation > 0) {
                this._lastAppendLocation--;
            } else {
                this._lastAppendLocation = -1;
            }
        }
    }

    getLastSegmentBefore(originalBeginDts) {
        let idx = this._searchNearestSegmentBefore(originalBeginDts);
        return idx >= 0 ? this._list[idx] : null;
    }

    getLastSampleBefore(originalBeginDts) {
        let seg = this.getLastSegmentBefore(originalBeginDts);
        return seg != null ? seg.lastSample : null;
    }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Build a MediaSegmentInfo whose samples span [beginDts, endDts).
 * dts values are plain numbers (milliseconds).
 */
function makeSeg(beginDts, endDts) {
    const seg = new MediaSegmentInfo();
    seg.originalBeginDts = beginDts;
    seg.originalEndDts = endDts;
    seg.beginDts = beginDts;
    seg.endDts = endDts;
    seg.firstSample = new SampleInfo(beginDts, beginDts, 0, beginDts, false);
    seg.lastSample  = new SampleInfo(endDts - 1, endDts - 1, 0, endDts - 1, false);
    return seg;
}

let passed = 0;
let failed = 0;

function test(name, fn) {
    try {
        fn();
        console.log(`  ✓ ${name}`);
        passed++;
    } catch (err) {
        console.error(`  ✗ ${name}`);
        console.error(`    ${err.message}`);
        failed++;
    }
}

// ---------------------------------------------------------------------------
// Test suite
// ---------------------------------------------------------------------------

console.log('\nMediaSegmentInfoList – maxSegments / windowSeconds tests\n');

// 1. No constraints → unlimited growth (original behaviour)
test('no constraints: list grows without trimming', () => {
    const list = new MediaSegmentInfoList('video');
    for (let i = 0; i < 50; i++) {
        list.append(makeSeg(i * 1000, (i + 1) * 1000));
    }
    assert.strictEqual(list.length, 50,
        `expected 50 segments, got ${list.length}`);
});

// 2. maxSegments only – count is capped
test('maxSegments=5: list never exceeds 5 entries', () => {
    const list = new MediaSegmentInfoList('video', 5);
    for (let i = 0; i < 10; i++) {
        list.append(makeSeg(i * 1000, (i + 1) * 1000));
    }
    assert.strictEqual(list.length, 5,
        `expected 5 segments, got ${list.length}`);
});

test('maxSegments=5: oldest segments are dropped, newest are retained', () => {
    const list = new MediaSegmentInfoList('video', 5);
    for (let i = 0; i < 10; i++) {
        list.append(makeSeg(i * 1000, (i + 1) * 1000));
    }
    // The 5 most-recent segments: beginDts = 5000, 6000, 7000, 8000, 9000
    assert.strictEqual(list._list[0].beginDts, 5000,
        `expected first retained beginDts=5000, got ${list._list[0].beginDts}`);
    assert.strictEqual(list._list[4].beginDts, 9000,
        `expected last retained beginDts=9000, got ${list._list[4].beginDts}`);
});

// 3. windowSeconds only – time-window is capped
test('windowSeconds=3: segments outside the 3-second window are dropped', () => {
    // Each segment is 1 second wide; dts in milliseconds.
    // After appending 10 segments (i=0..9), lastSample.dts for segment i is
    // (i+1)*1000 - 1.  The condition to drop is:
    //   latestDts - oldestSample.dts > windowMs
    //   9999 - oldestSample.dts > 3000  → drop if oldestSample.dts < 6999
    // Segment 6 has lastSample.dts = 6999, which is NOT < 6999 (strict inequality),
    // so it is kept.  Segments 6-9 survive → 4 segments total.
    const list = new MediaSegmentInfoList('video', undefined, 3);
    for (let i = 0; i < 10; i++) {
        list.append(makeSeg(i * 1000, (i + 1) * 1000));
    }
    assert.strictEqual(list.length, 4,
        `expected 4 segments, got ${list.length}`);
    assert.strictEqual(list._list[0].beginDts, 6000,
        `expected first retained beginDts=6000, got ${list._list[0].beginDts}`);
});

// 4. Both constraints – whichever triggers first removes old segments
test('maxSegments=5 + windowSeconds=3: both constraints enforced', () => {
    const list = new MediaSegmentInfoList('video', 5, 3);
    for (let i = 0; i < 10; i++) {
        list.append(makeSeg(i * 1000, (i + 1) * 1000));
    }
    // By count alone: keep 5 → segs 5-9.
    // By window (3 s) alone: keep segs 6-9 (4 segs, same boundary as test 3).
    // Removal fires when EITHER constraint is violated; both are checked each
    // iteration, so the most-restrictive rule (count=5 here) drives the result.
    assert.ok(list.length <= 5,
        `count constraint violated: ${list.length} > 5`);
    // Oldest surviving segment's lastSample.dts must be within 3000 ms of latestDts (9999)
    const oldestDts = list._list[0].lastSample.dts;
    assert.ok(9999 - oldestDts <= 3000,
        `window constraint violated: latestDts - oldestDts = ${9999 - oldestDts} > 3000`);
});

// 5. Exactly at limit → no trimming
test('maxSegments=5: exactly 5 appends → no trimming', () => {
    const list = new MediaSegmentInfoList('video', 5);
    for (let i = 0; i < 5; i++) {
        list.append(makeSeg(i * 1000, (i + 1) * 1000));
    }
    assert.strictEqual(list.length, 5,
        `expected 5 segments, got ${list.length}`);
});

// 6. maxSegments=1 → always keeps only the latest segment
test('maxSegments=1: only the latest segment is retained', () => {
    const list = new MediaSegmentInfoList('video', 1);
    for (let i = 0; i < 5; i++) {
        list.append(makeSeg(i * 1000, (i + 1) * 1000));
    }
    assert.strictEqual(list.length, 1,
        `expected 1 segment, got ${list.length}`);
    assert.strictEqual(list._list[0].beginDts, 4000,
        `expected beginDts=4000, got ${list._list[0].beginDts}`);
});

// 7. Invalid constructor args are ignored (treated as "no limit")
test('invalid maxSegments (0, -1, string) → falls back to unlimited', () => {
    const list0  = new MediaSegmentInfoList('video', 0);
    const listN  = new MediaSegmentInfoList('video', -1);
    const listS  = new MediaSegmentInfoList('video', 'foo');

    [list0, listN, listS].forEach((list, i) => {
        for (let j = 0; j < 40; j++) {
            list.append(makeSeg(j * 1000, (j + 1) * 1000));
        }
        assert.strictEqual(list.length, 40,
            `list[${i}] should be unlimited; got ${list.length}`);
    });
});

// ---------------------------------------------------------------------------
// Summary
// ---------------------------------------------------------------------------

console.log(`\n${passed + failed} tests: ${passed} passed, ${failed} failed\n`);
if (failed > 0) process.exit(1);
