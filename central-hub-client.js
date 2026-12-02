(function () {
  'use strict';

  function apiBase() {
    return String(window.CENTRAL_HUB_API_BASE || 'https://vorratskompass-api.duckdns.org').trim().replace(/\/$/, '');
  }

  function configured() {
    return Boolean(apiBase());
  }

  async function accessToken() {
    const auth = window.angebotskuecheSupabaseSync;
    if (!auth?.getAccessToken) throw new Error('Supabase-Anmeldung ist für die VPS-API noch nicht verfügbar.');
    const token = await auth.getAccessToken();
    if (!token) throw new Error('Bitte zuerst in Supabase anmelden.');
    return token;
  }

  async function request(path, options) {
    if (!configured()) throw new Error('VPS-API ist in dieser Bereitstellung noch nicht konfiguriert.');
    const token = await accessToken();
    const init = { ...(options || {}), headers: { accept: 'application/json', ...(options?.headers || {}) } };
    init.headers.Authorization = `Bearer ${token}`;
    if (init.body && typeof init.body !== 'string') {
      init.body = JSON.stringify(init.body);
      init.headers['content-type'] = 'application/json';
    }
    const response = await fetch(`${apiBase()}${path}`, init);
    const text = await response.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = text; }
    if (!response.ok) {
      const detail = data?.detail || data?.message || `HTTP ${response.status}`;
      throw new Error(`VPS-API: ${detail}`);
    }
    return data;
  }

  window.centralHubClient = {
    isConfigured: configured,
    request,
    getStatus: () => request('/api/status'),
    listTasks: (params = '') => request(`/api/tasks${params ? `?${params}` : ''}`),
    getTask: id => request(`/api/tasks/${encodeURIComponent(id)}`),
    createTask: task => request('/api/tasks', { method: 'POST', body: task }),
    requestApproval: id => request(`/api/tasks/${encodeURIComponent(id)}/request-approval`, { method: 'POST' }),
    approveTask: (id, decision = {}) => request(`/api/tasks/${encodeURIComponent(id)}/approve`, { method: 'POST', body: decision }),
    rejectTask: (id, decision = {}) => request(`/api/tasks/${encodeURIComponent(id)}/reject`, { method: 'POST', body: decision }),
  };
})();
