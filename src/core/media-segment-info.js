/*
 * Copyright (C) 2016 Bilibili. All Rights Reserved.
 *
 * @author zheng qian <xqq@xqq.im>
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

// Represents an media sample (audio / video)
export class SampleInfo {

    constructor(dts, pts, duration, originalDts, isSync) {
        this.dts = dts;
        this.pts = pts;
        this.duration = duration;
        this.originalDts = originalDts;
        this.isSyncPoint = isSync;
        this.fileposition = null;
    }

}

// Media Segment concept is defined in Media Source Extensions spec.
// Particularly in ISO BMFF format, an Media Segment contains a moof box followed by a mdat box.
export class MediaSegmentInfo {

    constructor() {
        this.beginDts = 0;
        this.endDts = 0;
        this.beginPts = 0;
        this.endPts = 0;
        this.originalBeginDts = 0;
        this.originalEndDts = 0;
        this.syncPoints = [];     // SampleInfo[n], for video IDR frames only
        this.firstSample = null;  // SampleInfo
        this.lastSample = null;   // SampleInfo
    }

    appendSyncPoint(sampleInfo) {  // also called Random Access Point
        sampleInfo.isSyncPoint = true;
        this.syncPoints.push(sampleInfo);
    }

}

// Ordered list for recording video IDR frames, sorted by originalDts
export class IDRSampleList {

    constructor() {
        this._list = [];
    }

    clear() {
        this._list = [];
    }

    appendArray(syncPoints) {
        let list = this._list;

        if (syncPoints.length === 0) {
            return;
        }

        if (list.length > 0 && syncPoints[0].originalDts < list[list.length - 1].originalDts) {
            this.clear();
        }

        Array.prototype.push.apply(list, syncPoints);
    }

    getLastSyncPointBeforeDts(dts) {
        if (this._list.length == 0) {
            return null;
        }

        let list = this._list;
        let idx = 0;
        let last = list.length - 1;
        let mid = 0;
        let lbound = 0;
        let ubound = last;

        if (dts < list[0].dts) {
            idx = 0;
            lbound = ubound + 1;
        }

        while (lbound <= ubound) {
            mid = lbound + Math.floor((ubound - lbound) / 2);
            if (mid === last || (dts >= list[mid].dts && dts < list[mid + 1].dts)) {
                idx = mid;
                break;
            } else if (list[mid].dts < dts) {
                lbound = mid + 1;
            } else {
                ubound = mid - 1;
            }
        }
        return this._list[idx];
    }

}

/**
 * Data structure for recording information of media segments in a single track.
 *
 * When `isLive = true`, the list can grow without bound unless you supply
 * `maxSegments` and/or `windowSeconds` to cap its size.  As long as *at least
 * one* of the two constraints is exceeded, old segments are trimmed from the
 * front of the list on every `append()` call.  If neither parameter is
 * provided the original unlimited behaviour is preserved.
 *
 * @example <caption>Live stream – keep at most 30 segments</caption>
 * const list = new MediaSegmentInfoList('video', 30);
 *
 * @example <caption>Live stream – keep at most 60 s of history</caption>
 * const list = new MediaSegmentInfoList('video', undefined, 60);
 *
 * @example <caption>Live stream – both constraints active</caption>
 * const list = new MediaSegmentInfoList('video', 30, 60);
 */
export class MediaSegmentInfoList {

    /**
     * @param {string} type          - Track type, either `'audio'` or `'video'`.
     * @param {number} [maxSegments] - Maximum number of segments to retain in the
     *   list.  Old segments are removed from the front whenever the list exceeds
     *   this count.  Omit (or pass `undefined`) to disable the count limit.
     *   A typical value for live streams is `30`.
     * @param {number} [windowSeconds] - Maximum look-back window in **seconds**.
     *   Segments whose `lastSample.dts` falls earlier than
     *   `latestDts − windowSeconds * 1000` are removed.  Omit (or pass
     *   `undefined`) to disable the time-window limit (default: off).
     */
    constructor(type, maxSegments, windowSeconds) {
        this._type = type;
        this._list = [];
        this._lastAppendLocation = -1;  // cached last insert location

        /**
         * Maximum number of segments kept in `_list`.
         * `undefined` means no count-based limit.
         * @type {number|undefined}
         */
        this._maxSegments = (typeof maxSegments === 'number' && maxSegments > 0)
            ? maxSegments
            : undefined;

        /**
         * Maximum look-back window converted to milliseconds.
         * `undefined` means no time-based limit.
         * @type {number|undefined}
         */
        this._windowMs = (typeof windowSeconds === 'number' && windowSeconds > 0)
            ? windowSeconds * 1000
            : undefined;
    }

    get type() {
        return this._type;
    }

    get length() {
        return this._list.length;
    }

    isEmpty() {
        return this._list.length === 0;
    }

    clear() {
        this._list = [];
        this._lastAppendLocation = -1;
    }

    _searchNearestSegmentBefore(originalBeginDts) {
        let list = this._list;
        if (list.length === 0) {
            return -2;
        }
        let last = list.length - 1;
        let mid = 0;
        let lbound = 0;
        let ubound = last;

        let idx = 0;

        if (originalBeginDts < list[0].originalBeginDts) {
            idx = -1;
            return idx;
        }

        while (lbound <= ubound) {
            mid = lbound + Math.floor((ubound - lbound) / 2);
            if (mid === last || (originalBeginDts > list[mid].lastSample.originalDts &&
                                (originalBeginDts < list[mid + 1].originalBeginDts))) {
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
            insertIdx = lastAppendIdx + 1;  // use cached location idx
        } else {
            if (list.length > 0) {
                insertIdx = this._searchNearestSegmentBefore(msi.originalBeginDts) + 1;
            }
        }

        this._lastAppendLocation = insertIdx;
        this._list.splice(insertIdx, 0, msi);

        // Trim old segments to honour maxSegments / windowSeconds constraints.
        // Only runs when at least one constraint has been configured.
        this._trimOldSegments();
    }

    /**
     * Remove segments from the **front** of the list until both active
     * constraints are satisfied:
     *   - `_list.length <= _maxSegments`  (when `_maxSegments` is set)
     *   - oldest `lastSample.dts >= latestDts - _windowMs`  (when `_windowMs` is set)
     *
     * If neither `_maxSegments` nor `_windowMs` is configured this method is a
     * no-op, preserving the original unlimited behaviour.
     *
     * @private
     */
    _trimOldSegments() {
        let list = this._list;

        // Nothing to do when no constraints are active.
        if (this._maxSegments === undefined && this._windowMs === undefined) {
            return;
        }

        if (list.length === 0) {
            return;
        }

        // Derive the reference dts from the most-recently-appended segment.
        let latestSample = list[list.length - 1].lastSample;
        let latestDts = latestSample ? latestSample.dts : 0;

        // Remove segments from the front as long as any constraint is violated.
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

            if (!remove) {
                break;
            }

            list.shift();

            // Keep _lastAppendLocation in sync with the shifted index.
            if (this._lastAppendLocation > 0) {
                this._lastAppendLocation--;
            } else {
                this._lastAppendLocation = -1;
            }
        }
    }

    getLastSegmentBefore(originalBeginDts) {
        let idx = this._searchNearestSegmentBefore(originalBeginDts);
        if (idx >= 0) {
            return this._list[idx];
        } else {  // -1
            return null;
        }
    }

    getLastSampleBefore(originalBeginDts) {
        let segment = this.getLastSegmentBefore(originalBeginDts);
        if (segment != null) {
            return segment.lastSample;
        } else {
            return null;
        }
    }

    getLastSyncPointBefore(originalBeginDts) {
        let segmentIdx = this._searchNearestSegmentBefore(originalBeginDts);
        let syncPoints = this._list[segmentIdx].syncPoints;
        while (syncPoints.length === 0 && segmentIdx > 0) {
            segmentIdx--;
            syncPoints = this._list[segmentIdx].syncPoints;
        }
        if (syncPoints.length > 0) {
            return syncPoints[syncPoints.length - 1];
        } else {
            return null;
        }
    }

}