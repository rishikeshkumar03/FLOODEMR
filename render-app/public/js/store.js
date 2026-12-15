/**
 * FloodGuard Relief Network — REST API & Live Stream Client
 * Communicates directly with the Node.js + Express backend (/api/* and /api/stream).
 */
(function (global) {
  'use strict';

  const SESSION_KEY = 'floodguard_auth_session';
  const TOKEN_KEY = 'floodguard_auth_token';

  let eventSource = null;
  const streamListeners = new Set();

  function normalizeMobile(mobile) {
    return String(mobile || '').replace(/\D/g, '').slice(-10);
  }

  function computeSeverity(needs) {
    const arr = Array.isArray(needs) ? needs : [];
    const hasCritical = arr.some((item) => item === 'Boat Rescue' || item === 'Medicine');
    return hasCritical ? 'Critical' : 'Urgent';
  }

  function getToken() {
    try {
      return localStorage.getItem(TOKEN_KEY) || '';
    } catch {
      return '';
    }
  }

  function getSession() {
    try {
      const raw = localStorage.getItem(SESSION_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }

  function setSession(user, token) {
    try {
      if (!user) {
        localStorage.removeItem(SESSION_KEY);
        localStorage.removeItem(TOKEN_KEY);
      } else {
        const safeSession = {
          id: user.id,
          mobile_no: user.mobile_no,
          org_name: user.org_name,
          role: user.role,
          logged_in_at: new Date().toISOString()
        };
        localStorage.setItem(SESSION_KEY, JSON.stringify(safeSession));
        if (token) {
          localStorage.setItem(TOKEN_KEY, token);
        }
      }
    } catch {
      // Ignore storage errors
    }
    global.dispatchEvent(new CustomEvent('floodguard-session-changed'));
  }

  async function apiRequest(url, options = {}) {
    const headers = {
      'Content-Type': 'application/json',
      ...(options.headers || {})
    };

    const token = getToken();
    if (token && !headers.Authorization) {
      headers.Authorization = `Bearer ${token}`;
    }

    const res = await fetch(url, {
      ...options,
      headers
    });

    let body = null;
    try {
      body = await res.json();
    } catch {
      body = null;
    }

    if (!res.ok) {
      if (res.status === 401 && token) {
        setSession(null);
      }
      const err = new Error((body && body.error) || `Request failed (${res.status})`);
      err.status = res.status;
      throw err;
    }

    return body;
  }

  // -------------------- SOS Endpoints --------------------

  async function listSOS() {
    return apiRequest('/api/sos', { method: 'GET' });
  }

  async function createSOS({ latitude, longitude, people_count, needs, message, victim_name, mobile_no }) {
    return apiRequest('/api/sos', {
      method: 'POST',
      body: JSON.stringify({
        latitude: Number(latitude),
        longitude: Number(longitude),
        people_count: Math.max(1, parseInt(people_count, 10) || 1),
        needs: Array.isArray(needs) ? needs : [],
        message: (message || '').trim(),
        victim_name: (victim_name || '').trim(),
        mobile_no: normalizeMobile(mobile_no)
      })
    });
  }

  async function updateSOSStatus(id, status) {
    return apiRequest(`/api/sos/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ status })
    });
  }

  async function retrySOSTelegram(id) {
    return apiRequest(`/api/sos/${encodeURIComponent(id)}/retry-telegram`, {
      method: 'POST'
    });
  }

  async function getHealth() {
    return apiRequest('/api/health', { method: 'GET' });
  }

  // -------------------- Donor Endpoints --------------------

  async function listDonations() {
    return apiRequest('/api/donors', { method: 'GET' });
  }

  async function createDonation(payload) {
    return apiRequest('/api/donors', {
      method: 'POST',
      body: JSON.stringify(payload)
    });
  }

  // -------------------- Auth Endpoints (Mobile + Password) --------------------

  async function registerUser({ mobile_no, password, org_name, role }) {
    const data = await apiRequest('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        mobile_no: normalizeMobile(mobile_no),
        password,
        org_name: (org_name || '').trim(),
        role: role || 'NGO Staff'
      })
    });
    setSession(data.user, data.token);
    return data.user;
  }

  async function loginUser(mobile_no, password) {
    const data = await apiRequest('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({
        mobile_no: normalizeMobile(mobile_no),
        password
      })
    });
    setSession(data.user, data.token);
    return data.user;
  }

  async function refreshSession() {
    if (!getToken()) return null;
    try {
      const data = await apiRequest('/api/auth/me', { method: 'GET' });
      if (data && data.user) {
        setSession(data.user, getToken());
        return data.user;
      }
      return null;
    } catch {
      return null;
    }
  }

  // -------------------- Server-Sent Events (/api/stream) --------------------

  function ensureStream() {
    if (eventSource || typeof global.EventSource !== 'function') return;
    eventSource = new global.EventSource('/api/stream');

    ['sos_created', 'sos_updated', 'donor_created'].forEach((eventName) => {
      eventSource.addEventListener(eventName, (event) => {
        try {
          const data = JSON.parse(event.data);
          streamListeners.forEach((cb) => cb(eventName, data));
        } catch {
          // Ignore malformed event payloads
        }
      });
    });

    eventSource.onerror = () => {
      // Browser EventSource automatically reconnects; 4s polling also backs it up
    };
  }

  function subscribeStream(callback) {
    ensureStream();
    streamListeners.add(callback);
    return () => {
      streamListeners.delete(callback);
    };
  }

  global.FloodStore = {
    normalizeMobile,
    computeSeverity,
    getToken,
    getSession,
    setSession,
    refreshSession,
    listSOS,
    createSOS,
    updateSOSStatus,
    retrySOSTelegram,
    getHealth,
    listDonations,
    createDonation,
    registerUser,
    loginUser,
    subscribeStream
  };
})(window);
