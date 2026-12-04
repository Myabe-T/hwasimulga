'use client';

import { useState, useRef } from 'react';

// Compute 64-bit perceptual difference hash (dHash) + pixel variance in browser canvas
async function computeThumbVisualSignature(dataUrl) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const w = 9;
        const h = 8;
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(img, 0, 0, w, h);
        const data = ctx.getImageData(0, 0, w, h).data;

        const gray = new Float32Array(w * h);
        let sum = 0;
        for (let i = 0; i < w * h; i++) {
          const idx = i * 4;
          const lum = 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
          gray[i] = lum;
          sum += lum;
        }
        const mean = sum / (w * h);
        let variance = 0;
        for (let i = 0; i < gray.length; i++) {
          const d = gray[i] - mean;
          variance += d * d;
        }
        variance /= gray.length;

        // 64-bit dHash stored as two 32-bit unsigned ints [hi, lo]
        let hi = 0;
        let lo = 0;
        let bit = 0;
        for (let y = 0; y < h; y++) {
          for (let x = 0; x < w - 1; x++) {
            const left = gray[y * w + x];
            const right = gray[y * w + x + 1];
            if (left > right) {
              if (bit < 32) hi |= (1 << bit);
              else lo |= (1 << (bit - 32));
            }
            bit++;
          }
        }
        resolve({ hi: hi >>> 0, lo: lo >>> 0, variance, isFlat: variance < 28 });
      } catch {
        resolve({ hi: 0, lo: 0, variance: 0, isFlat: true });
      }
    };
    img.onerror = () => resolve({ hi: 0, lo: 0, variance: 0, isFlat: true });
    img.src = dataUrl;
  });
}

function popcount32(x) {
  x = x - ((x >>> 1) & 0x55555555);
  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
  return (((x + (x >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
}

function hammingDistance64(a, b) {
  return popcount32((a.hi ^ b.hi) >>> 0) + popcount32((a.lo ^ b.lo) >>> 0);
}

function formatDuration(secs) {
  if (!secs || isNaN(secs) || !isFinite(secs)) return '—';
  const s = Math.floor(secs);
  const m = Math.floor(s / 60);
  const rem = s % 60;
  if (m >= 60) {
    const hr = Math.floor(m / 60);
    return `${hr}:${String(m % 60).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  }
  return `${m}:${String(rem).padStart(2, '0')}`;
}

function probeVideoDuration(id) {
  return new Promise((resolve) => {
    const v = document.createElement('video');
    v.preload = 'metadata';
    v.muted = true;
    let settled = false;
    const finish = (dur) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        v.removeAttribute('src');
        v.load();
      } catch {}
      resolve(dur);
    };
    const timer = setTimeout(() => finish(null), 9000);
    v.onloadedmetadata = () => finish(isFinite(v.duration) && v.duration > 0 ? v.duration : null);
    v.onerror = () => finish(null);
    v.src = `/api/hwasi/preview/${id}`;
  });
}

export default function DuplicateFinderTab({ styles, onPreviewVideo, onDeleted, flash }) {
  const [scanning, setScanning] = useState(false);
  const [scanProgress, setScanProgress] = useState({ done: 0, total: 0, stage: '' });
  const [matchMode, setMatchMode] = useState('visual92'); // exact | visual95 | visual92
  const [groups, setGroups] = useState([]);
  const [flatIds, setFlatIds] = useState([]);
  const [titlesMap, setTitlesMap] = useState({});
  const [curatedMap, setCuratedMap] = useState({});
  const [selectedToDelete, setSelectedToDelete] = useState(new Set());
  const [durations, setDurations] = useState({}); // { id: seconds | null }
  const [probingDurations, setProbingDurations] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [dismissedGroups, setDismissedGroups] = useState(new Set());
  const stopRef = useRef(false);

  async function runDuplicateScan() {
    stopRef.current = false;
    setScanning(true);
    setGroups([]);
    setFlatIds([]);
    setSelectedToDelete(new Set());
    setScanProgress({ done: 0, total: 0, stage: 'Loading active thumbnail index...' });

    try {
      const idxRes = await fetch('/api/hwasi/duplicates');
      const idxData = await idxRes.json();
      if (!idxRes.ok || !idxData.ok) {
        throw new Error(idxData.error || 'Failed to load thumbnail index');
      }

      const activeIds = idxData.activeIds || [];
      setTitlesMap(idxData.titles || {});
      setCuratedMap(idxData.curated || {});

      if (activeIds.length === 0) {
        setScanning(false);
        setScanProgress({ done: 0, total: 0, stage: 'No thumbnails stored yet.' });
        return;
      }

      setScanProgress({ done: 0, total: activeIds.length, stage: 'Downloading & hashing thumbnails...' });
      const records = [];
      const BATCH = 50;

      for (let i = 0; i < activeIds.length; i += BATCH) {
        if (stopRef.current) break;
        const batchIds = activeIds.slice(i, i + BATCH);
        const batchRes = await fetch('/api/hwasi/duplicates', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ids: batchIds }),
        });
        const batchData = await batchRes.json();
        const items = batchData.items || [];

        const signedItems = await Promise.all(
          items.map(async (item) => {
            const sig = await computeThumbVisualSignature(item.dataUrl);
            return { ...item, ...sig };
          })
        );
        records.push(...signedItems);
        setScanProgress({
          done: Math.min(activeIds.length, i + BATCH),
          total: activeIds.length,
          stage: `Analyzed ${Math.min(activeIds.length, i + BATCH)}/${activeIds.length} thumbnails...`,
        });
      }

      if (stopRef.current) {
        setScanning(false);
        return;
      }

      setScanProgress({ done: records.length, total: records.length, stage: 'Clustering exact & visual duplicates...' });

      const blackFrames = records.filter((r) => r.isFlat).map((r) => r.id);
      setFlatIds(blackFrames);

      const validRecords = records.filter((r) => !r.isFlat);
      const maxHamming = matchMode === 'exact' ? -1 : matchMode === 'visual95' ? 3 : 5;

      // Union-Find clustering
      const parent = validRecords.map((_, idx) => idx);
      const find = (x) => {
        while (parent[x] !== x) {
          parent[x] = parent[parent[x]];
          x = parent[x];
        }
        return x;
      };
      const union = (a, b) => {
        const ra = find(a);
        const rb = find(b);
        if (ra !== rb) parent[rb] = ra;
      };

      // 1. Exact Base64 Hash pass (O(n))
      const byExact = new Map();
      validRecords.forEach((rec, idx) => {
        const prev = byExact.get(rec.exactHash);
        if (prev !== undefined) union(prev, idx);
        else byExact.set(rec.exactHash, idx);
      });

      // 2. Perceptual dHash pass (if visual matching enabled)
      if (maxHamming >= 0) {
        for (let i = 0; i < validRecords.length; i++) {
          for (let j = i + 1; j < validRecords.length; j++) {
            if (find(i) === find(j)) continue;
            const dist = hammingDistance64(validRecords[i], validRecords[j]);
            if (dist <= maxHamming) {
              union(i, j);
            }
          }
        }
      }

      // Build clusters of size >= 2
      const clusterMap = new Map();
      validRecords.forEach((rec, idx) => {
        const root = find(idx);
        if (!clusterMap.has(root)) clusterMap.set(root, []);
        clusterMap.get(root).push(rec);
      });

      const foundGroups = [];
      let gIdx = 0;
      for (const members of clusterMap.values()) {
        if (members.length < 2) continue;
        members.sort((a, b) => a.id - b.id);
        const exactMatchCount = new Set(members.map((m) => m.exactHash)).size;
        const isAllExact = exactMatchCount === 1;
        let minDist = 64;
        for (let i = 0; i < members.length; i++) {
          for (let j = i + 1; j < members.length; j++) {
            const d = hammingDistance64(members[i], members[j]);
            if (d < minDist) minDist = d;
          }
        }
        const similarityPct = isAllExact ? 100 : Math.round(((64 - minDist) / 64) * 100);
        const hasCrossCdn = members.some((m) => m.id < 10000) && members.some((m) => m.id >= 10000);
        foundGroups.push({
          key: `grp_${gIdx++}_${members.map((m) => m.id).join('_')}`,
          members,
          isAllExact,
          similarityPct,
          hasCrossCdn,
        });
      }

      // Sort exact & cross-CDN groups first
      foundGroups.sort((a, b) => (b.isAllExact ? 1 : 0) - (a.isAllExact ? 1 : 0) || b.similarityPct - a.similarityPct);
      setGroups(foundGroups);
      setScanProgress({
        done: activeIds.length,
        total: activeIds.length,
        stage: `Scan complete! Found ${foundGroups.length} duplicate group(s).`,
      });
    } catch (e) {
      flash?.(`❌ Duplicate scan error: ${e.message}`, 'err');
      setScanProgress({ done: 0, total: 0, stage: `Error: ${e.message}` });
    } finally {
      setScanning(false);
    }
  }

  async function probeAllCandidateDurations() {
    const visibleGroups = groups.filter((g) => !dismissedGroups.has(g.key));
    const candidateIds = Array.from(new Set(visibleGroups.flatMap((g) => g.members.map((m) => m.id))));
    const pending = candidateIds.filter((id) => durations[id] === undefined);
    if (pending.length === 0) return;

    setProbingDurations(true);
    let cursor = 0;
    const workers = Array.from({ length: 4 }, async () => {
      while (cursor < pending.length) {
        const id = pending[cursor++];
        const dur = await probeVideoDuration(id);
        setDurations((prev) => ({ ...prev, [id]: dur }));
      }
    });
    await Promise.all(workers);
    setProbingDurations(false);
    flash?.('✅ Video durations probed for all duplicate candidates!');
  }

  // Pick 1 best copy to KEEP in a group based on curation, title, CDN, ID
  function pickBestCopyToKeep(members) {
    const curatedSet = new Set([
      ...(curatedMap?.instaviral || []).map(Number),
      ...(curatedMap?.trending || []).map(Number),
      ...(curatedMap?.popular || []).map(Number),
      ...(curatedMap?.premium || []).map(Number),
    ]);
    const scored = members.map((m) => {
      let score = 0;
      if (curatedSet.has(m.id)) score += 100;
      if (titlesMap[String(m.id)]) score += 20;
      if (m.id < 10000) score += 10; // Prefer DesiMMS primary CDN
      return { id: m.id, score };
    });
    scored.sort((a, b) => b.score - a.score || a.id - b.id);
    return scored[0].id;
  }

  function smartSelectDuplicates(mode = 'smart') {
    const next = new Set();
    for (const grp of groups) {
      if (dismissedGroups.has(grp.key)) continue;
      let keepId = pickBestCopyToKeep(grp.members);
      if (mode === 'keep_oldest') {
        keepId = Math.min(...grp.members.map((m) => m.id));
      } else if (mode === 'keep_desimms') {
        const desi = grp.members.filter((m) => m.id < 10000).map((m) => m.id);
        keepId = desi.length > 0 ? Math.min(...desi) : Math.min(...grp.members.map((m) => m.id));
      }
      for (const m of grp.members) {
        if (m.id !== keepId) next.add(m.id);
      }
    }
    setSelectedToDelete(next);
    flash?.(`🧠 Smart selected ${next.size} duplicate copy/copies for deletion (1 original kept per group).`);
  }

  async function deleteSelectedDuplicates() {
    const ids = Array.from(selectedToDelete);
    if (ids.length === 0) return;
    if (!confirm(`Delete ${ids.length} duplicate video(s)?\n\nThey will be hidden from users and logged in the Deleted Audit tab (you can restore them anytime).`)) {
      return;
    }

    setDeleting(true);
    let okCount = 0;
    const deletedNow = new Set();

    for (const id of ids) {
      try {
        const res = await fetch(`/api/hwasi/video/${id}`, {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ reason: 'duplicate' }),
        });
        if (res.ok) {
          okCount++;
          deletedNow.add(id);
        }
      } catch {}
    }

    // Remove deleted items from local groups cleanly
    setGroups((prev) =>
      prev
        .map((g) => ({ ...g, members: g.members.filter((m) => !deletedNow.has(m.id)) }))
        .filter((g) => g.members.length >= 2)
    );
    setSelectedToDelete(new Set());
    setDeleting(false);
    flash?.(`🗑 Deleted ${okCount}/${ids.length} duplicate video(s)!`);
    onDeleted?.();
  }

  const visibleGroups = groups.filter((g) => !dismissedGroups.has(g.key));
  const totalDupCopies = visibleGroups.reduce((acc, g) => acc + Math.max(0, g.members.length - 1), 0);

  return (
    <div className={styles.fadeIn}>
      <div className={styles.card} style={{ marginBottom: 20 }}>
        <div className={styles.cardHeader}>
          <span style={{ fontSize: 24 }}>🧬</span>
          <div style={{ flex: 1 }}>
            <h3 className={styles.cardTitle}>Duplicate Video Detector &amp; Smart Cleaner</h3>
            <p className={styles.cardSub}>
              Compares every video&apos;s stored Base64 thumbnail + 64-bit visual fingerprint across DesiMMS &amp; HindiBF CDNs, plus optional duration verification.
            </p>
          </div>
        </div>

        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center', marginBottom: 16 }}>
          <div style={{ minWidth: 240 }}>
            <label className={styles.fieldLabel}>Detection Sensitivity</label>
            <select
              className="input"
              value={matchMode}
              disabled={scanning}
              onChange={(e) => setMatchMode(e.target.value)}
            >
              <option value="visual92">Smart Visual + Exact Match (Recommended, ≥92%)</option>
              <option value="visual95">Strict Visual + Exact Match (≥95%)</option>
              <option value="exact">Exact Base64 String Hash Only (100%)</option>
            </select>
          </div>

          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 18 }}>
            {!scanning ? (
              <button className="btn btn-primary" onClick={runDuplicateScan}>
                🔍 Scan All Thumbnails
              </button>
            ) : (
              <button className="btn btn-ghost" onClick={() => { stopRef.current = true; }}>
                ⏹ Stop Scan
              </button>
            )}

            {visibleGroups.length > 0 && (
              <>
                <button
                  className="btn btn-ghost"
                  disabled={probingDurations || scanning}
                  onClick={probeAllCandidateDurations}
                >
                  {probingDurations ? '⏳ Checking Durations...' : '⏱ Verify Video Durations'}
                </button>
                <button className="btn btn-ghost" onClick={() => smartSelectDuplicates('smart')}>
                  🧠 Smart Select Duplicates ({totalDupCopies})
                </button>
                <button className="btn btn-ghost" onClick={() => smartSelectDuplicates('keep_desimms')}>
                  🌐 Prefer DesiMMS Copy
                </button>
              </>
            )}
          </div>
        </div>

        {scanProgress.total > 0 && (
          <div style={{ marginTop: 12 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, color: 'var(--text3)', marginBottom: 6 }}>
              <span>{scanProgress.stage}</span>
              <span>{scanProgress.done}/{scanProgress.total} ({Math.round((scanProgress.done / Math.max(1, scanProgress.total)) * 100)}%)</span>
            </div>
            <div style={{ height: 8, background: 'rgba(255,255,255,.06)', borderRadius: 4, overflow: 'hidden' }}>
              <div
                style={{
                  height: '100%',
                  width: `${Math.round((scanProgress.done / Math.max(1, scanProgress.total)) * 100)}%`,
                  background: 'linear-gradient(90deg, #7c3aed, #ec4899)',
                  transition: 'width .25s',
                }}
              />
            </div>
          </div>
        )}

        {flatIds.length > 0 && (
          <div style={{ marginTop: 14, padding: '10px 14px', borderRadius: 10, background: 'rgba(245,158,11,.1)', border: '1px solid rgba(245,158,11,.28)', fontSize: 12.5, color: '#fbbf24' }}>
            ⚠️ Excluded <strong>{flatIds.length}</strong> near-black/blank thumbnails from duplicate matching (IDs: {flatIds.slice(0, 12).map((id) => `#${id}`).join(', ')}{flatIds.length > 12 ? '…' : ''}). You can re-generate those in the Thumbnails tab.
          </div>
        )}
      </div>

      {/* Floating Bulk Action Bar */}
      {selectedToDelete.size > 0 && (
        <div
          style={{
            position: 'sticky',
            top: 12,
            zIndex: 40,
            display: 'flex',
            alignItems: 'center',
            gap: 12,
            flexWrap: 'wrap',
            padding: '12px 18px',
            marginBottom: 18,
            borderRadius: 14,
            background: 'rgba(30, 10, 45, 0.96)',
            border: '1px solid rgba(239, 68, 68, 0.5)',
            boxShadow: '0 12px 35px rgba(0,0,0,.6)',
            backdropFilter: 'blur(12px)',
          }}
        >
          <span style={{ fontWeight: 800, color: '#f87171', fontSize: 14 }}>
            🗑 {selectedToDelete.size} duplicate video(s) selected for deletion
          </span>
          <div style={{ marginLeft: 'auto', display: 'flex', gap: 10 }}>
            <button className="btn btn-ghost btn-sm" onClick={() => setSelectedToDelete(new Set())}>
              Clear Selection
            </button>
            <button
              className="btn btn-primary"
              style={{ background: 'linear-gradient(135deg, #ef4444, #b91c1c)' }}
              disabled={deleting}
              onClick={deleteSelectedDuplicates}
            >
              {deleting ? 'Deleting...' : `🗑 Delete ${selectedToDelete.size} Selected`}
            </button>
          </div>
        </div>
      )}

      {/* Duplicate Groups */}
      {visibleGroups.length === 0 && !scanning ? (
        <div className={styles.card} style={{ textAlign: 'center', padding: '44px 20px', color: 'var(--text3)' }}>
          <div style={{ fontSize: 42, marginBottom: 10 }}>✨</div>
          <div style={{ fontSize: 15, fontWeight: 700, color: 'var(--text2)', marginBottom: 4 }}>
            {scanProgress.total > 0 ? 'No duplicates detected!' : 'Ready to scan your video library'}
          </div>
          <div style={{ fontSize: 13 }}>
            Click &ldquo;🔍 Scan All Thumbnails&rdquo; above to detect duplicate videos within or across CDNs.
          </div>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          {visibleGroups.map((grp, gIndex) => {
            const bestKeepId = pickBestCopyToKeep(grp.members);
            const probedList = grp.members.map((m) => durations[m.id]).filter((d) => typeof d === 'number' && d > 0);
            const hasDurationMatch =
              probedList.length >= 2 &&
              Math.max(...probedList) - Math.min(...probedList) <= 2.5;

            return (
              <div
                key={grp.key}
                className={styles.card}
                style={{
                  border: hasDurationMatch
                    ? '1px solid rgba(34, 197, 94, 0.45)'
                    : grp.isAllExact
                    ? '1px solid rgba(236, 72, 153, 0.4)'
                    : '1px solid rgba(255, 255, 255, 0.1)',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 14 }}>
                  <span style={{ fontWeight: 800, fontSize: 14, color: '#fff' }}>
                    Group #{gIndex + 1} · {grp.members.length} Copies
                  </span>
                  <span
                    style={{
                      padding: '3px 10px',
                      borderRadius: 100,
                      fontSize: 11,
                      fontWeight: 700,
                      background: grp.isAllExact ? 'rgba(236,72,153,.18)' : 'rgba(139,92,246,.18)',
                      color: grp.isAllExact ? '#f472b6' : '#c4b5fd',
                    }}
                  >
                    {grp.isAllExact ? '💯 Exact Base64 Match' : `👁 ${grp.similarityPct}% Visual Match`}
                  </span>
                  {grp.hasCrossCdn && (
                    <span style={{ padding: '3px 10px', borderRadius: 100, fontSize: 11, fontWeight: 700, background: 'rgba(59,130,246,.18)', color: '#60a5fa' }}>
                      🌐 Cross-CDN (DesiMMS ↔ HindiBF)
                    </span>
                  )}
                  {hasDurationMatch && (
                    <span style={{ padding: '3px 10px', borderRadius: 100, fontSize: 11, fontWeight: 700, background: 'rgba(34,197,94,.2)', color: '#4ade80' }}>
                      ⏱ Duration Confirmed Match
                    </span>
                  )}
                  <button
                    className="btn btn-ghost btn-sm"
                    style={{ marginLeft: 'auto', fontSize: 11 }}
                    onClick={() => {
                      setDismissedGroups((prev) => new Set([...prev, grp.key]));
                      setSelectedToDelete((prev) => {
                        const next = new Set(prev);
                        grp.members.forEach((m) => next.delete(m.id));
                        return next;
                      });
                    }}
                  >
                    ✓ Not Duplicate (Dismiss)
                  </button>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 12 }}>
                  {grp.members.map((m) => {
                    const isChecked = selectedToDelete.has(m.id);
                    const isRecommendedKeep = m.id === bestKeepId;
                    const cdnLabel = m.id >= 10000 ? 'HindiBF' : 'DesiMMS';
                    const dur = durations[m.id];

                    return (
                      <div
                        key={m.id}
                        style={{
                          borderRadius: 12,
                          overflow: 'hidden',
                          background: 'rgba(0,0,0,0.45)',
                          border: isChecked
                            ? '2px solid #ef4444'
                            : isRecommendedKeep
                            ? '2px solid rgba(34,197,94,0.5)'
                            : '1px solid rgba(255,255,255,0.1)',
                          display: 'flex',
                          flexDirection: 'column',
                        }}
                      >
                        <div style={{ position: 'relative', aspectRatio: '16/9', background: '#090014' }}>
                          <img
                            src={m.dataUrl}
                            alt={`#${m.id}`}
                            style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                          />
                          <span
                            style={{
                              position: 'absolute',
                              top: 6,
                              left: 6,
                              background: m.id >= 10000 ? 'rgba(59,130,246,.88)' : 'rgba(124,58,237,.88)',
                              color: '#fff',
                              fontSize: 10,
                              fontWeight: 800,
                              padding: '2px 7px',
                              borderRadius: 6,
                            }}
                          >
                            #{m.id} · {cdnLabel}
                          </span>
                          {dur !== undefined && (
                            <span
                              style={{
                                position: 'absolute',
                                bottom: 6,
                                right: 6,
                                background: 'rgba(0,0,0,.85)',
                                color: dur ? '#4ade80' : '#f87171',
                                fontSize: 11,
                                fontWeight: 700,
                                padding: '2px 7px',
                                borderRadius: 6,
                              }}
                            >
                              ⏱ {formatDuration(dur)}
                            </span>
                          )}
                          {isRecommendedKeep && !isChecked && (
                            <span
                              style={{
                                position: 'absolute',
                                top: 6,
                                right: 6,
                                background: 'rgba(34,197,94,.9)',
                                color: '#052e16',
                                fontSize: 10,
                                fontWeight: 900,
                                padding: '2px 7px',
                                borderRadius: 6,
                              }}
                            >
                              KEEP BEST
                            </span>
                          )}
                        </div>

                        <div style={{ padding: 10, display: 'flex', flexDirection: 'column', gap: 8, flex: 1 }}>
                          <div
                            style={{
                              fontSize: 12,
                              fontWeight: 600,
                              color: '#e2e8f0',
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap',
                            }}
                            title={titlesMap[String(m.id)] || `Video #${m.id}`}
                          >
                            {titlesMap[String(m.id)] || `Video #${m.id}`}
                          </div>
                          <div style={{ fontSize: 10.5, color: 'var(--text3)' }}>
                            Thumb: {(m.size / 1024).toFixed(1)} KB · Hash: {m.exactHash.slice(0, 8)}
                          </div>

                          <div style={{ display: 'flex', gap: 6, marginTop: 'auto' }}>
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm"
                              style={{ flex: 1, fontSize: 11 }}
                              onClick={() => onPreviewVideo?.(m.id)}
                            >
                              ▶ Play
                            </button>
                            <button
                              type="button"
                              style={{
                                flex: 1,
                                padding: '6px 8px',
                                borderRadius: 8,
                                border: isChecked ? '1px solid #ef4444' : '1px solid rgba(255,255,255,0.18)',
                                background: isChecked ? 'rgba(239,68,68,0.22)' : 'rgba(255,255,255,0.06)',
                                color: isChecked ? '#fca5a5' : '#fff',
                                fontSize: 11,
                                fontWeight: 700,
                                cursor: 'pointer',
                              }}
                              onClick={() => {
                                setSelectedToDelete((prev) => {
                                  const next = new Set(prev);
                                  if (next.has(m.id)) next.delete(m.id);
                                  else {
                                    // Prevent selecting ALL copies in a group accidentally
                                    const selectedInGroup = grp.members.filter((x) => next.has(x.id)).length;
                                    if (selectedInGroup >= grp.members.length - 1) {
                                      flash?.('⚠️ Must keep at least 1 original copy in each group!', 'err');
                                      return prev;
                                    }
                                    next.add(m.id);
                                  }
                                  return next;
                                });
                              }}
                            >
                              {isChecked ? '✓ Will Delete' : 'Select Delete'}
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
