/**
 * Live Relief Dashboard & Interactive Map (dashboard.html)
 * - Fetches GET /api/sos on load
 * - Subscribes to SSE (/api/stream) AND polls GET /api/sos every 4 seconds
 * - Updates Leaflet.js map pins and KPI counters live across devices
 * - Allows logged-in NGO/rescue staff to update status: Pending | NGO Dispatched | Rescued & Verified
 */
(function () {
  'use strict';

  const { t } = window.FloodI18n;
  const { showToast, escapeHtml, formatTimeAgo } = window.FloodApp;
  const { DEFAULT_COORDS, POLL_INTERVAL_MS } = window.FloodConfig.APP_CONSTANTS;

  let allRequests = [];
  let activeFilter = 'all';
  let activeDashTab = 'feed';
  let soundEnabled = true;
  let audioCtx = null;
  let map = null;
  let markersLayer = null;
  const markerById = new Map();
  let lastAlertedId = null;

  function ensureAudioContext() {
    if (!audioCtx) {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (Ctx) audioCtx = new Ctx();
    }
    if (audioCtx && audioCtx.state === 'suspended') {
      audioCtx.resume().catch(() => {});
    }
    return audioCtx;
  }

  function playAlertAudio(isCritical) {
    if (!soundEnabled) return;
    try {
      const ctx = ensureAudioContext();
      if (!ctx) return;
      const now = ctx.currentTime;
      const freqs = isCritical ? [784, 1046, 784, 1046] : [659, 880, 659];

      freqs.forEach((freq, i) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = isCritical ? 'triangle' : 'sine';
        osc.frequency.setValueAtTime(freq, now + i * 0.16);
        gain.gain.setValueAtTime(0.001, now + i * 0.16);
        gain.gain.exponentialRampToValueAtTime(0.2, now + i * 0.16 + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.001, now + i * 0.16 + 0.14);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + i * 0.16);
        osc.stop(now + i * 0.16 + 0.15);
      });
    } catch {
      // Browser autoplay policy requires prior gesture
    }
  }

  function renderNgoSessionBanner() {
    const textEl = document.getElementById('ngo-session-text');
    const actionsEl = document.getElementById('ngo-session-actions');
    if (!textEl || !actionsEl) return;

    const session = window.FloodStore.getSession();
    if (session) {
      textEl.innerHTML = `
        <span class="badge badge-emerald">&#x2705; ${escapeHtml(t('ngoActiveLabel'))}</span>
        <strong style="margin-left:0.45rem; color:var(--text-primary);">${escapeHtml(session.org_name)}</strong>
        <span class="text-muted">(${escapeHtml(session.role)} &bull; ${escapeHtml(session.mobile_no)})</span>
      `;
      actionsEl.innerHTML = `
        <button type="button" id="dash-signout-btn" class="btn btn-outline btn-sm">
          ${escapeHtml(t('btnSignOut'))}
        </button>
      `;
      document.getElementById('dash-signout-btn').addEventListener('click', () => {
        window.FloodStore.setSession(null);
        showToast(t('signedOutToast'), 'info');
      });
    } else {
      textEl.innerHTML = `
        <strong style="color:var(--ngo-blue);">${escapeHtml(t('ngoAuthPromptTitle'))}</strong>
        <span style="margin-left:0.35rem;">${escapeHtml(t('ngoAuthPromptDesc'))}</span>
      `;
      actionsEl.innerHTML = `
        <button type="button" class="btn btn-ngo btn-sm js-open-auth-modal" data-auth-tab="login">
          ${escapeHtml(t('btnSignInRegister'))}
        </button>
      `;
    }
  }

  function initMap() {
    const mapEl = document.getElementById('relief-map');
    if (!mapEl || !window.L) return;

    map = window.L.map('relief-map', {
      center: [DEFAULT_COORDS.lat, DEFAULT_COORDS.lng],
      zoom: 12
    });

    window.L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap contributors'
    }).addTo(map);

    markersLayer = window.L.layerGroup().addTo(map);
  }

  function switchDashTab(tab) {
    activeDashTab = tab;
    const feedBtn = document.getElementById('dash-tab-btn-feed');
    const mapBtn = document.getElementById('dash-tab-btn-map');
    const feedPanel = document.getElementById('dash-panel-feed');
    const mapPanel = document.getElementById('dash-panel-map');

    if (feedBtn && mapBtn && feedPanel && mapPanel) {
      const isFeed = tab === 'feed';
      feedBtn.classList.toggle('active', isFeed);
      feedBtn.setAttribute('aria-selected', isFeed ? 'true' : 'false');
      mapBtn.classList.toggle('active', !isFeed);
      mapBtn.setAttribute('aria-selected', !isFeed ? 'true' : 'false');
      feedPanel.classList.toggle('hidden', !isFeed);
      mapPanel.classList.toggle('hidden', isFeed);
    }

    if (tab === 'map' && map) {
      setTimeout(() => {
        map.invalidateSize();
        renderMapPins(getFilteredRequests());
      }, 60);
    }
  }

  function resolveEffectiveSeverity(req) {
    if (req.status === 'Rescued & Verified' || req.severity === 'Resolved') return 'Resolved';
    return req.severity === 'Critical' ? 'Critical' : 'Urgent';
  }

  function createColoredIcon(effectiveSeverity) {
    const cls =
      effectiveSeverity === 'Critical'
        ? 'pin-critical'
        : effectiveSeverity === 'Resolved'
        ? 'pin-resolved'
        : 'pin-urgent';

    return window.L.divIcon({
      className: 'custom-pin-wrap',
      html: `<div class="pin-dot ${cls}"></div>`,
      iconSize: [24, 24],
      iconAnchor: [12, 24],
      popupAnchor: [0, -24]
    });
  }

  function getFilteredRequests() {
    if (activeFilter === 'all') return allRequests;
    return allRequests.filter((req) => {
      const effSev = resolveEffectiveSeverity(req);
      if (activeFilter === 'Critical') return effSev === 'Critical';
      if (activeFilter === 'Urgent') return effSev === 'Urgent';
      if (activeFilter === 'Resolved') return effSev === 'Resolved';
      return req.status === activeFilter;
    });
  }

  function updateKPIs() {
    let critical = 0;
    let urgent = 0;
    let rescued = 0;
    let strandedPeople = 0;

    for (const req of allRequests) {
      const eff = resolveEffectiveSeverity(req);
      if (eff === 'Critical') critical += 1;
      else if (eff === 'Urgent') urgent += 1;
      else rescued += 1;

      if (req.status !== 'Rescued & Verified') {
        strandedPeople += Number(req.people_count) || 1;
      }
    }

    document.getElementById('kpi-total').textContent = String(allRequests.length);
    document.getElementById('kpi-critical').textContent = String(critical);
    document.getElementById('kpi-urgent').textContent = String(urgent);
    document.getElementById('kpi-rescued').textContent = String(rescued);
    document.getElementById('kpi-people').textContent = String(strandedPeople);
  }

  function translateNeedLabel(need) {
    const mapKey = {
      'Boat Rescue': 'needBoat',
      Medicine: 'needMedicine',
      Food: 'needFood',
      Water: 'needWater'
    }[need];
    return mapKey ? t(mapKey) : need;
  }

  function translateSeverityBadge(effSev) {
    if (effSev === 'Critical') return { cls: 'badge-critical', label: t('severityCritical') };
    if (effSev === 'Resolved') return { cls: 'badge-resolved', label: t('severityResolved') };
    return { cls: 'badge-urgent', label: t('severityUrgent') };
  }

  function translateStatusBadge(status) {
    if (status === 'Rescued & Verified') return { cls: 'badge-rescued', label: t('statusRescued') };
    if (status === 'NGO Dispatched') return { cls: 'badge-dispatched', label: t('statusDispatched') };
    return { cls: 'badge-pending', label: t('statusPending') };
  }

  function renderMapPins(filtered) {
    if (!map || !markersLayer || !window.L) return;
    markersLayer.clearLayers();
    markerById.clear();

    const bounds = [];
    for (const req of filtered) {
      const lat = Number(req.latitude);
      const lng = Number(req.longitude);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;

      const effSev = resolveEffectiveSeverity(req);
      const sevMeta = translateSeverityBadge(effSev);
      const stMeta = translateStatusBadge(req.status);
      const needsList = (req.needs || []).map(translateNeedLabel).join(', ');

      const marker = window.L.marker([lat, lng], {
        icon: createColoredIcon(effSev)
      });

      marker.bindPopup(`
        <div style="min-width:210px; color:#0F172A; font-family:sans-serif;">
          <strong>${escapeHtml(sevMeta.label)}</strong> &bull; ${escapeHtml(stMeta.label)}<br/>
          <strong>${escapeHtml(req.victim_name || 'Emergency Victim')}</strong>
          ${req.mobile_no && req.mobile_no !== 'Not provided' ? ` (${escapeHtml(req.mobile_no)})` : ''}<br/>
          <span>${escapeHtml(req.people_count)} ${escapeHtml(t('peopleUnit'))} &bull; ${escapeHtml(needsList)}</span><br/>
          ${req.message ? `<p style="margin:4px 0;">${escapeHtml(req.message)}</p>` : ''}
          <a href="https://maps.google.com/?q=${lat},${lng}" target="_blank" rel="noopener noreferrer" style="color:#1D4ED8; font-weight:700;">
            ${escapeHtml(t('btnDirections'))}
          </a>
        </div>
      `);

      marker.on('click', () => highlightCard(req.id));
      marker.addTo(markersLayer);
      markerById.set(req.id, marker);
      bounds.push([lat, lng]);
    }

    if (bounds.length > 0 && activeDashTab === 'map' && !map._userInteractedOnce) {
      map.fitBounds(bounds, { padding: [36, 36], maxZoom: 14 });
    }
  }

  function highlightCard(id) {
    document.querySelectorAll(`[data-sos-id="${CSS.escape(id)}"]`).forEach((card) => {
      card.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      card.classList.add('highlight-flash');
      setTimeout(() => card.classList.remove('highlight-flash'), 1800);
    });
  }

  function focusPin(id) {
    switchDashTab('map');
    setTimeout(() => {
      const marker = markerById.get(id);
      if (marker && map) {
        map._userInteractedOnce = true;
        map.invalidateSize();
        map.setView(marker.getLatLng(), 15, { animate: true });
        marker.openPopup();
      }
      highlightCard(id);
    }, 90);
  }

  async function changeStatus(id, newStatus, selectEl) {
    const session = window.FloodStore.getSession();
    if (!session) {
      if (selectEl) {
        const current = allRequests.find((r) => r.id === id);
        if (current) selectEl.value = current.status;
      }
      showToast(t('ngoSignInRequiredToast'), 'warning');
      if (window.FloodAuth) window.FloodAuth.openModal('login');
      return;
    }

    try {
      const updated = await window.FloodStore.updateSOSStatus(id, newStatus);
      const idx = allRequests.findIndex((r) => r.id === id);
      if (idx !== -1) {
        allRequests[idx] = updated;
      }
      renderAll();
      showToast(`${t('statusUpdatedToast')} ${newStatus}`, 'success');
    } catch (err) {
      if (err.status === 401 && window.FloodAuth) {
        window.FloodAuth.openModal('login');
      }
      showToast(err.message || 'Could not update status', 'error');
      renderAll();
    }
  }

  function buildSOSCardsMarkup(filtered, prefix) {
    if (filtered.length === 0) {
      const msg = allRequests.length === 0 ? t('noSosYet') : t('noSosFound');
      return `<div class="alert-box alert-info" style="margin-bottom:0;">${escapeHtml(msg)}</div>`;
    }

    const isSignedIn = Boolean(window.FloodStore.getSession());

    return filtered
      .map((req) => {
        const effSev = resolveEffectiveSeverity(req);
        const sevMeta = translateSeverityBadge(effSev);
        const stMeta = translateStatusBadge(req.status);
        const cardSevClass =
          effSev === 'Critical'
            ? 'severity-critical'
            : effSev === 'Resolved'
            ? 'severity-resolved'
            : 'severity-urgent';

        const needsChips = (req.needs || [])
          .map((n) => `<span class="badge badge-cobalt">${escapeHtml(translateNeedLabel(n))}</span>`)
          .join(' ');

        const lat = Number(req.latitude).toFixed(5);
        const lng = Number(req.longitude).toFixed(5);
        const selectId = `status-sel-${prefix}-${req.id}`;
        const hasMobile = req.mobile_no && req.mobile_no !== 'Not provided';

        return `
          <article class="sos-item-card ${cardSevClass}" data-sos-id="${escapeHtml(req.id)}">
            <div class="sos-item-top">
              <div style="display:flex; gap:0.4rem; flex-wrap:wrap; align-items:center;">
                <span class="badge ${sevMeta.cls}">${escapeHtml(sevMeta.label)}</span>
                <span class="badge ${stMeta.cls}">${escapeHtml(stMeta.label)}</span>
                <span class="badge badge-cobalt">&#x1F465; ${escapeHtml(req.people_count)} ${escapeHtml(t('peopleUnit'))}</span>
              </div>
              <span class="text-muted" style="font-size:0.8rem;">${escapeHtml(formatTimeAgo(req.created_at))}</span>
            </div>

            <div style="display:flex; gap:0.6rem; flex-wrap:wrap; align-items:center; font-size:0.9rem; color:var(--text-primary);">
              <strong>&#x1F464; ${escapeHtml(req.victim_name || 'Emergency Victim')}</strong>
              ${
                hasMobile
                  ? `<a href="tel:${escapeHtml(req.mobile_no)}" style="color:var(--ngo-blue); font-weight:700; text-decoration:none;">&#x1F4DE; ${escapeHtml(req.mobile_no)}</a>`
                  : ''
              }
            </div>

            <div style="display:flex; gap:0.4rem; flex-wrap:wrap;">${needsChips}</div>

            ${
              req.message
                ? `<p style="margin:0; font-size:0.92rem; color:var(--text-primary);">${escapeHtml(req.message)}</p>`
                : ''
            }

            <div style="display:flex; flex-wrap:wrap; gap:0.75rem; align-items:center; font-size:0.82rem; color:var(--text-secondary);">
              <span style="font-family:monospace;">&#x1F4CD; ${lat}, ${lng}</span>
              ${
                req.updated_by
                  ? `<span class="text-muted">&bull; Updated by ${escapeHtml(req.updated_by)}</span>`
                  : ''
              }
            </div>

            <div class="sos-actions-row">
              <div style="display:flex; gap:0.45rem; flex-wrap:wrap; align-items:center;">
                <label style="font-size:0.8rem; font-weight:700; color:var(--text-secondary);" for="${escapeHtml(selectId)}">
                  ${escapeHtml(t('updateStatusLabel'))}:
                </label>
                <select
                  id="${escapeHtml(selectId)}"
                  class="form-select status-dropdown"
                  data-id="${escapeHtml(req.id)}"
                  style="width:auto; min-height:36px; padding:0.3rem 0.65rem; font-size:0.84rem;"
                >
                  <option value="Pending" ${req.status === 'Pending' ? 'selected' : ''}>${escapeHtml(t('statusPending'))}</option>
                  <option value="NGO Dispatched" ${req.status === 'NGO Dispatched' ? 'selected' : ''}>${escapeHtml(t('statusDispatched'))}</option>
                  <option value="Rescued & Verified" ${req.status === 'Rescued & Verified' ? 'selected' : ''}>${escapeHtml(t('statusRescued'))}</option>
                </select>
                ${
                  req.status !== 'Rescued & Verified'
                    ? `<button type="button" class="btn btn-success btn-sm quick-rescue-btn" data-id="${escapeHtml(req.id)}">
                         &#x2705; ${escapeHtml(isSignedIn ? t('statusRescued') : t('btnVerifyUnlock'))}
                       </button>`
                    : ''
                }
              </div>

              <div style="display:flex; gap:0.4rem; flex-wrap:wrap;">
                <button type="button" class="btn btn-outline btn-sm focus-map-btn" data-id="${escapeHtml(req.id)}">
                  &#x1F5FA; ${escapeHtml(t('btnFocusMap'))}
                </button>
                <a
                  class="btn btn-cobalt-soft btn-sm"
                  href="https://maps.google.com/?q=${lat},${lng}"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  &#x1F9ED; ${escapeHtml(t('btnDirections'))}
                </a>
              </div>
            </div>
          </article>
        `;
      })
      .join('');
  }

  function bindCardActions(containerEl) {
    if (!containerEl) return;
    containerEl.querySelectorAll('.status-dropdown').forEach((sel) => {
      sel.addEventListener('change', (e) => {
        changeStatus(e.target.dataset.id, e.target.value, e.target);
      });
    });

    containerEl.querySelectorAll('.quick-rescue-btn').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        changeStatus(e.currentTarget.dataset.id, 'Rescued & Verified');
      });
    });

    containerEl.querySelectorAll('.focus-map-btn').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        focusPin(e.currentTarget.dataset.id);
      });
    });
  }

  function renderRequestsLists(filtered) {
    const feedEl = document.getElementById('sos-requests-list');
    const mapSyncEl = document.getElementById('map-sos-sync-list');

    if (feedEl) {
      feedEl.innerHTML = buildSOSCardsMarkup(filtered, 'feed');
      bindCardActions(feedEl);
    }
    if (mapSyncEl) {
      mapSyncEl.innerHTML = buildSOSCardsMarkup(filtered, 'map');
      bindCardActions(mapSyncEl);
    }
  }

  function renderAll() {
    updateKPIs();
    const filtered = getFilteredRequests();
    renderRequestsLists(filtered);
    renderMapPins(filtered);
  }

  function showLiveAlertBanner(record) {
    lastAlertedId = record.id;
    const banner = document.getElementById('realtime-alert-banner');
    const summary = document.getElementById('realtime-alert-summary');
    if (summary) {
      const needs = (record.needs || []).map(translateNeedLabel).join(', ');
      summary.textContent = `${record.severity} — ${record.victim_name || 'Emergency Victim'} (${record.people_count} ${t('peopleUnit')}, ${needs}) @ ${Number(
        record.latitude
      ).toFixed(4)}, ${Number(record.longitude).toFixed(4)}`;
    }
    if (banner) {
      banner.classList.add('visible');
    }
  }

  function handleIncomingInsert(record) {
    if (!record || allRequests.some((r) => r.id === record.id)) return;
    allRequests.unshift(record);
    renderAll();
    showLiveAlertBanner(record);
    playAlertAudio(record.severity === 'Critical');
    showToast(`${t('newSosAlertTitle')} (${record.severity})`, 'error', 6000);
  }

  function applyUpdatedRecord(record) {
    if (!record) return;
    const idx = allRequests.findIndex((r) => r.id === record.id);
    if (idx !== -1) {
      allRequests[idx] = record;
    } else {
      allRequests.unshift(record);
    }
    renderAll();
  }

  async function loadRequests() {
    try {
      allRequests = await window.FloodStore.listSOS();
      renderAll();
    } catch (err) {
      showToast(err.message || 'Failed to load SOS requests', 'error');
    }
  }

  async function syncRequestsSilently() {
    try {
      const latest = await window.FloodStore.listSOS();
      const existingById = new Map(allRequests.map((r) => [r.id, r]));

      let changed = latest.length !== allRequests.length;
      const newOnes = [];

      for (const item of latest) {
        const prev = existingById.get(item.id);
        if (!prev) {
          changed = true;
          newOnes.push(item);
        } else if (prev.status !== item.status || prev.severity !== item.severity || prev.updated_at !== item.updated_at) {
          changed = true;
        }
      }

      if (changed) {
        allRequests = latest;
        renderAll();
        if (newOnes.length > 0) {
          const newest = newOnes[0];
          showLiveAlertBanner(newest);
          playAlertAudio(newest.severity === 'Critical');
          showToast(`${t('newSosAlertTitle')} (${newest.severity})`, 'error', 6000);
        }
      }
    } catch {
      // Keep polling silently on transient network hiccups
    }
  }

  function setupRealtimeAndPolling() {
    window.FloodStore.subscribeStream((eventName, data) => {
      if (eventName === 'sos_created') {
        handleIncomingInsert(data);
      } else if (eventName === 'sos_updated') {
        applyUpdatedRecord(data);
      }
    });

    setInterval(syncRequestsSilently, POLL_INTERVAL_MS);
  }

  function setupSoundControls() {
    const soundBtn = document.getElementById('btn-toggle-sound');

    const syncSoundLabel = () => {
      if (!soundBtn) return;
      const span = soundBtn.querySelector('span[data-i18n]');
      const key = soundEnabled ? 'soundOn' : 'soundOff';
      if (span) {
        span.setAttribute('data-i18n', key);
        span.textContent = t(key);
      }
      soundBtn.classList.toggle('btn-cobalt-soft', soundEnabled);
      soundBtn.classList.toggle('btn-outline', !soundEnabled);
    };

    if (soundBtn) {
      soundBtn.addEventListener('click', () => {
        ensureAudioContext();
        soundEnabled = !soundEnabled;
        syncSoundLabel();
      });
    }

    document.addEventListener(
      'pointerdown',
      () => {
        ensureAudioContext();
      },
      { once: true }
    );

    syncSoundLabel();
  }

  document.addEventListener('DOMContentLoaded', async () => {
    window.FloodApp.initShell();
    await window.FloodStore.refreshSession();
    renderNgoSessionBanner();
    initMap();
    setupSoundControls();

    document.querySelectorAll('.underline-tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => switchDashTab(btn.dataset.dashTab));
    });

    document.querySelectorAll('#section-dashboard .filter-chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        document
          .querySelectorAll('#section-dashboard .filter-chip')
          .forEach((c) => c.classList.remove('active'));
        chip.classList.add('active');
        activeFilter = chip.dataset.filter;
        renderAll();
      });
    });

    document.getElementById('btn-alert-zoom').addEventListener('click', () => {
      if (lastAlertedId) {
        focusPin(lastAlertedId);
      }
    });

    document.getElementById('btn-alert-dismiss').addEventListener('click', () => {
      document.getElementById('realtime-alert-banner').classList.remove('visible');
    });

    await loadRequests();
    setupRealtimeAndPolling();

    window.addEventListener('floodguard-session-changed', () => {
      renderNgoSessionBanner();
      renderAll();
    });
    window.addEventListener('floodguard-lang-changed', () => {
      renderNgoSessionBanner();
      renderAll();
    });
  });
})();
