/**
 * Donor Contribution Portal (index.html)
 * Supports direct donations to stranded victims or pledges to verified NGOs,
 * backed by GET /api/donors, POST /api/donors, and live SSE/polling updates.
 */
(function () {
  'use strict';

  const { t } = window.FloodI18n;
  const { showToast, escapeHtml, formatTimeAgo } = window.FloodApp;
  const { VERIFIED_NGOS, POLL_INTERVAL_MS } = window.FloodConfig.APP_CONSTANTS;

  let donations = [];

  function populateNgoSelect() {
    const select = document.getElementById('target-ngo');
    if (!select) return;
    select.innerHTML = VERIFIED_NGOS.map(
      (ngo) => `<option value="${escapeHtml(ngo)}">${escapeHtml(ngo)}</option>`
    ).join('');
  }

  function toggleNgoGroup() {
    document.querySelectorAll('input[name="donor-type"]').forEach((radio) => {
      const card = radio.closest('.need-card');
      if (card) card.classList.toggle('active', radio.checked);
    });
    const selectedType = document.querySelector('input[name="donor-type"]:checked')?.value;
    const ngoGroup = document.getElementById('ngo-select-group');
    if (ngoGroup) {
      ngoGroup.classList.toggle('hidden', selectedType !== 'Pledge to Verified NGO');
    }
  }

  function translateItemType(itemType) {
    const mapKey = {
      'Food Packets': 'itemFood',
      'Drinking Water': 'itemWater',
      Clothes: 'itemClothes',
      Medicines: 'itemMedicine',
      'Temporary Shelter Spaces': 'itemShelter'
    }[itemType];
    return mapKey ? t(mapKey) : itemType;
  }

  function itemIcon(itemType) {
    return (
      {
        'Food Packets': '&#x1F372;',
        'Drinking Water': '&#x1F4A7;',
        Clothes: '&#x1F455;',
        Medicines: '&#x1F48A;',
        'Temporary Shelter Spaces': '&#x1F3E0;'
      }[itemType] || '&#x1F4E6;'
    );
  }

  function renderFeed() {
    const feed = document.getElementById('donations-feed');
    if (!feed) return;

    if (donations.length === 0) {
      feed.innerHTML = `<div class="alert-box alert-info" style="margin-bottom:0;">${escapeHtml(t('noDonationsFound'))}</div>`;
      return;
    }

    feed.innerHTML = donations
      .map((item) => {
        const isNgo = item.donor_type === 'Pledge to Verified NGO';
        return `
          <article class="sos-item-card" style="border-left-color:${isNgo ? '#1D4ED8' : '#0D9488'};">
            <div class="sos-item-top">
              <div style="display:flex; gap:0.4rem; flex-wrap:wrap; align-items:center;">
                <span class="badge badge-cobalt">
                  ${itemIcon(item.item_type)} ${escapeHtml(translateItemType(item.item_type))}
                </span>
                <span class="badge badge-resolved">
                  ${escapeHtml(isNgo ? t('donateNgo') : t('donateDirect'))}
                </span>
              </div>
              <span class="text-muted" style="font-size:0.8rem;">${escapeHtml(formatTimeAgo(item.created_at))}</span>
            </div>

            <div>
              <strong style="font-size:1.03rem; color:var(--text-primary);">
                ${escapeHtml(item.quantity)}
              </strong>
              <div style="font-size:0.9rem; color:var(--text-secondary); margin-top:0.2rem;">
                <strong>${escapeHtml(item.donor_name)}</strong>
                ${
                  isNgo && item.target_ngo
                    ? ` &rarr; <span style="color:var(--ngo-blue); font-weight:700;">${escapeHtml(item.target_ngo)}</span>`
                    : ''
                }
              </div>
            </div>

            <div class="sos-actions-row">
              <span style="font-size:0.85rem; color:var(--text-secondary);">
                &#x1F4CD; ${escapeHtml(item.location)}
              </span>
              <a href="tel:${escapeHtml(item.phone)}" class="btn btn-emerald-soft btn-sm">
                &#x1F4DE; ${escapeHtml(item.phone)}
              </a>
            </div>
          </article>
        `;
      })
      .join('');
  }

  async function loadDonations() {
    try {
      donations = await window.FloodStore.listDonations();
      renderFeed();
    } catch (err) {
      showToast(err.message || 'Could not load donations feed', 'error');
    }
  }

  async function syncDonationsSilently() {
    try {
      const latest = await window.FloodStore.listDonations();
      if (latest.length !== donations.length || (latest[0]?.id !== donations[0]?.id)) {
        donations = latest;
        renderFeed();
      }
    } catch {
      // Ignore transient errors during background polling
    }
  }

  async function handleSubmit(e) {
    e.preventDefault();
    const donorType =
      document.querySelector('input[name="donor-type"]:checked')?.value || 'Direct to Families';
    const targetNgo =
      donorType === 'Pledge to Verified NGO' ? document.getElementById('target-ngo').value : '';
    const itemType = document.getElementById('donation-item-type').value;
    const quantity = document.getElementById('donation-quantity').value.trim();
    const donorName = document.getElementById('donation-donor-name').value.trim();
    const phone = document.getElementById('donation-phone').value.trim();
    const location = document.getElementById('donation-location').value.trim();

    if (!quantity || !donorName || !phone || !location) {
      showToast('Please complete all required donation fields.', 'warning');
      return;
    }

    try {
      const created = await window.FloodStore.createDonation({
        donor_name: donorName,
        donor_type: donorType,
        target_ngo: targetNgo,
        item_type: itemType,
        quantity,
        location,
        phone
      });
      if (!donations.some((d) => d.id === created.id)) {
        donations.unshift(created);
      }
      renderFeed();
      e.target.reset();
      toggleNgoGroup();
      showToast(t('donationSavedToast'), 'success');
    } catch (err) {
      showToast(err.message || 'Failed to publish relief pledge', 'error');
    }
  }

  document.addEventListener('DOMContentLoaded', async () => {
    populateNgoSelect();
    toggleNgoGroup();

    document.querySelectorAll('input[name="donor-type"]').forEach((r) => {
      r.addEventListener('change', toggleNgoGroup);
    });

    const form = document.getElementById('donation-form');
    if (form) form.addEventListener('submit', handleSubmit);

    await loadDonations();

    window.FloodStore.subscribeStream((eventName, data) => {
      if (eventName === 'donor_created' && data) {
        if (!donations.some((d) => d.id === data.id)) {
          donations.unshift(data);
          renderFeed();
        }
      }
    });

    setInterval(syncDonationsSilently, POLL_INTERVAL_MS);
    window.addEventListener('floodguard-lang-changed', renderFeed);
  });
})();
