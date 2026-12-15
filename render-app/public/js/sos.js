/**
 * Victim One-Click SOS (Completely Login-Free)
 * Auto-GPS capture, Victim Name & Mobile, People Stranded, selectable need pills,
 * automatic severity tagging, POST /api/sos dual delivery (Web + Telegram),
 * live delivery confirmation badges, and offline cellular SMS backup.
 */
(function () {
  'use strict';

  const { t } = window.FloodI18n;
  const { showToast, escapeHtml } = window.FloodApp;
  const { DEFAULT_COORDS, HELPLINES, SMS_FALLBACK_NUMBER } = window.FloodConfig.APP_CONSTANTS;

  let gpsAccuracyMeters = null;
  let gpsState = 'detecting';
  let lastCreatedSos = null;

  function getSelectedNeeds() {
    return Array.from(document.querySelectorAll('input[name="sos-need"]:checked')).map(
      (cb) => cb.value
    );
  }

  function readFormValues() {
    const lat = parseFloat(document.getElementById('sos-lat')?.value);
    const lng = parseFloat(document.getElementById('sos-lng')?.value);
    const victimName = (document.getElementById('sos-victim-name')?.value || '').trim();
    const mobileNo = (document.getElementById('sos-mobile')?.value || '').trim();
    const peopleCount = Math.max(1, parseInt(document.getElementById('sos-people')?.value, 10) || 1);
    const needs = getSelectedNeeds();
    const message = (document.getElementById('sos-message')?.value || '').trim();

    return {
      latitude: Number.isFinite(lat) ? lat : DEFAULT_COORDS.lat,
      longitude: Number.isFinite(lng) ? lng : DEFAULT_COORDS.lng,
      victim_name: victimName || 'Emergency Victim',
      mobile_no: mobileNo,
      people_count: peopleCount,
      needs: needs.length > 0 ? needs : ['General Assistance'],
      message
    };
  }

  function buildSmsFallbackHref(data) {
    const lat = Number(data.latitude).toFixed(6);
    const lng = Number(data.longitude).toFixed(6);
    const mapsUrl = `https://maps.google.com/?q=${lat},${lng}`;
    const needsText = Array.isArray(data.needs) && data.needs.length > 0
      ? data.needs.join(', ')
      : 'General Assistance';

    const lines = [
      'SOS FLOOD EMERGENCY',
      `Name: ${data.victim_name || 'Emergency Victim'}`,
      data.mobile_no ? `Mobile: ${data.mobile_no}` : null,
      `People Stranded: ${data.people_count || 1}`,
      `Needs: ${needsText}`,
      data.message ? `Details: ${data.message}` : null,
      `Location: ${mapsUrl}`
    ].filter(Boolean);

    const smsTarget = SMS_FALLBACK_NUMBER || '+91XXXXXXXXXX';
    return `sms:${smsTarget}?body=${encodeURIComponent(lines.join('\n'))}`;
  }

  function syncSmsFallbackLinks(overrideData) {
    const data = overrideData || readFormValues();
    const href = buildSmsFallbackHref(data);
    const formBtn = document.getElementById('btn-sms-fallback');
    const confirmBtn = document.getElementById('btn-confirm-sms-fallback');
    if (formBtn) formBtn.setAttribute('href', href);
    if (confirmBtn) confirmBtn.setAttribute('href', href);
  }

  function updateNeedCardsAndSeverity() {
    const checkboxes = document.querySelectorAll('input[name="sos-need"]');
    checkboxes.forEach((cb) => {
      const card = cb.closest('.need-card');
      if (card) card.classList.toggle('active', cb.checked);
    });

    const selected = getSelectedNeeds();
    const severity = window.FloodStore.computeSeverity(selected);
    const badge = document.getElementById('auto-severity-badge');
    const wrapBadge = badge ? badge.closest('.badge') : null;
    const isCritical = severity === 'Critical';
    if (badge) {
      badge.textContent = isCritical ? t('severityCritical') : t('severityUrgent');
    }
    if (wrapBadge) {
      wrapBadge.className = `badge ${isCritical ? 'badge-critical' : 'badge-urgent'}`;
    }
    syncSmsFallbackLinks();
  }

  function updateGpsBanner() {
    const statusEl = document.getElementById('gps-status-text');
    const coordsEl = document.getElementById('gps-coords-display');
    const latInput = document.getElementById('sos-lat');
    const lngInput = document.getElementById('sos-lng');

    if (!statusEl || !coordsEl || !latInput || !lngInput) return;

    const lat = parseFloat(latInput.value);
    const lng = parseFloat(lngInput.value);
    if (Number.isFinite(lat) && Number.isFinite(lng)) {
      coordsEl.textContent = `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
    }

    if (gpsState === 'detecting') {
      statusEl.textContent = t('gpsDetecting');
      statusEl.style.color = '#B45309';
    } else if (gpsState === 'locked') {
      const accTxt = gpsAccuracyMeters ? ` (±${Math.round(gpsAccuracyMeters)}m)` : '';
      statusEl.textContent = `${t('gpsLocked')}${accTxt}`;
      statusEl.style.color = '#0F766E';
    } else {
      statusEl.textContent = navigator.geolocation ? t('gpsDenied') : t('gpsUnsupported');
      statusEl.style.color = '#C2410C';
    }
    syncSmsFallbackLinks();
  }

  function captureGPS() {
    const latInput = document.getElementById('sos-lat');
    const lngInput = document.getElementById('sos-lng');
    gpsState = 'detecting';
    updateGpsBanner();

    if (!navigator.geolocation) {
      gpsState = 'fallback';
      if (!latInput.value) latInput.value = DEFAULT_COORDS.lat.toFixed(5);
      if (!lngInput.value) lngInput.value = DEFAULT_COORDS.lng.toFixed(5);
      updateGpsBanner();
      return;
    }

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        latInput.value = pos.coords.latitude.toFixed(6);
        lngInput.value = pos.coords.longitude.toFixed(6);
        gpsAccuracyMeters = pos.coords.accuracy;
        gpsState = 'locked';
        updateGpsBanner();
      },
      () => {
        gpsState = 'fallback';
        if (!latInput.value) latInput.value = DEFAULT_COORDS.lat.toFixed(5);
        if (!lngInput.value) lngInput.value = DEFAULT_COORDS.lng.toFixed(5);
        updateGpsBanner();
      },
      {
        enableHighAccuracy: true,
        timeout: 9000,
        maximumAge: 15000
      }
    );
  }

  function renderHelplines(targetId) {
    const grid = document.getElementById(targetId);
    if (!grid) return;
    grid.innerHTML = HELPLINES.map(
      (h) => `
      <a class="helpline-card" href="tel:${escapeHtml(h.number)}">
        <span class="helpline-label" data-i18n="${escapeHtml(h.key)}">${escapeHtml(t(h.key))}</span>
        <span class="helpline-number">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#1D4ED8" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6A19.79 19.79 0 0 1 2.12 4.18 2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.12.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.58 2.81.7A2 2 0 0 1 22 16.92z" />
          </svg>
          ${escapeHtml(h.number)}
        </span>
      </a>
    `
    ).join('');
  }

  function initPeopleStepper() {
    const input = document.getElementById('sos-people');
    const dec = document.getElementById('people-dec');
    const inc = document.getElementById('people-inc');
    if (!input || !dec || !inc) return;

    dec.addEventListener('click', () => {
      const val = Math.max(1, (parseInt(input.value, 10) || 1) - 1);
      input.value = String(val);
      syncSmsFallbackLinks();
    });
    inc.addEventListener('click', () => {
      const val = Math.min(500, (parseInt(input.value, 10) || 1) + 1);
      input.value = String(val);
      syncSmsFallbackLinks();
    });
  }

  function renderDeliveryStatus(result) {
    const container = document.getElementById('sos-delivery-status');
    if (!container || !result) return;

    const webSaved = result.webSaved !== false;
    const telegramSent = Boolean(result.telegramSent);
    const isConfigMissing =
      typeof result.telegramError === 'string' &&
      result.telegramError.toLowerCase().includes('not configured');

    const telegramHint = isConfigMissing
      ? t('telegramNotConfiguredHint')
      : t('telegramRetryHint');

    container.innerHTML = `
      <div class="delivery-row ${webSaved ? 'delivered' : 'failed'}">
        <span>&#x2705; ${escapeHtml(t('webBoardLabel'))}: ${escapeHtml(t('deliveryDelivered'))}</span>
        <span class="badge badge-resolved">${escapeHtml(t('deliveryDelivered'))}</span>
      </div>
      <div class="delivery-row ${telegramSent ? 'delivered' : 'failed'}">
        <div style="flex:1; min-width:210px;">
          <div>
            ${telegramSent ? '&#x2705;' : '&#x26A0;&#xFE0F;'}
            ${escapeHtml(t('telegramGroupLabel'))}:
            ${escapeHtml(telegramSent ? t('deliveryDelivered') : t('deliveryNotDelivered'))}
          </div>
          ${
            !telegramSent
              ? `<div class="delivery-warning-note">${escapeHtml(telegramHint)}${
                  result.telegramError && !isConfigMissing ? ` (${escapeHtml(result.telegramError)})` : ''
                }</div>`
              : ''
          }
        </div>
        ${
          telegramSent
            ? `<span class="badge badge-resolved">${escapeHtml(t('deliveryDelivered'))}</span>`
            : `<button type="button" id="btn-retry-telegram" class="btn btn-ngo btn-sm">${escapeHtml(t('btnRetryTelegram'))}</button>`
        }
      </div>
    `;

    const retryBtn = document.getElementById('btn-retry-telegram');
    if (retryBtn) {
      retryBtn.addEventListener('click', async () => {
        retryBtn.disabled = true;
        retryBtn.textContent = t('retryingTelegram');
        try {
          const retryRes = await window.FloodStore.retrySOSTelegram(result.id);
          lastCreatedSos = {
            ...lastCreatedSos,
            telegramSent: Boolean(retryRes.telegramSent),
            telegramError: retryRes.telegramError || null
          };
          renderDeliveryStatus(lastCreatedSos);
          if (retryRes.telegramSent) {
            showToast(`${t('telegramGroupLabel')}: ${t('deliveryDelivered')}`, 'success');
          } else {
            showToast(retryRes.telegramError || t('deliveryNotDelivered'), 'warning', 5500);
          }
        } catch (err) {
          retryBtn.disabled = false;
          retryBtn.textContent = t('btnRetryTelegram');
          showToast(err.message || 'Retry failed', 'error');
        }
      });
    }
  }

  async function handleSubmit(e) {
    e.preventDefault();
    const submitBtn = document.getElementById('btn-send-sos');
    const lat = parseFloat(document.getElementById('sos-lat').value);
    const lng = parseFloat(document.getElementById('sos-lng').value);
    const victimName = document.getElementById('sos-victim-name').value.trim();
    const mobileNo = document.getElementById('sos-mobile').value.trim();
    const peopleCount = Math.max(1, parseInt(document.getElementById('sos-people').value, 10) || 1);
    const needs = getSelectedNeeds();
    const message = document.getElementById('sos-message').value;

    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      showToast('Please provide valid Latitude and Longitude coordinates.', 'error');
      return;
    }

    submitBtn.disabled = true;
    const originalText = submitBtn.textContent;
    submitBtn.textContent = t('sendingSos');

    try {
      const created = await window.FloodStore.createSOS({
        latitude: lat,
        longitude: lng,
        victim_name: victimName,
        mobile_no: mobileNo,
        people_count: peopleCount,
        needs,
        message
      });

      lastCreatedSos = created;

      const confirmBox = document.getElementById('sos-confirmation');
      const formEl = document.getElementById('sos-form');
      const idEl = document.getElementById('confirmed-sos-id');
      const metaEl = document.getElementById('confirmed-sos-meta');

      if (idEl) idEl.textContent = created.id;
      if (metaEl) {
        const sevLabel =
          created.severity === 'Critical' ? t('severityCritical') : t('severityUrgent');
        metaEl.innerHTML = `
          <span class="badge ${created.severity === 'Critical' ? 'badge-critical' : 'badge-urgent'}">
            ${escapeHtml(sevLabel)}
          </span>
          <span class="badge badge-cobalt">${escapeHtml(created.people_count)} ${escapeHtml(t('peopleUnit'))}</span>
          <span class="gps-coords-pill">${Number(created.latitude).toFixed(5)}, ${Number(created.longitude).toFixed(5)}</span>
        `;
      }

      renderDeliveryStatus(created);
      syncSmsFallbackLinks(created);

      if (formEl) formEl.classList.add('hidden');
      if (confirmBox) confirmBox.classList.remove('hidden');
      renderHelplines('confirm-helplines-grid');
      showToast(t('sosSentTitle'), 'success', 5500);
    } catch (err) {
      syncSmsFallbackLinks();
      showToast(
        err.message || 'Network unavailable — tap "Send via SMS (Offline Backup)" or call 112 immediately.',
        'error',
        6500
      );
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = originalText;
    }
  }

  async function checkServerDiagnostics() {
    try {
      const health = await window.FloodStore.getHealth();
      console.info('[FloodGuard Diagnostics]', health);
    } catch {
      console.warn('[FloodGuard Diagnostics] Backend unreachable — offline SMS backup available.');
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    window.FloodApp.initShell();
    checkServerDiagnostics();

    const latInput = document.getElementById('sos-lat');
    const lngInput = document.getElementById('sos-lng');
    if (latInput && !latInput.value) latInput.value = DEFAULT_COORDS.lat.toFixed(5);
    if (lngInput && !lngInput.value) lngInput.value = DEFAULT_COORDS.lng.toFixed(5);

    captureGPS();
    initPeopleStepper();
    updateNeedCardsAndSeverity();
    renderHelplines('quick-helplines-grid');
    syncSmsFallbackLinks();

    document.getElementById('btn-refresh-gps').addEventListener('click', captureGPS);
    latInput.addEventListener('input', updateGpsBanner);
    lngInput.addEventListener('input', updateGpsBanner);

    ['sos-victim-name', 'sos-mobile', 'sos-people', 'sos-message'].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.addEventListener('input', () => syncSmsFallbackLinks());
    });

    document.querySelectorAll('input[name="sos-need"]').forEach((cb) => {
      cb.addEventListener('change', updateNeedCardsAndSeverity);
    });

    const formBtn = document.getElementById('btn-sms-fallback');
    if (formBtn) {
      formBtn.addEventListener('click', () => syncSmsFallbackLinks());
    }

    document.getElementById('sos-form').addEventListener('submit', handleSubmit);

    document.getElementById('btn-send-another').addEventListener('click', () => {
      lastCreatedSos = null;
      document.getElementById('sos-confirmation').classList.add('hidden');
      document.getElementById('sos-form').classList.remove('hidden');
      updateNeedCardsAndSeverity();
    });

    window.addEventListener('floodguard-lang-changed', () => {
      updateNeedCardsAndSeverity();
      updateGpsBanner();
      renderHelplines('quick-helplines-grid');
      renderHelplines('confirm-helplines-grid');
      if (lastCreatedSos) renderDeliveryStatus(lastCreatedSos);
    });
  });
})();
