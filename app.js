/* ==========================================================================
   Central de Relatórios e Normas — app.js
   JavaScript moderno (ES2020+), sem dependências além do supabase-js.
   ========================================================================== */
'use strict';

(() => {
  /* ======================================================================
     CONSTANTES E ESTADO
     ====================================================================== */
  const sb = window.sbClient;
  const AI_ENDPOINT = '/.netlify/functions/ai-assist';

  const NATUREZAS_PADRAO = ['Administrativa', 'Operacional', 'Técnica', 'Jurídica'];
  const TIPOS_RELATORIO_PADRAO = ['Relatório', 'REDS', 'BOS', 'Relatório Técnico', 'Ofício', 'Memorando', 'Texto', 'Documento'];
  const TIPOS_NORMA_PADRAO = [
    'Boletim Técnico', 'Diretriz', 'Instrução Conjunta', 'Memorando', 'Manual Técnico-Profissional',
    'Nota Técnica', 'Ofício', 'Instrução de Corregedoria', 'Lei Federal', 'Lei Estadual',
  ];
  const SECTIONS = ['rel-form', 'rel-list', 'mod-form', 'mod-list', 'normas'];
  const AI_LIMITS = { corrigir: 15000, reescrever: 8000 };

  const state = {
    user: null,
    loaded: { relatorios: false, modelos: false, normas: false },
    relatorios: [],
    modelos: [],
    normas: [],
    tiposNorma: [],
    editingRelId: null,
    editingModId: null,
    editingNormaId: null,
    relSnapshot: '',
    modSnapshot: '',
    normaSnapshot: '',
    section: 'rel-form',
    normasLayout: lsGet('normas-layout') === 'cards' ? 'cards' : 'list',
    recoveryMode: !!window.__AUTH_RECOVERY__,
  };

  const aiUndoStack = [];
  let secaoSeq = 0;

  /* ======================================================================
     UTILITÁRIOS
     ====================================================================== */
  function $(sel, root = document) { return root.querySelector(sel); }
  function $$(sel, root = document) { return Array.from(root.querySelectorAll(sel)); }

  function lsGet(k) { try { return localStorage.getItem(k); } catch { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch { /* armazenamento indisponível */ } }
  function lsDel(k) { try { localStorage.removeItem(k); } catch { /* armazenamento indisponível */ } }

  function esc(value) {
    return String(value ?? '').replace(/[&<>"']/g, (c) => (
      { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
    ));
  }

  /** Normaliza para busca: minúsculas e sem acentos. */
  function norm(value) {
    return String(value ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  }

  function icon(name) {
    return `<svg class="icon" aria-hidden="true"><use href="#i-${name}"></use></svg>`;
  }

  function debounce(fn, ms) {
    let t;
    return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
  }

  function todayISO() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  function fmtDateTime(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '—';
    return d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  }

  function fmtDate(isoDate) {
    if (!isoDate) return '';
    const [y, m, d] = String(isoDate).slice(0, 10).split('-');
    return y && m && d ? `${d}/${m}/${y}` : '';
  }

  function slugify(text) {
    return norm(text).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'relatorio';
  }

  function countWords(text) {
    const m = String(text).trim().match(/\S+/g);
    return m ? m.length : 0;
  }

  function plural(n, s, p) { return `${n.toLocaleString('pt-BR')} ${n === 1 ? s : p}`; }

  function truncate(text, max) {
    const t = String(text ?? '');
    return t.length > max ? `${t.slice(0, max).trimEnd()}…` : t;
  }

  function isHttpUrl(value) {
    if (!/^https?:\/\/\S+$/i.test(value || '')) return false;
    try {
      const u = new URL(value);
      return (u.protocol === 'http:' || u.protocol === 'https:') && !!u.hostname;
    } catch { return false; }
  }

  function isEmail(value) { return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value); }

  function normalizeNewlines(t) { return String(t ?? '').replace(/\r\n?/g, '\n'); }

  /** Mantém os espaços/quebras do início e do fim do trecho original. */
  function keepEdgeWhitespace(original, replacement) {
    const lead = original.match(/^\s*/)[0];
    const trail = original.match(/\s*$/)[0];
    return lead + normalizeNewlines(replacement).trim() + trail;
  }

  function localeSort(arr) { return arr.sort((a, b) => a.localeCompare(b, 'pt-BR', { sensitivity: 'base' })); }

  function uniqueCI(list) {
    const seen = new Set();
    const out = [];
    list.forEach((v) => {
      const val = String(v ?? '').trim();
      const k = norm(val);
      if (val && !seen.has(k)) { seen.add(k); out.push(val); }
    });
    return out;
  }

  async function copyText(text) {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch { /* tenta o método alternativo */ }
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.top = '-9999px';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch { return false; }
  }

  /* ======================================================================
     FEEDBACK VISUAL: toasts, loading, modal, confirmação
     ====================================================================== */
  function toast(message, type = 'info', ms = 4200) {
    const root = $('#toasts');
    const el = document.createElement('div');
    const iconName = { success: 'check', error: 'alert', warning: 'alert', info: 'info' }[type] || 'info';
    el.className = `toast toast-${type}`;
    el.setAttribute('role', type === 'error' ? 'alert' : 'status');
    el.innerHTML = `${icon(iconName)}<span>${esc(message)}</span><button type="button" class="toast-close" aria-label="Fechar notificação">${icon('x')}</button>`;
    root.appendChild(el);
    while (root.children.length > 3) root.firstElementChild.remove();
    requestAnimationFrame(() => el.classList.add('show'));
    let closed = false;
    const close = () => {
      if (closed) return;
      closed = true;
      el.classList.remove('show');
      setTimeout(() => el.remove(), 250);
    };
    el.querySelector('.toast-close').addEventListener('click', close);
    setTimeout(close, ms);
  }

  async function withLoading(btn, fn) {
    if (!btn) return fn();
    if (btn.classList.contains('loading')) return undefined;
    const wasDisabled = btn.disabled;
    btn.classList.add('loading');
    btn.disabled = true;
    btn.setAttribute('aria-busy', 'true');
    try {
      return await fn();
    } finally {
      btn.classList.remove('loading');
      btn.disabled = wasDisabled;
      btn.removeAttribute('aria-busy');
    }
  }

  let modalLastFocus = null;

  function openModal({ title, body, actions = [], size = 'md', onClose }) {
    const modal = $('#modal');
    if (!modal.hidden) closeModal(true);
    $('#modal-title').textContent = title;

    const bodyEl = $('#modal-body');
    bodyEl.innerHTML = '';
    if (typeof body === 'string') bodyEl.innerHTML = body;
    else if (body) bodyEl.appendChild(body);

    const foot = $('#modal-foot');
    foot.innerHTML = '';
    actions.forEach((a) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `btn ${a.className || 'btn-secondary'}`;
      btn.innerHTML = `${a.icon ? icon(a.icon) : ''}<span>${esc(a.label)}</span>`;
      if (a.autofocus) btn.dataset.autofocus = '';
      btn.addEventListener('click', () => a.onClick && a.onClick(btn));
      foot.appendChild(btn);
    });

    modal.querySelector('.modal-panel').dataset.size = size;
    modal._onClose = onClose || null;
    modalLastFocus = document.activeElement;
    modal.hidden = false;
    document.body.classList.add('no-scroll');
    hidePopover();

    requestAnimationFrame(() => {
      const target = modal.querySelector('[data-autofocus]') || foot.querySelector('.btn-primary, .btn-danger') || foot.querySelector('button');
      if (target) target.focus();
    });
  }

  function closeModal(silent = false) {
    const modal = $('#modal');
    if (modal.hidden) return;
    modal.hidden = true;
    document.body.classList.remove('no-scroll');
    const cb = modal._onClose;
    modal._onClose = null;
    if (cb) cb();
    if (!silent && modalLastFocus && typeof modalLastFocus.focus === 'function' && document.body.contains(modalLastFocus)) {
      modalLastFocus.focus();
    }
  }

  function confirmDialog({ title = 'Confirmar ação', message, confirmText = 'Confirmar', danger = false }) {
    return new Promise((resolve) => {
      let done = false;
      const finish = (v) => { if (!done) { done = true; resolve(v); } };
      openModal({
        title,
        size: 'sm',
        body: `<p class="confirm-msg">${esc(message)}</p>`,
        onClose: () => finish(false),
        actions: [
          { label: 'Cancelar', className: 'btn-ghost', onClick: () => closeModal() },
          {
            label: confirmText,
            className: danger ? 'btn-danger' : 'btn-primary',
            icon: danger ? 'trash' : null,
            onClick: () => { finish(true); closeModal(); },
          },
        ],
      });
    });
  }

  function promptDialog({ title, label, placeholder = '', confirmText = 'Salvar', maxLength = 100, validate }) {
    return new Promise((resolve) => {
      let done = false;
      const finish = (v) => { if (!done) { done = true; resolve(v); } };

      const form = document.createElement('form');
      form.noValidate = true;
      form.innerHTML = `
        <div class="field">
          <label class="label" for="prompt-input">${esc(label)}</label>
          <input class="input" id="prompt-input" maxlength="${maxLength}" placeholder="${esc(placeholder)}" autocomplete="off" data-autofocus>
          <p class="field-error" id="prompt-error"></p>
        </div>`;
      const input = form.querySelector('input');

      const submit = () => {
        const value = input.value.trim().replace(/\s+/g, ' ');
        const error = validate ? validate(value) : (!value ? 'Campo obrigatório.' : null);
        if (error) {
          form.querySelector('#prompt-error').textContent = error;
          input.classList.add('invalid');
          input.focus();
          return;
        }
        finish(value);
        closeModal();
      };

      form.addEventListener('submit', (e) => { e.preventDefault(); submit(); });
      input.addEventListener('input', () => {
        input.classList.remove('invalid');
        form.querySelector('#prompt-error').textContent = '';
      });

      openModal({
        title,
        size: 'sm',
        body: form,
        onClose: () => finish(null),
        actions: [
          { label: 'Cancelar', className: 'btn-ghost', onClick: () => closeModal() },
          { label: confirmText, className: 'btn-primary', icon: 'check', onClick: submit },
        ],
      });
    });
  }

  /* ---------- Erros de campos ---------- */
  function setFieldError(input, message) {
    if (!input) return;
    input.classList.toggle('invalid', !!message);
    input.setAttribute('aria-invalid', message ? 'true' : 'false');
    const field = input.closest('.field');
    const err = field && field.querySelector('.field-error');
    if (err) err.textContent = message || '';
  }

  function clearFieldErrors(root) {
    $$('.invalid', root).forEach((el) => setFieldError(el, ''));
    $$('.field-error', root).forEach((el) => { el.textContent = ''; });
  }

  /* ---------- Mensagens de erro amigáveis ---------- */
  function dbErrorMessage(err) {
    if (!err) return 'Erro desconhecido.';
    const code = err.code || '';
    const msg = err.message || String(err);
    if (code === '42P01' || code === 'PGRST205' || /does not exist|Could not find the table/i.test(msg)) {
      return 'Tabela não encontrada no banco. Execute o script schema.sql no SQL Editor do Supabase.';
    }
    if (code === '23505') return 'Já existe um registro igual.';
    if (code === '42501' || /row-level security|permission denied/i.test(msg)) return 'Permissão negada pelas regras de segurança do banco.';
    if (code === '23514') return 'Dados inválidos: verifique os campos e tente novamente.';
    if (code === 'PGRST301' || /JWT/i.test(msg)) return 'Sua sessão expirou. Entre novamente.';
    if (/Failed to fetch|NetworkError|Load failed/i.test(msg)) return 'Falha de conexão. Verifique sua internet e tente novamente.';
    return msg;
  }

  function authErrorMessage(err) {
    const code = (err && err.code) || '';
    const msg = (err && err.message) || '';
    const map = {
      invalid_credentials: 'E-mail ou senha incorretos.',
      email_not_confirmed: 'Seu e-mail ainda não foi confirmado. Verifique sua caixa de entrada (e a pasta de spam).',
      user_already_exists: 'Este e-mail já está cadastrado. Use “Entrar” ou “Esqueci minha senha”.',
      email_exists: 'Este e-mail já está cadastrado. Use “Entrar” ou “Esqueci minha senha”.',
      weak_password: 'Senha fraca. Use ao menos 8 caracteres, combinando letras e números.',
      over_email_send_rate_limit: 'Muitos e-mails enviados em pouco tempo. Aguarde alguns minutos e tente novamente.',
      over_request_rate_limit: 'Muitas tentativas seguidas. Aguarde um momento e tente novamente.',
      email_address_invalid: 'Endereço de e-mail inválido.',
      same_password: 'A nova senha precisa ser diferente da senha atual.',
      signup_disabled: 'O cadastro de novos usuários está desativado.',
      session_not_found: 'Sessão expirada. Solicite um novo link de redefinição.',
    };
    if (map[code]) return map[code];
    if (/Invalid login credentials/i.test(msg)) return map.invalid_credentials;
    if (/Email not confirmed/i.test(msg)) return map.email_not_confirmed;
    if (/already registered|already exists/i.test(msg)) return map.user_already_exists;
    if (/Password should|weak/i.test(msg)) return map.weak_password;
    if (/rate limit/i.test(msg)) return map.over_request_rate_limit;
    if (/should be different/i.test(msg)) return map.same_password;
    if (/Failed to fetch|NetworkError|Load failed/i.test(msg)) return 'Falha de conexão. Verifique sua internet.';
    return msg || 'Não foi possível concluir a operação. Tente novamente.';
  }

  /* ======================================================================
     TEMA
     ====================================================================== */
  function toggleTheme() {
    const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    lsSet('theme', next);
  }

  /* ======================================================================
     VIEWS GERAIS
     ====================================================================== */
  function showView(view) {
    $('#boot-screen').hidden = view !== 'boot';
    $('#config-error').hidden = view !== 'config';
    $('#auth-view').hidden = view !== 'auth';
    $('#app-view').hidden = view !== 'app';
  }

  /* ======================================================================
     AUTENTICAÇÃO
     ====================================================================== */
  function setAuthMsg(message, type = 'error') {
    const el = $('#auth-msg');
    el.textContent = message || '';
    el.className = `form-msg ${message ? type : ''}`;
    el.hidden = !message;
  }

  function showAuthPanel(name) {
    ['login', 'signup', 'forgot', 'reset'].forEach((n) => { $(`#${n}-form`).hidden = n !== name; });
    $('.auth-tabs').hidden = name === 'forgot' || name === 'reset';
    $$('[data-auth-tab]').forEach((t) => {
      const on = t.dataset.authTab === name;
      t.classList.toggle('active', on);
      t.setAttribute('aria-selected', String(on));
    });
    setAuthMsg('');
    clearFieldErrors($('#auth-view'));
    const first = $(`#${name}-form input`);
    if (first) setTimeout(() => first.focus(), 30);
  }

  function passwordProblem(pwd) {
    if (pwd.length < 8) return 'A senha deve ter ao menos 8 caracteres.';
    if (!/[A-Za-zÀ-ÿ]/.test(pwd) || !/\d/.test(pwd)) return 'A senha deve combinar letras e números.';
    return null;
  }

  function updatePassMeter() {
    const pwd = $('#signup-password').value;
    let score = 0;
    if (pwd.length >= 8) score++;
    if (pwd.length >= 12) score++;
    if (/[a-z]/.test(pwd) && /[A-Z]/.test(pwd)) score++;
    if (/\d/.test(pwd)) score++;
    if (/[^A-Za-z0-9]/.test(pwd)) score++;
    const bar = $('#pass-meter-bar');
    const levels = [
      { w: '8%', c: 'var(--danger)', t: 'Use ao menos 8 caracteres, com letras e números.' },
      { w: '25%', c: 'var(--danger)', t: 'Senha fraca.' },
      { w: '50%', c: '#d97706', t: 'Senha razoável.' },
      { w: '75%', c: '#65a30d', t: 'Senha boa.' },
      { w: '90%', c: 'var(--success)', t: 'Senha forte.' },
      { w: '100%', c: 'var(--success)', t: 'Senha muito forte.' },
    ];
    const lv = pwd ? levels[score] : { w: '0', c: 'transparent', t: levels[0].t };
    bar.style.width = lv.w;
    bar.style.backgroundColor = lv.c;
    $('#pass-hint').textContent = lv.t;
  }

  async function handleLogin(e) {
    e.preventDefault();
    setAuthMsg('');
    const emailEl = $('#login-email');
    const passEl = $('#login-password');
    const email = emailEl.value.trim();
    const password = passEl.value;
    clearFieldErrors($('#login-form'));

    if (!isEmail(email)) { setFieldError(emailEl, ''); emailEl.classList.add('invalid'); setAuthMsg('Informe um e-mail válido.'); emailEl.focus(); return; }
    if (!password) { passEl.classList.add('invalid'); setAuthMsg('Informe sua senha.'); passEl.focus(); return; }

    await withLoading($('#login-submit'), async () => {
      const { error } = await sb.auth.signInWithPassword({ email, password });
      if (error) {
        setAuthMsg(authErrorMessage(error));
        passEl.select();
      }
    });
  }

  async function handleSignup(e) {
    e.preventDefault();
    setAuthMsg('');
    const emailEl = $('#signup-email');
    const passEl = $('#signup-password');
    const confEl = $('#signup-confirm');
    const email = emailEl.value.trim();
    const password = passEl.value;
    clearFieldErrors($('#signup-form'));

    if (!isEmail(email)) { emailEl.classList.add('invalid'); setAuthMsg('Informe um e-mail válido.'); emailEl.focus(); return; }
    const problem = passwordProblem(password);
    if (problem) { passEl.classList.add('invalid'); setAuthMsg(problem); passEl.focus(); return; }
    if (password !== confEl.value) { confEl.classList.add('invalid'); setAuthMsg('As senhas não conferem.'); confEl.focus(); return; }

    await withLoading($('#signup-submit'), async () => {
      const { data, error } = await sb.auth.signUp({
        email,
        password,
        options: { emailRedirectTo: window.location.origin },
      });
      if (error) { setAuthMsg(authErrorMessage(error)); return; }

      // Com a proteção contra enumeração de e-mails, o Supabase retorna um usuário
      // sem "identities" quando o e-mail já existe.
      if (data && data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
        setAuthMsg('Este e-mail já está cadastrado. Use “Entrar” ou “Esqueci minha senha”.');
        return;
      }
      if (data && data.session) {
        toast('Conta criada com sucesso! Bem-vindo(a).', 'success');
        return; // onAuthStateChange abre o painel
      }
      $('#signup-form').reset();
      updatePassMeter();
      showAuthPanel('login');
      $('#login-email').value = email;
      setAuthMsg('Conta criada! Enviamos um e-mail de confirmação. Clique no link recebido e depois faça login.', 'success');
    });
  }

  async function handleForgot(e) {
    e.preventDefault();
    const emailEl = $('#forgot-email');
    const email = emailEl.value.trim();
    clearFieldErrors($('#forgot-form'));
    if (!isEmail(email)) { emailEl.classList.add('invalid'); setAuthMsg('Informe um e-mail válido.'); emailEl.focus(); return; }

    await withLoading($('#forgot-submit'), async () => {
      const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: window.location.origin });
      if (error) { setAuthMsg(authErrorMessage(error)); return; }
      setAuthMsg('Se este e-mail estiver cadastrado, você receberá um link para redefinir a senha em instantes. Verifique também o spam.', 'success');
    });
  }

  async function handleReset(e) {
    e.preventDefault();
    const passEl = $('#reset-password');
    const confEl = $('#reset-confirm');
    clearFieldErrors($('#reset-form'));
    const problem = passwordProblem(passEl.value);
    if (problem) { passEl.classList.add('invalid'); setAuthMsg(problem); passEl.focus(); return; }
    if (passEl.value !== confEl.value) { confEl.classList.add('invalid'); setAuthMsg('As senhas não conferem.'); confEl.focus(); return; }

    await withLoading($('#reset-submit'), async () => {
      const { error } = await sb.auth.updateUser({ password: passEl.value });
      if (error) { setAuthMsg(authErrorMessage(error)); return; }
      state.recoveryMode = false;
      $('#reset-form').reset();
      try { history.replaceState(null, '', window.location.pathname); } catch { /* ignora */ }
      toast('Senha alterada com sucesso!', 'success');
      const { data } = await sb.auth.getSession();
      if (data && data.session) onSignedIn(data.session);
      else showAuthPanel('login');
    });
  }

  async function handleLogout() {
    const btn = $('#logout-btn');
    await withLoading(btn, async () => {
      const { error } = await sb.auth.signOut();
      if (error) {
        // Mesmo com erro de rede, encerra a sessão local
        await sb.auth.signOut({ scope: 'local' }).catch(() => {});
      }
    });
    onSignedOut();
  }

  async function onSignedIn(session) {
    if (!session || !session.user) return;
    if (state.user && state.user.id === session.user.id) return; // já carregado

    state.user = session.user;
    $('#user-email').textContent = session.user.email || '';
    $('#user-email').title = session.user.email || '';
    showView('app');

    const initialSection = SECTIONS.includes(lsGet('last-section')) ? lsGet('last-section') : 'rel-form';
    resetRelForm({ keepDraft: true });
    resetModForm();
    renderLoadingStates();
    showSection(initialSection, { skipRefresh: true });

    await Promise.allSettled([loadRelatorios(), loadModelos(), loadNormas(), loadTiposNorma()]);
    restoreDraft();
  }

  function onSignedOut() {
    state.user = null;
    state.relatorios = [];
    state.modelos = [];
    state.normas = [];
    state.tiposNorma = [];
    state.loaded = { relatorios: false, modelos: false, normas: false };
    state.editingRelId = null;
    state.editingModId = null;
    state.editingNormaId = null;
    aiUndoStack.length = 0;
    closeModal(true);
    hidePopover();
    closeDrawer();
    resetRelForm({ keepDraft: true });
    resetModForm();
    closeNormaForm();
    $('#login-form').reset();
    showView('auth');
    showAuthPanel('login');
  }

  /* ======================================================================
     NAVEGAÇÃO
     ====================================================================== */
  function showSection(name, { skipRefresh = false } = {}) {
    if (!SECTIONS.includes(name)) name = 'rel-form';
    state.section = name;
    $$('.section').forEach((s) => { s.hidden = s.dataset.section !== name; });
    $$('.nav-item').forEach((b) => {
      const on = b.dataset.nav === name;
      b.classList.toggle('active', on);
      if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    });
    lsSet('last-section', name);
    closeDrawer();
    hidePopover();
    window.scrollTo({ top: 0 });

    if (skipRefresh || !state.user) return;
    // Recarrega silenciosamente para refletir alterações feitas em outros dispositivos
    if (name === 'rel-list') loadRelatorios(true);
    if (name === 'mod-list') loadModelos(true);
    if (name === 'normas') { loadNormas(true); loadTiposNorma(); }
  }

  function openDrawer() {
    document.body.classList.add('drawer-open');
    $('#drawer-overlay').hidden = false;
    $('#menu-btn').setAttribute('aria-expanded', 'true');
    const first = $('#sidebar .nav-item.active') || $('#sidebar .nav-item');
    if (first) first.focus();
  }

  function closeDrawer() {
    if (!document.body.classList.contains('drawer-open')) return;
    document.body.classList.remove('drawer-open');
    $('#drawer-overlay').hidden = true;
    $('#menu-btn').setAttribute('aria-expanded', 'false');
  }

  function updateNavCounts() {
    $('#nav-count-rel').textContent = state.loaded.relatorios ? String(state.relatorios.length) : '';
    $('#nav-count-mod').textContent = state.loaded.modelos ? String(state.modelos.length) : '';
    $('#nav-count-normas').textContent = state.loaded.normas ? String(state.normas.length) : '';
  }

  function renderLoadingStates() {
    const loading = `<div class="loading-state"><div class="spinner" aria-hidden="true"></div><span>Carregando…</span></div>`;
    $('#rel-list').innerHTML = loading;
    $('#mod-list').innerHTML = loading;
    $('#norma-list').innerHTML = loading;
  }

  /* ======================================================================
     IA — RASTREAMENTO DE SELEÇÃO, CORREÇÃO E REESCRITA
     ====================================================================== */

  /** Guarda selectionStart/selectionEnd para não perder a seleção ao clicar em botões. */
  function trackSelection(ta) {
    const update = () => { ta._sel = { start: ta.selectionStart, end: ta.selectionEnd }; };
    ['select', 'mouseup', 'keyup', 'input', 'focus', 'touchend'].forEach((ev) => ta.addEventListener(ev, update));
    ta._sel = { start: 0, end: 0 };
    ta.dataset.aiTracked = '1';
  }

  // Seleção por toque (mobile) dispara "selectionchange" no documento
  document.addEventListener('selectionchange', () => {
    const el = document.activeElement;
    if (el && el.tagName === 'TEXTAREA' && el.dataset.aiTracked) {
      el._sel = { start: el.selectionStart, end: el.selectionEnd };
    }
  });

  async function callAI(action, texto) {
    const { data } = await sb.auth.getSession();
    const token = data && data.session && data.session.access_token;
    if (!token) throw new Error('Sessão expirada. Entre novamente.');

    let res;
    try {
      res = await fetch(AI_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ action, texto }),
      });
    } catch {
      throw new Error('Não foi possível contatar o serviço de IA. Verifique sua conexão (em ambiente local, rode com “netlify dev”).');
    }

    let json = null;
    try { json = await res.json(); } catch { json = null; }

    if (!res.ok) {
      if (res.status === 404) throw new Error('Função de IA não encontrada. Verifique o deploy das Netlify Functions.');
      if (res.status === 401) throw new Error((json && json.error) || 'Sessão expirada. Entre novamente.');
      throw new Error((json && json.error) || `Erro no serviço de IA (${res.status}).`);
    }
    if (!json) throw new Error('Resposta inválida do serviço de IA.');
    return json;
  }

  function aiTextarea(btn) {
    if (btn.id === 'rel-spell' || btn.id === 'rel-rewrite') return $('#rel-corpo');
    const secao = btn.closest('.secao');
    return secao ? secao.querySelector('.sec-conteudo') : null;
  }

  async function aiCorrect(ta, btn) {
    hidePopover();
    const sel = ta._sel || { start: 0, end: 0 };
    const hasSelection = sel.end > sel.start;
    const start = hasSelection ? sel.start : 0;
    const end = hasSelection ? sel.end : ta.value.length;
    const original = ta.value.slice(start, end);

    if (!original.trim()) {
      toast(hasSelection ? 'O trecho selecionado está vazio.' : 'Não há texto para corrigir.', 'warning');
      ta.focus();
      return;
    }
    if (original.length > AI_LIMITS.corrigir) {
      toast(`Texto muito longo para correção de uma só vez (máx. ${AI_LIMITS.corrigir.toLocaleString('pt-BR')} caracteres). Selecione uma parte do texto.`, 'warning', 6000);
      return;
    }

    await withLoading(btn, async () => {
      try {
        const result = await callAI('corrigir', original);
        const corrected = keepEdgeWhitespace(original, result.texto || '');
        if (!corrected.trim()) throw new Error('A IA não retornou texto corrigido.');
        if (corrected === original) {
          toast('Nenhuma correção necessária. O texto já está adequado.', 'success');
          return;
        }
        if (applyAIReplacement(ta, start, end, original, corrected)) {
          toast(`${hasSelection ? 'Trecho corrigido' : 'Texto corrigido'}. Use Ctrl+Z ou “Desfazer IA” para reverter.`, 'success');
        }
      } catch (err) {
        toast(err.message, 'error', 6000);
      }
    });
  }

  async function aiRewrite(ta, btn) {
    hidePopover();
    const sel = ta._sel || { start: 0, end: 0 };
    if (sel.end <= sel.start) {
      toast('Selecione um trecho ou parágrafo no texto antes de clicar em “Reescrever com IA”.', 'warning');
      ta.focus();
      return;
    }
    const range = { start: sel.start, end: sel.end, original: ta.value.slice(sel.start, sel.end) };
    if (!range.original.trim()) {
      toast('O trecho selecionado está vazio. Selecione um parágrafo com texto.', 'warning');
      return;
    }
    if (range.original.length > AI_LIMITS.reescrever) {
      toast(`Trecho muito longo para reescrita (máx. ${AI_LIMITS.reescrever.toLocaleString('pt-BR')} caracteres). Selecione um parágrafo menor.`, 'warning', 6000);
      return;
    }

    await withLoading(btn, async () => {
      try {
        const result = await callAI('reescrever', range.original);
        const opcoes = (result.opcoes || []).filter((o) => o && o.texto).slice(0, 3);
        if (opcoes.length === 0) throw new Error('A IA não retornou sugestões. Tente novamente.');
        showRewritePopover(ta, btn, range, opcoes);
      } catch (err) {
        toast(err.message, 'error', 6000);
      }
    });
  }

  /**
   * Substitui exatamente o intervalo [start, end) preservando o restante do texto.
   * Usa execCommand('insertText') para que o Ctrl+Z nativo funcione; se o navegador
   * não suportar, usa setRangeText. Também registra no histórico de "Desfazer IA".
   */
  function applyAIReplacement(ta, start, end, original, newText) {
    let s = start;
    let e = end;
    if (ta.value.slice(s, e) !== original) {
      const idx = ta.value.indexOf(original);
      if (idx === -1) {
        toast('O texto foi alterado depois da seleção. Selecione o trecho novamente e repita a operação.', 'error', 6000);
        return false;
      }
      s = idx;
      e = idx + original.length;
    }

    const text = normalizeNewlines(newText);
    const before = ta.value;

    ta.focus();
    ta.setSelectionRange(s, e);
    let ok = false;
    try { ok = document.execCommand('insertText', false, text); } catch { ok = false; }

    const expected = before.slice(0, s) + text + before.slice(e);
    if (!ok || ta.value !== expected) {
      ta.value = before;
      ta.setRangeText(text, s, e, 'end');
      ta.dispatchEvent(new Event('input', { bubbles: true }));
    }

    ta.setSelectionRange(s, s + text.length);
    ta._sel = { start: s, end: s + text.length };

    aiUndoStack.push({ ta, before, after: ta.value, selStart: s, selEnd: e });
    if (aiUndoStack.length > 40) aiUndoStack.shift();
    updateUndoButtons();
    return true;
  }

  async function undoLastAI(scope) {
    for (let i = aiUndoStack.length - 1; i >= 0; i--) {
      const item = aiUndoStack[i];
      if (!document.body.contains(item.ta)) { aiUndoStack.splice(i, 1); continue; }
      if (!scope.contains(item.ta)) continue;

      if (item.ta.value !== item.after) {
        const ok = await confirmDialog({
          title: 'Desfazer alteração da IA?',
          message: 'O texto foi editado depois da última alteração da IA. Desfazer restaurará a versão anterior à IA e descartará essas edições posteriores.',
          confirmText: 'Desfazer mesmo assim',
        });
        if (!ok) return;
      }

      aiUndoStack.splice(i, 1);
      item.ta.value = item.before;
      item.ta.focus();
      item.ta.setSelectionRange(item.selStart, item.selEnd);
      item.ta._sel = { start: item.selStart, end: item.selEnd };
      item.ta.dispatchEvent(new Event('input', { bubbles: true }));
      updateUndoButtons();
      toast('Última alteração da IA desfeita.', 'info');
      return;
    }
    updateUndoButtons();
    toast('Não há alterações da IA para desfazer.', 'info');
  }

  function updateUndoButtons() {
    for (let i = aiUndoStack.length - 1; i >= 0; i--) {
      if (!document.body.contains(aiUndoStack[i].ta)) aiUndoStack.splice(i, 1);
    }
    $('#rel-undo').disabled = !aiUndoStack.some((it) => $('#rel-form').contains(it.ta));
    $('#mod-undo').disabled = !aiUndoStack.some((it) => $('#mod-form').contains(it.ta));
  }

  function clearUndoFor(ta) {
    for (let i = aiUndoStack.length - 1; i >= 0; i--) {
      if (aiUndoStack[i].ta === ta) aiUndoStack.splice(i, 1);
    }
    updateUndoButtons();
  }

  /* ---------- Popover (menu suspenso) com as 3 variações ---------- */
  function showRewritePopover(ta, anchor, range, opcoes) {
    const pop = $('#ai-popover');
    pop.innerHTML = `
      <div class="pop-head">
        <div>
          <strong>${icon('sparkles')} Sugestões da IA</strong>
          <span class="muted">Clique em uma opção para substituir o trecho selecionado.</span>
        </div>
        <button type="button" class="btn-icon sm" data-pop-close aria-label="Fechar sugestões">${icon('x')}</button>
      </div>
      <div class="pop-original">
        <span class="label-sm">Trecho original</span>
        <p>${esc(truncate(range.original.trim(), 260))}</p>
      </div>
      <div class="pop-options">
        ${opcoes.map((o, i) => `
          <button type="button" class="pop-option" data-idx="${i}">
            <span class="pop-label">Opção ${i + 1}: ${esc(o.rotulo || '')}</span>
            <span class="pop-text">${esc(o.texto)}</span>
          </button>`).join('')}
      </div>`;

    pop._anchor = anchor;
    pop.hidden = false;
    positionPopover(pop, anchor);

    pop.querySelector('[data-pop-close]').addEventListener('click', () => { hidePopover(); ta.focus(); });
    $$('.pop-option', pop).forEach((b) => {
      b.addEventListener('click', () => {
        const opt = opcoes[Number(b.dataset.idx)];
        const replacement = keepEdgeWhitespace(range.original, opt.texto);
        hidePopover();
        if (applyAIReplacement(ta, range.start, range.end, range.original, replacement)) {
          toast('Trecho substituído. Use Ctrl+Z ou “Desfazer IA” para reverter.', 'success');
        }
      });
    });

    const first = pop.querySelector('.pop-option');
    if (first) first.focus({ preventScroll: true });
  }

  function positionPopover(pop, anchor) {
    if (window.matchMedia('(max-width: 720px)').matches) {
      pop.classList.add('sheet');
      pop.style.left = '';
      pop.style.top = '';
      pop.style.width = '';
      return;
    }
    pop.classList.remove('sheet');
    const r = anchor.getBoundingClientRect();
    const width = Math.min(560, window.innerWidth - 24);
    pop.style.width = `${width}px`;

    let left = r.left + window.scrollX;
    const maxLeft = window.scrollX + window.innerWidth - 12 - width;
    left = Math.max(window.scrollX + 12, Math.min(left, maxLeft));

    const h = pop.offsetHeight;
    const below = window.innerHeight - r.bottom;
    let top;
    if (below >= h + 16 || below >= r.top) top = r.bottom + window.scrollY + 8;
    else top = r.top + window.scrollY - h - 8;
    top = Math.max(window.scrollY + 8, top);

    pop.style.left = `${left}px`;
    pop.style.top = `${top}px`;
  }

  function hidePopover() {
    const pop = $('#ai-popover');
    if (!pop || pop.hidden) return;
    pop.hidden = true;
    pop.innerHTML = '';
    pop._anchor = null;
  }

  /* ======================================================================
     CADASTRAR RELATÓRIO
     ====================================================================== */
  function relEls() {
    return { titulo: $('#rel-titulo'), natureza: $('#rel-natureza'), tipo: $('#rel-tipo'), corpo: $('#rel-corpo') };
  }

  function relFormData() {
    const e = relEls();
    return {
      titulo: e.titulo.value.trim(),
      natureza: e.natureza.value.trim(),
      tipo_relatorio: e.tipo.value.trim(),
      conteudo: e.corpo.value,
    };
  }

  function serializeRel(d) {
    return JSON.stringify([
      String(d.titulo || '').trim(), String(d.natureza || '').trim(),
      String(d.tipo_relatorio || '').trim(), String(d.conteudo || ''),
    ]);
  }
  const EMPTY_REL = serializeRel({});

  function relFormDirty() { return serializeRel(relFormData()) !== state.relSnapshot; }
  function relFormHasContent() { return serializeRel(relFormData()) !== EMPTY_REL; }

  function setRelForm(data, editingId) {
    const e = relEls();
    e.titulo.value = data.titulo || '';
    e.natureza.value = data.natureza || '';
    e.tipo.value = data.tipo_relatorio || '';
    e.corpo.value = data.conteudo || '';
    e.corpo._sel = { start: 0, end: 0 };
    state.editingRelId = editingId || null;
    state.relSnapshot = serializeRel(data);
    clearFieldErrors($('#rel-form'));
    clearAttention();
    updateRelMode();
    updateCounter();
    syncQuickChips();
  }

  function resetRelForm({ keepDraft = false } = {}) {
    setRelForm({}, null);
    clearUndoFor($('#rel-corpo'));
    if (!keepDraft) clearDraft();
    setDraftStatus('');
  }

  function updateRelMode() {
    const editing = !!state.editingRelId;
    $('#rel-form-title').textContent = editing ? 'Editar Relatório' : 'Cadastrar Relatório';
    $('#rel-save .btn-label').textContent = editing ? 'Atualizar Relatório' : 'Salvar';
    $('#rel-edit-banner').hidden = !editing;
    if (editing) {
      const r = state.relatorios.find((x) => x.id === state.editingRelId);
      $('#rel-edit-name').textContent = r ? r.titulo : $('#rel-titulo').value;
    }
  }

  function updateCounter() {
    const text = $('#rel-corpo').value;
    $('#rel-counter').textContent = `${plural(text.length, 'caractere', 'caracteres')} · ${plural(countWords(text), 'palavra', 'palavras')}`;
  }

  function syncQuickChips() {
    const tipo = norm($('#rel-tipo').value.trim());
    $$('.chip[data-quick]').forEach((c) => {
      const on = !!tipo && norm(c.dataset.quick) === tipo;
      c.classList.toggle('active', on);
      c.setAttribute('aria-pressed', String(on));
    });
  }

  function addAttention() {
    ['#rel-natureza', '#rel-tipo'].forEach((sel) => {
      const input = $(sel);
      if (!input.value.trim()) input.closest('.field').classList.add('attention');
    });
  }

  function clearAttention() {
    $$('#rel-form .field.attention').forEach((f) => f.classList.remove('attention'));
  }

  function refreshDatalists() {
    const naturezas = localeSort(uniqueCI([...NATUREZAS_PADRAO, ...state.relatorios.map((r) => r.natureza)]));
    const tipos = localeSort(uniqueCI([...TIPOS_RELATORIO_PADRAO, ...state.relatorios.map((r) => r.tipo_relatorio)]));
    $('#natureza-list').innerHTML = naturezas.map((n) => `<option value="${esc(n)}"></option>`).join('');
    $('#tipo-list').innerHTML = tipos.map((t) => `<option value="${esc(t)}"></option>`).join('');
  }

  /* ---------- Rascunho automático (localStorage) ---------- */
  function draftKey() { return state.user ? `rel-draft:${state.user.id}` : null; }

  function clearDraft() {
    const k = draftKey();
    if (k) lsDel(k);
  }

  function setDraftStatus(text) {
    $('#draft-status').textContent = text || 'Selecione um trecho para reescrever ou corrigir apenas ele. Atalho: Ctrl+S salva.';
  }

  const saveDraft = debounce(() => {
    const k = draftKey();
    if (!k) return;
    if (!relFormDirty()) {
      lsDel(k);
      setDraftStatus('');
      return;
    }
    lsSet(k, JSON.stringify({ ...relFormData(), editingId: state.editingRelId, savedAt: Date.now() }));
    const hora = new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    setDraftStatus(`Rascunho salvo automaticamente neste navegador às ${hora}.`);
  }, 600);

  function restoreDraft() {
    const k = draftKey();
    if (!k) return;
    const raw = lsGet(k);
    if (!raw) return;
    try {
      const d = JSON.parse(raw);
      if (!d || typeof d !== 'object') throw new Error('rascunho inválido');
      const record = d.editingId ? state.relatorios.find((r) => r.id === d.editingId) : null;
      setRelForm(
        { titulo: d.titulo, natureza: d.natureza, tipo_relatorio: d.tipo_relatorio, conteudo: d.conteudo },
        record ? record.id : null
      );
      state.relSnapshot = record ? serializeRel(record) : EMPTY_REL;
      if (!relFormDirty()) { lsDel(k); return; }
      const quando = d.savedAt ? new Date(d.savedAt).toLocaleString('pt-BR') : '';
      setDraftStatus(`Rascunho restaurado${quando ? ` (salvo em ${quando})` : ''}.`);
      toast('Um rascunho não salvo foi restaurado no formulário de relatório.', 'info', 5500);
    } catch {
      lsDel(k);
    }
  }

  async function saveRelatorio() {
    const e = relEls();
    const d = relFormData();
    clearFieldErrors($('#rel-form'));

    const errors = [];
    if (!d.titulo) errors.push([e.titulo, 'Informe o título.']);
    if (!d.natureza) errors.push([e.natureza, 'Informe a natureza.']);
    if (!d.tipo_relatorio) errors.push([e.tipo, 'Informe o tipo de relatório.']);
    if (!d.conteudo.trim()) errors.push([e.corpo, 'O corpo do documento está vazio.']);
    if (errors.length) {
      errors.forEach(([el, msg]) => setFieldError(el, msg));
      errors[0][0].focus();
      toast('Preencha os campos obrigatórios destacados.', 'warning');
      return;
    }

    await withLoading($('#rel-save'), async () => {
      try {
        let saved;
        if (state.editingRelId) {
          const { data, error } = await sb.from('relatorios').update(d).eq('id', state.editingRelId).select().single();
          if (error) throw error;
          saved = data;
          state.relatorios = state.relatorios.filter((r) => r.id !== saved.id);
          state.relatorios.unshift(saved);
          toast('Relatório atualizado com sucesso.', 'success');
        } else {
          const { data, error } = await sb.from('relatorios').insert({ ...d, user_id: state.user.id }).select().single();
          if (error) throw error;
          saved = data;
          state.relatorios.unshift(saved);
          toast('Relatório salvo com sucesso.', 'success');
        }
        // Permanece em modo de edição do registro salvo (evita duplicar ao salvar de novo)
        state.editingRelId = saved.id;
        state.relSnapshot = serializeRel(saved);
        clearDraft();
        setDraftStatus('Salvo no banco de dados.');
        clearAttention();
        updateRelMode();
        renderRelatorios();
        refreshDatalists();
      } catch (err) {
        toast(dbErrorMessage(err), 'error', 6000);
      }
    });
  }

  async function clearRelForm() {
    if (!relFormHasContent() && !state.editingRelId) { resetRelForm(); return; }
    const ok = await confirmDialog({
      title: 'Limpar formulário?',
      message: state.editingRelId
        ? 'Os campos serão limpos e o modo de edição será encerrado. Alterações não salvas serão perdidas (o relatório salvo no banco não será apagado).'
        : 'Todos os campos e o rascunho automático serão apagados. Esta ação não pode ser desfeita.',
      confirmText: 'Limpar',
      danger: true,
    });
    if (!ok) return;
    resetRelForm();
    $('#rel-titulo').focus();
    toast('Formulário limpo.', 'info');
  }

  async function cancelRelEdit() {
    if (relFormDirty()) {
      const ok = await confirmDialog({
        title: 'Cancelar edição?',
        message: 'As alterações não salvas serão descartadas.',
        confirmText: 'Descartar alterações',
        danger: true,
      });
      if (!ok) return;
    }
    resetRelForm();
  }

  async function newRelatorio() {
    if (relFormDirty() || state.editingRelId) {
      if (relFormDirty()) {
        const ok = await confirmDialog({
          title: 'Iniciar novo relatório?',
          message: 'O formulário contém alterações não salvas, que serão descartadas.',
          confirmText: 'Descartar e iniciar novo',
          danger: true,
        });
        if (!ok) return;
      }
      resetRelForm();
    }
    showSection('rel-form');
    $('#rel-titulo').focus();
  }

  /* ======================================================================
     MEUS RELATÓRIOS
     ====================================================================== */
  async function loadRelatorios(silent = false) {
    const { data, error } = await sb.from('relatorios').select('*').order('updated_at', { ascending: false });
    if (error) {
      if (!silent || !state.loaded.relatorios) {
        toast(dbErrorMessage(error), 'error', 7000);
        if (!state.loaded.relatorios) $('#rel-list').innerHTML = errorState('Não foi possível carregar os relatórios.');
      }
      return;
    }
    state.relatorios = data || [];
    state.loaded.relatorios = true;
    renderRelatorios();
    refreshDatalists();
    updateRelMode();
  }

  function relHaystack(r) {
    if (r._hayFor !== r.updated_at) {
      r._hay = norm([r.titulo, r.natureza, r.tipo_relatorio, r.conteudo].join(' \n '));
      r._hayFor = r.updated_at;
    }
    return r._hay;
  }

  function errorState(msg) {
    return `<div class="empty-state">${icon('alert')}<h3>${esc(msg)}</h3><p>Verifique sua conexão e se o schema.sql foi executado no Supabase.</p></div>`;
  }

  function renderRelatorios() {
    updateNavCounts();
    if (!state.loaded.relatorios) return;

    const filterSel = $('#rel-filter-tipo');
    const current = filterSel.value;
    const tipos = localeSort(uniqueCI(state.relatorios.map((r) => r.tipo_relatorio)));
    filterSel.innerHTML = `<option value="">Todos os tipos</option>${tipos.map((t) => `<option value="${esc(t)}">${esc(t)}</option>`).join('')}`;
    filterSel.value = tipos.includes(current) ? current : '';

    const tipoFilter = filterSel.value;
    const terms = norm($('#rel-search').value.trim()).split(/\s+/).filter(Boolean);
    const list = state.relatorios.filter((r) => {
      if (tipoFilter && norm(r.tipo_relatorio) !== norm(tipoFilter)) return false;
      if (!terms.length) return true;
      const hay = relHaystack(r);
      return terms.every((t) => hay.includes(t));
    });

    const total = state.relatorios.length;
    $('#rel-count').textContent = total === 0
      ? 'Nenhum relatório salvo ainda.'
      : (list.length === total ? plural(total, 'relatório salvo', 'relatórios salvos') : `${list.length} de ${plural(total, 'relatório', 'relatórios')}`);

    const container = $('#rel-list');
    if (total === 0) {
      container.innerHTML = `
        <div class="empty-state">
          ${icon('files')}
          <h3>Nenhum relatório ainda</h3>
          <p>Crie seu primeiro relatório ou use um modelo para começar mais rápido.</p>
          <button type="button" class="btn btn-primary" data-goto="rel-form">${icon('plus')}<span>Cadastrar Relatório</span></button>
        </div>`;
      return;
    }
    if (list.length === 0) {
      container.innerHTML = `<div class="empty-state">${icon('search')}<h3>Nenhum resultado</h3><p>Nenhum relatório corresponde à busca ou ao filtro aplicado.</p></div>`;
      return;
    }

    container.innerHTML = list.map((r) => {
      const snippet = truncate(String(r.conteudo || '').replace(/\s+/g, ' ').trim(), 220);
      const editing = r.id === state.editingRelId;
      return `
        <article class="item-card" data-id="${esc(r.id)}">
          <div class="item-main">
            <h3 class="item-title">${esc(r.titulo)}</h3>
            <div class="meta">
              ${r.natureza ? `<span class="badge badge-neutral">${esc(r.natureza)}</span>` : ''}
              ${r.tipo_relatorio ? `<span class="badge badge-accent">${esc(r.tipo_relatorio)}</span>` : ''}
              ${editing ? `<span class="badge badge-primary">${icon('edit')}Em edição</span>` : ''}
            </div>
            ${snippet ? `<p class="snippet">${esc(snippet)}</p>` : ''}
            <p class="dates">Criado em ${esc(fmtDateTime(r.created_at))}${r.updated_at && r.updated_at !== r.created_at ? ` · Atualizado em ${esc(fmtDateTime(r.updated_at))}` : ''}</p>
          </div>
          <div class="item-actions">
            <button type="button" class="btn btn-secondary btn-sm" data-act="view" title="Visualizar">${icon('eye')}<span>Visualizar</span></button>
            <button type="button" class="btn btn-secondary btn-sm" data-act="edit" title="Editar">${icon('edit')}<span>Editar</span></button>
            <button type="button" class="btn btn-secondary btn-sm" data-act="txt" title="Baixar em .TXT">${icon('download')}<span>.TXT</span></button>
            <button type="button" class="btn btn-danger-ghost btn-sm" data-act="del" title="Excluir">${icon('trash')}<span>Excluir</span></button>
          </div>
        </article>`;
    }).join('');
  }

  function viewRelatorio(r) {
    const body = `
      <div class="view-meta">
        <div><span class="label-sm">Natureza</span><p>${esc(r.natureza || '—')}</p></div>
        <div><span class="label-sm">Tipo de Relatório</span><p>${esc(r.tipo_relatorio || '—')}</p></div>
        <div><span class="label-sm">Criado em</span><p>${esc(fmtDateTime(r.created_at))}</p></div>
        <div><span class="label-sm">Atualizado em</span><p>${esc(fmtDateTime(r.updated_at))}</p></div>
      </div>
      <div class="view-text" tabindex="0">${esc(r.conteudo || '')}</div>`;

    openModal({
      title: r.titulo,
      size: 'lg',
      body,
      actions: [
        { label: 'Fechar', className: 'btn-ghost', onClick: () => closeModal() },
        {
          label: 'Copiar Texto',
          className: 'btn-primary',
          icon: 'copy',
          autofocus: true,
          onClick: async (btn) => {
            const ok = await copyText(r.conteudo || '');
            if (!ok) { toast('Não foi possível copiar. Selecione o texto e use Ctrl+C.', 'error'); return; }
            btn.classList.add('copied');
            btn.innerHTML = `${icon('check')}<span>Copiado!</span>`;
            toast('Texto copiado para a área de transferência.', 'success', 2500);
            setTimeout(() => {
              if (!document.body.contains(btn)) return;
              btn.classList.remove('copied');
              btn.innerHTML = `${icon('copy')}<span>Copiar Texto</span>`;
            }, 2000);
          },
        },
      ],
    });
  }

  function downloadTxt(r) {
    const linhas = [
      `TÍTULO: ${r.titulo}`,
      `NATUREZA: ${r.natureza || '—'}`,
      `TIPO DE RELATÓRIO: ${r.tipo_relatorio || '—'}`,
      `CRIADO EM: ${fmtDateTime(r.created_at)}`,
      `ATUALIZADO EM: ${fmtDateTime(r.updated_at)}`,
      '='.repeat(60),
      '',
      r.conteudo || '',
    ];
    const texto = linhas.join('\n').replace(/\r?\n/g, '\r\n');
    const blob = new Blob(['﻿', texto], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${slugify(r.titulo)}.txt`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    toast(`Download iniciado: ${a.download}`, 'success');
  }

  async function editRelatorio(r) {
    if (state.editingRelId !== r.id && relFormDirty()) {
      const ok = await confirmDialog({
        title: 'Substituir o formulário?',
        message: 'O formulário de cadastro contém alterações não salvas. Ao continuar, ele será substituído pelo relatório selecionado.',
        confirmText: 'Continuar',
      });
      if (!ok) return;
    }
    if (state.editingRelId !== r.id) {
      clearUndoFor($('#rel-corpo'));
      setRelForm(r, r.id);
      clearDraft();
      setDraftStatus('');
    }
    showSection('rel-form');
    $('#rel-titulo').focus();
  }

  async function deleteRelatorio(r) {
    const ok = await confirmDialog({
      title: 'Excluir relatório?',
      message: `“${truncate(r.titulo, 120)}” será removido permanentemente. Esta ação não pode ser desfeita.`,
      confirmText: 'Excluir',
      danger: true,
    });
    if (!ok) return;
    const { error } = await sb.from('relatorios').delete().eq('id', r.id);
    if (error) { toast(dbErrorMessage(error), 'error', 6000); return; }
    state.relatorios = state.relatorios.filter((x) => x.id !== r.id);
    if (state.editingRelId === r.id) resetRelForm();
    renderRelatorios();
    toast('Relatório excluído.', 'success');
  }

  /* ======================================================================
     CADASTRAR MODELO
     ====================================================================== */
  function addSecao(data = {}, { focus = true } = {}) {
    secaoSeq += 1;
    const id = `sec-${secaoSeq}`;
    const el = document.createElement('div');
    el.className = 'secao';
    el.innerHTML = `
      <div class="secao-head">
        <span class="secao-num"></span>
        <div class="secao-tools">
          <button type="button" class="btn-icon sm" data-sec="up" aria-label="Mover seção para cima" title="Subir">${icon('up')}</button>
          <button type="button" class="btn-icon sm" data-sec="down" aria-label="Mover seção para baixo" title="Descer">${icon('down')}</button>
          <button type="button" class="btn-icon sm danger" data-sec="remove" aria-label="Remover seção" title="Remover seção">${icon('trash')}</button>
        </div>
      </div>
      <div class="field">
        <label class="label" for="${id}-titulo">Título da Seção <span class="req">*</span></label>
        <input class="input sec-titulo" id="${id}-titulo" maxlength="200" placeholder="Ex.: HISTÓRICO DA OCORRÊNCIA">
        <p class="field-error"></p>
      </div>
      <div class="field">
        <div class="editor-head">
          <label class="label" for="${id}-conteudo">Conteúdo Padrão <span class="muted">(opcional)</span></label>
          <span class="counter sec-counter"></span>
        </div>
        <textarea class="textarea sec-conteudo" id="${id}-conteudo" rows="5" spellcheck="true" lang="pt-BR" maxlength="50000" placeholder="Texto padrão desta seção…"></textarea>
      </div>
      <div class="secao-ai">
        <button type="button" class="btn btn-secondary btn-sm keep-focus" data-sec="spell" title="Corrige o trecho selecionado ou todo o conteúdo da seção">${icon('spell')}<span>Corrigir Ortografia</span></button>
        <button type="button" class="btn btn-accent btn-sm keep-focus" data-sec="rewrite" title="Selecione um trecho e receba 3 variações">${icon('sparkles')}<span>Reescrever com IA</span></button>
      </div>`;

    el.querySelector('.sec-titulo').value = data.titulo_secao || '';
    const ta = el.querySelector('.sec-conteudo');
    ta.value = data.conteudo_padrao || '';
    trackSelection(ta);
    updateSecCounter(el);

    $('#mod-secoes').appendChild(el);
    renumberSecoes();
    if (focus) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      el.querySelector('.sec-titulo').focus({ preventScroll: true });
    }
    return el;
  }

  function updateSecCounter(secEl) {
    const v = secEl.querySelector('.sec-conteudo').value;
    secEl.querySelector('.sec-counter').textContent = v ? `${plural(v.length, 'caractere', 'caracteres')}` : '';
  }

  function renumberSecoes() {
    const items = $$('#mod-secoes .secao');
    items.forEach((el, i) => {
      el.querySelector('.secao-num').textContent = `Seção ${i + 1}`;
      el.querySelector('[data-sec="up"]').disabled = i === 0;
      el.querySelector('[data-sec="down"]').disabled = i === items.length - 1;
    });
    $('#mod-secoes-count').textContent = String(items.length);
    $('#mod-secoes-empty').hidden = items.length > 0;
  }

  function modFormData() {
    return {
      titulo: $('#mod-titulo').value.trim(),
      secoes: $$('#mod-secoes .secao').map((el) => ({
        titulo_secao: el.querySelector('.sec-titulo').value.trim(),
        conteudo_padrao: el.querySelector('.sec-conteudo').value,
      })),
    };
  }

  function serializeMod(d) {
    return JSON.stringify([
      String(d.titulo || '').trim(),
      (d.secoes || []).map((s) => [String(s.titulo_secao || '').trim(), String(s.conteudo_padrao || '')]),
    ]);
  }
  const EMPTY_MOD = serializeMod({ titulo: '', secoes: [] });

  function modFormDirty() { return serializeMod(modFormData()) !== state.modSnapshot; }

  function setModForm(data, editingId) {
    $('#mod-titulo').value = data.titulo || '';
    $('#mod-secoes').innerHTML = '';
    (Array.isArray(data.secoes) ? data.secoes : []).forEach((s) => addSecao(s, { focus: false }));
    renumberSecoes();
    state.editingModId = editingId || null;
    state.modSnapshot = serializeMod(modFormData());
    clearFieldErrors($('#mod-form'));
    updateModMode();
    updateUndoButtons();
  }

  function resetModForm() {
    setModForm({ titulo: '', secoes: [] }, null);
    state.modSnapshot = EMPTY_MOD;
  }

  function updateModMode() {
    const editing = !!state.editingModId;
    $('#mod-form-title').textContent = editing ? 'Editar Modelo' : 'Cadastrar Modelo';
    $('#mod-save .btn-label').textContent = editing ? 'Atualizar Modelo' : 'Salvar Modelo';
    $('#mod-edit-banner').hidden = !editing;
    if (editing) {
      const m = state.modelos.find((x) => x.id === state.editingModId);
      $('#mod-edit-name').textContent = m ? m.titulo : $('#mod-titulo').value;
    }
  }

  async function handleSecaoAction(btn) {
    const secEl = btn.closest('.secao');
    if (!secEl) return;
    const act = btn.dataset.sec;
    const container = $('#mod-secoes');

    if (act === 'up' && secEl.previousElementSibling) {
      container.insertBefore(secEl, secEl.previousElementSibling);
      renumberSecoes();
      flashSecao(secEl);
      (btn.disabled ? secEl.querySelector('[data-sec="down"]') : btn).focus();
    } else if (act === 'down' && secEl.nextElementSibling) {
      container.insertBefore(secEl.nextElementSibling, secEl);
      renumberSecoes();
      flashSecao(secEl);
      (btn.disabled ? secEl.querySelector('[data-sec="up"]') : btn).focus();
    } else if (act === 'remove') {
      const hasContent = secEl.querySelector('.sec-titulo').value.trim() || secEl.querySelector('.sec-conteudo').value.trim();
      if (hasContent) {
        const ok = await confirmDialog({
          title: 'Remover seção?',
          message: 'O título e o conteúdo padrão desta seção serão removidos do formulário.',
          confirmText: 'Remover',
          danger: true,
        });
        if (!ok) return;
      }
      clearUndoFor(secEl.querySelector('.sec-conteudo'));
      secEl.remove();
      renumberSecoes();
      updateUndoButtons();
    } else if (act === 'spell') {
      aiCorrect(secEl.querySelector('.sec-conteudo'), btn);
    } else if (act === 'rewrite') {
      aiRewrite(secEl.querySelector('.sec-conteudo'), btn);
    }
  }

  function flashSecao(el) {
    el.classList.remove('flash');
    void el.offsetWidth; // reinicia a animação
    el.classList.add('flash');
  }

  async function saveModelo() {
    const d = modFormData();
    clearFieldErrors($('#mod-form'));

    let firstInvalid = null;
    if (!d.titulo) { setFieldError($('#mod-titulo'), 'Informe o título do modelo.'); firstInvalid = $('#mod-titulo'); }
    if (d.secoes.length === 0) {
      toast('Adicione ao menos uma seção ao modelo.', 'warning');
      if (!firstInvalid) { $('#mod-add-secao').focus(); return; }
    }
    $$('#mod-secoes .secao').forEach((el, i) => {
      if (!d.secoes[i].titulo_secao) {
        const input = el.querySelector('.sec-titulo');
        setFieldError(input, 'Informe o título da seção.');
        if (!firstInvalid) firstInvalid = input;
      }
    });
    if (firstInvalid) {
      firstInvalid.focus();
      toast('Preencha os campos obrigatórios destacados.', 'warning');
      return;
    }

    await withLoading($('#mod-save'), async () => {
      try {
        let saved;
        const payload = { titulo: d.titulo, secoes: d.secoes };
        if (state.editingModId) {
          const { data, error } = await sb.from('modelos').update(payload).eq('id', state.editingModId).select().single();
          if (error) throw error;
          saved = data;
          state.modelos = state.modelos.filter((m) => m.id !== saved.id);
          state.modelos.unshift(saved);
          toast('Modelo atualizado com sucesso.', 'success');
        } else {
          const { data, error } = await sb.from('modelos').insert({ ...payload, user_id: state.user.id }).select().single();
          if (error) throw error;
          saved = data;
          state.modelos.unshift(saved);
          toast('Modelo salvo com sucesso.', 'success');
        }
        state.editingModId = saved.id;
        state.modSnapshot = serializeMod(modFormData());
        updateModMode();
        renderModelos();
      } catch (err) {
        toast(dbErrorMessage(err), 'error', 6000);
      }
    });
  }

  async function newModelo({ navigate = false } = {}) {
    if (modFormDirty()) {
      const ok = await confirmDialog({
        title: 'Iniciar novo modelo?',
        message: 'O formulário contém alterações não salvas, que serão descartadas.',
        confirmText: 'Descartar e iniciar novo',
        danger: true,
      });
      if (!ok) return;
    }
    resetModForm();
    if (navigate) showSection('mod-form');
    $('#mod-titulo').focus();
  }

  /* ======================================================================
     MEUS MODELOS
     ====================================================================== */
  async function loadModelos(silent = false) {
    const { data, error } = await sb.from('modelos').select('*').order('updated_at', { ascending: false });
    if (error) {
      if (!silent || !state.loaded.modelos) {
        toast(dbErrorMessage(error), 'error', 7000);
        if (!state.loaded.modelos) $('#mod-list').innerHTML = errorState('Não foi possível carregar os modelos.');
      }
      return;
    }
    state.modelos = (data || []).map((m) => ({ ...m, secoes: Array.isArray(m.secoes) ? m.secoes : [] }));
    state.loaded.modelos = true;
    renderModelos();
    updateModMode();
  }

  function renderModelos() {
    updateNavCounts();
    if (!state.loaded.modelos) return;

    const terms = norm($('#mod-search').value.trim()).split(/\s+/).filter(Boolean);
    const list = state.modelos.filter((m) => {
      if (!terms.length) return true;
      const hay = norm([m.titulo, ...m.secoes.map((s) => s.titulo_secao)].join(' \n '));
      return terms.every((t) => hay.includes(t));
    });

    const total = state.modelos.length;
    $('#mod-count').textContent = total === 0
      ? 'Nenhum modelo cadastrado ainda.'
      : (list.length === total ? plural(total, 'modelo cadastrado', 'modelos cadastrados') : `${list.length} de ${plural(total, 'modelo', 'modelos')}`);

    const container = $('#mod-list');
    if (total === 0) {
      container.innerHTML = `
        <div class="empty-state">
          ${icon('template')}
          <h3>Nenhum modelo ainda</h3>
          <p>Crie modelos com seções padronizadas para agilizar seus relatórios.</p>
          <button type="button" class="btn btn-primary" data-goto="mod-form">${icon('plus')}<span>Cadastrar Modelo</span></button>
        </div>`;
      return;
    }
    if (list.length === 0) {
      container.innerHTML = `<div class="empty-state">${icon('search')}<h3>Nenhum resultado</h3><p>Nenhum modelo corresponde à busca.</p></div>`;
      return;
    }

    container.innerHTML = list.map((m) => {
      const n = m.secoes.length;
      const shown = m.secoes.slice(0, 6);
      const rest = n - shown.length;
      return `
        <article class="item-card" data-id="${esc(m.id)}">
          <div class="item-main">
            <h3 class="item-title">${esc(m.titulo)}</h3>
            <p class="dates">${plural(n, 'seção', 'seções')} · Atualizado em ${esc(fmtDateTime(m.updated_at || m.created_at))}</p>
            ${n ? `<div class="chips">${shown.map((s) => `<span class="chip-static" title="${esc(s.titulo_secao)}">${esc(s.titulo_secao || '(sem título)')}</span>`).join('')}${rest > 0 ? `<span class="chip-static">+${rest}</span>` : ''}</div>` : ''}
          </div>
          <div class="item-actions">
            <button type="button" class="btn btn-primary btn-sm" data-act="use" title="Usar este modelo em um novo relatório">${icon('arrow-right')}<span>Usar Modelo</span></button>
            <button type="button" class="btn btn-secondary btn-sm" data-act="view" title="Visualizar">${icon('eye')}<span>Visualizar</span></button>
            <button type="button" class="btn btn-secondary btn-sm" data-act="edit" title="Editar">${icon('edit')}<span>Editar</span></button>
            <button type="button" class="btn btn-danger-ghost btn-sm" data-act="del" title="Excluir">${icon('trash')}<span>Excluir</span></button>
          </div>
        </article>`;
    }).join('');
  }

  function viewModelo(m) {
    const body = m.secoes.length
      ? m.secoes.map((s, i) => `
          <div class="view-secao">
            <h4>${i + 1}. ${esc(s.titulo_secao || '(sem título)')}</h4>
            <p>${s.conteudo_padrao && s.conteudo_padrao.trim() ? esc(s.conteudo_padrao) : '<span class="muted">(sem conteúdo padrão)</span>'}</p>
          </div>`).join('')
      : '<p class="muted">Este modelo não possui seções.</p>';

    openModal({
      title: m.titulo,
      size: 'lg',
      body,
      actions: [
        { label: 'Fechar', className: 'btn-ghost', onClick: () => closeModal() },
        { label: 'Usar Modelo', className: 'btn-primary', icon: 'arrow-right', onClick: () => { closeModal(true); usarModelo(m); } },
      ],
    });
  }

  async function editModelo(m) {
    if (state.editingModId !== m.id && modFormDirty()) {
      const ok = await confirmDialog({
        title: 'Substituir o formulário?',
        message: 'O formulário de modelo contém alterações não salvas. Ao continuar, ele será substituído pelo modelo selecionado.',
        confirmText: 'Continuar',
      });
      if (!ok) return;
    }
    if (state.editingModId !== m.id) setModForm(m, m.id);
    showSection('mod-form');
    $('#mod-titulo').focus();
  }

  async function deleteModelo(m) {
    const ok = await confirmDialog({
      title: 'Excluir modelo?',
      message: `“${truncate(m.titulo, 120)}” será removido permanentemente. Relatórios já criados com ele não serão afetados.`,
      confirmText: 'Excluir',
      danger: true,
    });
    if (!ok) return;
    const { error } = await sb.from('modelos').delete().eq('id', m.id);
    if (error) { toast(dbErrorMessage(error), 'error', 6000); return; }
    state.modelos = state.modelos.filter((x) => x.id !== m.id);
    if (state.editingModId === m.id) resetModForm();
    renderModelos();
    toast('Modelo excluído.', 'success');
  }

  /** Transfere o modelo para "Cadastrar Relatório". */
  async function usarModelo(m) {
    if (relFormDirty() || (state.editingRelId && relFormHasContent())) {
      const ok = await confirmDialog({
        title: 'Usar este modelo?',
        message: state.editingRelId
          ? 'Você está editando um relatório. O formulário será substituído por um NOVO relatório baseado neste modelo (o relatório salvo não será alterado). Alterações não salvas serão perdidas.'
          : 'O formulário de relatório contém dados não salvos, que serão substituídos pelo modelo.',
        confirmText: 'Usar modelo',
      });
      if (!ok) return;
    }

    const corpo = m.secoes
      .map((s) => {
        const titulo = String(s.titulo_secao || '').trim().toLocaleUpperCase('pt-BR');
        const conteudo = String(s.conteudo_padrao || '').replace(/\s+$/, '');
        return `${titulo}\n${conteudo}`;
      })
      .join('\n\n');

    clearUndoFor($('#rel-corpo'));
    setRelForm({ titulo: m.titulo, natureza: '', tipo_relatorio: '', conteudo: corpo }, null);
    state.relSnapshot = EMPTY_REL; // conta como conteúdo novo (gera rascunho)
    addAttention();
    saveDraft();
    showSection('rel-form');
    $('#rel-natureza').focus();
    toast('Modelo aplicado. Preencha “Natureza” e “Tipo de Relatório” antes de salvar.', 'info', 6000);
  }

  /* ======================================================================
     BIBLIOTECA DE NORMAS
     ====================================================================== */
  function statusNorma(n) {
    if (n.revogada_manual) return 'revogada';
    if (n.data_fim && String(n.data_fim).slice(0, 10) < todayISO()) return 'revogada';
    return 'vigor';
  }

  function statusBadge(st) {
    return st === 'revogada'
      ? `<span class="badge badge-danger badge-status">${icon('x')}Revogada</span>`
      : `<span class="badge badge-success badge-status">${icon('check')}Em Vigor</span>`;
  }

  function vigenciaText(n) {
    const ini = fmtDate(n.data_inicio);
    const fim = fmtDate(n.data_fim);
    if (ini && fim) return `De ${ini} até ${fim}`;
    if (ini) return `Desde ${ini}`;
    if (fim) return `Até ${fim}`;
    return 'Sem datas definidas';
  }

  async function loadTiposNorma() {
    const { data, error } = await sb.from('tipos_norma').select('id, nome, user_id').order('nome');
    let nomes = [];
    if (!error && Array.isArray(data)) {
      state.tiposNorma = data;
      nomes = data.map((t) => t.nome);
    }
    // Garante a lista padrão mesmo que o seed não tenha sido executado
    const padroesFaltando = TIPOS_NORMA_PADRAO.filter((p) => !nomes.some((n) => norm(n) === norm(p)));
    if (padroesFaltando.length) {
      state.tiposNorma = [...state.tiposNorma, ...padroesFaltando.map((nome) => ({ id: null, nome, user_id: null }))];
    }
    if (!$('#norma-form-card').hidden) renderTipoSelect($('#norma-tipo').value);
  }

  function tipoNomes() {
    return localeSort(uniqueCI(state.tiposNorma.map((t) => t.nome)));
  }

  function renderTipoSelect(selected) {
    const sel = $('#norma-tipo');
    const nomes = tipoNomes();
    if (selected && !nomes.some((n) => norm(n) === norm(selected))) nomes.push(selected);
    sel.innerHTML = `<option value="">Selecione o tipo…</option>${nomes.map((n) => `<option value="${esc(n)}">${esc(n)}</option>`).join('')}`;
    if (selected) {
      const match = nomes.find((n) => norm(n) === norm(selected));
      sel.value = match || '';
    }
  }

  async function addTipoNorma() {
    const nome = await promptDialog({
      title: 'Novo tipo de norma',
      label: 'Nome do tipo',
      placeholder: 'Ex.: Resolução, Portaria, Decreto…',
      confirmText: 'Cadastrar tipo',
      maxLength: 100,
      validate: (v) => {
        if (!v) return 'Informe o nome do tipo.';
        if (v.length < 2) return 'O nome deve ter ao menos 2 caracteres.';
        if (tipoNomes().some((n) => norm(n) === norm(v))) return 'Este tipo já existe na lista.';
        return null;
      },
    });
    if (!nome) return;

    const btn = $('#norma-new-tipo');
    await withLoading(btn, async () => {
      const { data, error } = await sb.from('tipos_norma').insert({ nome, user_id: state.user.id }).select('id, nome, user_id').single();
      if (error) {
        toast(error.code === '23505' ? 'Este tipo de norma já existe.' : dbErrorMessage(error), 'error', 6000);
        return;
      }
      state.tiposNorma.push(data);
      renderTipoSelect(data.nome);
      setFieldError($('#norma-tipo'), '');
      toast(`Tipo “${data.nome}” cadastrado e selecionado.`, 'success');
    });
  }

  function normaFormData() {
    return {
      tipo: $('#norma-tipo').value.trim(),
      numero: $('#norma-numero').value.trim(),
      assunto: $('#norma-assunto').value.trim(),
      link: $('#norma-link').value.trim(),
      data_inicio: $('#norma-inicio').value || null,
      data_fim: $('#norma-fim').value || null,
      revogada_manual: $('#norma-revogada').checked,
    };
  }

  function serializeNorma(d) {
    return JSON.stringify([d.tipo || '', d.numero || '', d.assunto || '', d.link || '', d.data_inicio || null, d.data_fim || null, !!d.revogada_manual]);
  }

  function normaFormDirty() { return serializeNorma(normaFormData()) !== state.normaSnapshot; }

  function openNormaForm(n = null) {
    state.editingNormaId = n ? n.id : null;
    $('#norma-form-title').textContent = n ? 'Editar Norma' : 'Nova Norma';
    $('#norma-save .btn-label').textContent = n ? 'Atualizar' : 'Salvar';
    clearFieldErrors($('#norma-form'));
    renderTipoSelect(n ? n.tipo : '');
    $('#norma-numero').value = n ? n.numero : '';
    $('#norma-assunto').value = n ? n.assunto : '';
    $('#norma-link').value = n && n.link ? n.link : '';
    $('#norma-inicio').value = n && n.data_inicio ? String(n.data_inicio).slice(0, 10) : '';
    $('#norma-fim').value = n && n.data_fim ? String(n.data_fim).slice(0, 10) : '';
    $('#norma-revogada').checked = !!(n && n.revogada_manual);
    updateStatusPreview();
    state.normaSnapshot = serializeNorma(normaFormData());

    const card = $('#norma-form-card');
    card.hidden = false;
    card.scrollIntoView({ behavior: 'smooth', block: 'start' });
    setTimeout(() => $('#norma-tipo').focus({ preventScroll: true }), 250);
    renderNormas();
  }

  function closeNormaForm() {
    $('#norma-form-card').hidden = true;
    $('#norma-form').reset();
    clearFieldErrors($('#norma-form'));
    state.editingNormaId = null;
    state.normaSnapshot = '';
    if (state.loaded.normas) renderNormas();
  }

  async function cancelNormaForm() {
    if (normaFormDirty()) {
      const ok = await confirmDialog({
        title: 'Descartar alterações?',
        message: 'Os dados preenchidos no formulário de norma serão descartados.',
        confirmText: 'Descartar',
        danger: true,
      });
      if (!ok) return;
    }
    closeNormaForm();
  }

  function updateStatusPreview() {
    const d = normaFormData();
    const st = statusNorma(d);
    $('#norma-status-preview').innerHTML = statusBadge(st);
    let reason = '';
    if (d.revogada_manual) reason = 'Marcada manualmente como revogada.';
    else if (st === 'revogada') reason = `Data de fim (${fmtDate(d.data_fim)}) já passou.`;
    else if (d.data_fim) reason = `Vigente até ${fmtDate(d.data_fim)}.`;
    else reason = 'Sem data de fim: permanece em vigor.';
    $('#norma-status-reason').textContent = reason;
  }

  async function saveNorma() {
    const d = normaFormData();
    clearFieldErrors($('#norma-form'));
    const errors = [];
    if (!d.tipo) errors.push([$('#norma-tipo'), 'Selecione o tipo da norma.']);
    if (!d.numero) errors.push([$('#norma-numero'), 'Informe o número ou identificador.']);
    if (!d.assunto) errors.push([$('#norma-assunto'), 'Descreva o assunto da norma.']);
    if (d.link && !isHttpUrl(d.link)) errors.push([$('#norma-link'), 'Link inválido. Ele deve começar com http:// ou https://']);
    if (d.data_inicio && d.data_fim && d.data_fim < d.data_inicio) errors.push([$('#norma-fim'), 'A data de fim não pode ser anterior à data de início.']);
    if (errors.length) {
      errors.forEach(([el, msg]) => setFieldError(el, msg));
      errors[0][0].focus();
      toast('Corrija os campos destacados.', 'warning');
      return;
    }

    const payload = { ...d, link: d.link || null };

    await withLoading($('#norma-save'), async () => {
      try {
        if (state.editingNormaId) {
          const { data, error } = await sb.from('normas').update(payload).eq('id', state.editingNormaId).select().single();
          if (error) throw error;
          state.normas = state.normas.map((x) => (x.id === data.id ? data : x));
          toast('Norma atualizada com sucesso.', 'success');
        } else {
          const { data, error } = await sb.from('normas').insert({ ...payload, user_id: state.user.id }).select().single();
          if (error) throw error;
          state.normas.unshift(data);
          toast('Norma cadastrada com sucesso.', 'success');
        }
        closeNormaForm();
      } catch (err) {
        toast(dbErrorMessage(err), 'error', 6000);
      }
    });
  }

  async function deleteNorma(n) {
    const ok = await confirmDialog({
      title: 'Excluir norma?',
      message: `${n.tipo} ${n.numero} será removida permanentemente da sua biblioteca.`,
      confirmText: 'Excluir',
      danger: true,
    });
    if (!ok) return;
    const { error } = await sb.from('normas').delete().eq('id', n.id);
    if (error) { toast(dbErrorMessage(error), 'error', 6000); return; }
    state.normas = state.normas.filter((x) => x.id !== n.id);
    if (state.editingNormaId === n.id) closeNormaForm();
    else renderNormas();
    toast('Norma excluída.', 'success');
  }

  async function loadNormas(silent = false) {
    const { data, error } = await sb.from('normas').select('*').order('created_at', { ascending: false });
    if (error) {
      if (!silent || !state.loaded.normas) {
        toast(dbErrorMessage(error), 'error', 7000);
        if (!state.loaded.normas) $('#norma-list').innerHTML = errorState('Não foi possível carregar as normas.');
      }
      return;
    }
    state.normas = data || [];
    state.loaded.normas = true;
    renderNormas();
  }

  function linkButton(n, compact) {
    if (n.link && isHttpUrl(n.link)) {
      return compact
        ? `<a class="btn-icon sm" href="${esc(n.link)}" target="_blank" rel="noopener noreferrer" title="Abrir link" aria-label="Abrir link de ${esc(n.tipo)} ${esc(n.numero)} em nova aba">${icon('link')}</a>`
        : `<a class="btn btn-secondary btn-sm" href="${esc(n.link)}" target="_blank" rel="noopener noreferrer" aria-label="Abrir link de ${esc(n.tipo)} ${esc(n.numero)} em nova aba">${icon('link')}<span>Abrir Link</span></a>`;
    }
    return compact
      ? `<span class="tooltip-wrap" data-tooltip="Sem link cadastrado" tabindex="0"><button type="button" class="btn-icon sm" disabled aria-label="Sem link cadastrado">${icon('link')}</button></span>`
      : `<span class="tooltip-wrap" data-tooltip="Sem link cadastrado" tabindex="0"><button type="button" class="btn btn-secondary btn-sm" disabled aria-label="Sem link cadastrado">${icon('link')}<span>Abrir Link</span></button></span>`;
  }

  function renderNormas() {
    updateNavCounts();
    $$('.seg-btn[data-layout]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.layout === state.normasLayout)));
    if (!state.loaded.normas) return;

    const terms = norm($('#norma-search').value.trim()).split(/\s+/).filter(Boolean);
    const statusFilter = $('#norma-filter-status').value;
    const enriched = state.normas.map((n) => ({ n, st: statusNorma(n) }));
    const list = enriched.filter(({ n, st }) => {
      if (statusFilter === 'vigor' && st !== 'vigor') return false;
      if (statusFilter === 'revogada' && st !== 'revogada') return false;
      if (!terms.length) return true;
      const hay = norm([n.numero, n.assunto, n.tipo].join(' \n '));
      return terms.every((t) => hay.includes(t));
    });

    const total = state.normas.length;
    const vigor = enriched.filter((x) => x.st === 'vigor').length;
    $('#norma-count').textContent = total === 0
      ? 'Nenhuma norma cadastrada ainda.'
      : `${plural(total, 'norma', 'normas')} · ${vigor} em vigor · ${total - vigor} ${total - vigor === 1 ? 'revogada' : 'revogadas'}${list.length !== total ? ` · exibindo ${list.length}` : ''}`;

    const container = $('#norma-list');
    if (total === 0) {
      container.innerHTML = `
        <div class="empty-state">
          ${icon('book')}
          <h3>Biblioteca vazia</h3>
          <p>Cadastre leis, diretrizes, memorandos e outras normas para consultar rapidamente.</p>
          <button type="button" class="btn btn-primary" data-norma-new>${icon('plus')}<span>Nova Norma</span></button>
        </div>`;
      return;
    }
    if (list.length === 0) {
      container.innerHTML = `<div class="empty-state">${icon('search')}<h3>Nenhum resultado</h3><p>Nenhuma norma corresponde à busca ou ao filtro de situação.</p></div>`;
      return;
    }

    if (state.normasLayout === 'cards') {
      container.innerHTML = `<div class="norma-grid">${list.map(({ n, st }) => `
        <article class="norma-card ${st === 'revogada' ? 'is-revogada' : 'is-vigor'}" data-id="${esc(n.id)}">
          <div class="norma-card-top">
            <span class="label-sm">${esc(n.tipo)}</span>
            ${statusBadge(st)}
          </div>
          <h4>${esc(n.numero)}</h4>
          <p class="assunto">${esc(n.assunto)}</p>
          <p class="vig">${esc(vigenciaText(n))}${n.revogada_manual ? ' · <span class="manual-tag">Revogada manualmente</span>' : ''}</p>
          <div class="card-actions">
            ${linkButton(n, false)}
            <button type="button" class="btn btn-secondary btn-sm" data-act="edit">${icon('edit')}<span>Editar</span></button>
            <button type="button" class="btn btn-danger-ghost btn-sm" data-act="del">${icon('trash')}<span>Excluir</span></button>
          </div>
        </article>`).join('')}</div>`;
    } else {
      container.innerHTML = `
        <div class="table-wrap">
          <table class="table">
            <thead>
              <tr>
                <th scope="col">Tipo</th>
                <th scope="col">Número</th>
                <th scope="col">Assunto</th>
                <th scope="col">Vigência</th>
                <th scope="col">Situação</th>
                <th scope="col" class="ta-right">Ações</th>
              </tr>
            </thead>
            <tbody>
              ${list.map(({ n, st }) => `
                <tr data-id="${esc(n.id)}">
                  <td data-label="Tipo">${esc(n.tipo)}</td>
                  <td data-label="Número" class="col-num">${esc(n.numero)}</td>
                  <td data-label="Assunto" class="col-assunto">${esc(n.assunto)}</td>
                  <td data-label="Vigência" class="col-vig">${esc(vigenciaText(n))}${n.revogada_manual ? '<br><span class="manual-tag">Revogada manualmente</span>' : ''}</td>
                  <td data-label="Situação">${statusBadge(st)}</td>
                  <td data-label="Ações" class="ta-right">
                    <div class="row-actions">
                      ${linkButton(n, true)}
                      <button type="button" class="btn-icon sm" data-act="edit" title="Editar" aria-label="Editar ${esc(n.tipo)} ${esc(n.numero)}">${icon('edit')}</button>
                      <button type="button" class="btn-icon sm danger" data-act="del" title="Excluir" aria-label="Excluir ${esc(n.tipo)} ${esc(n.numero)}">${icon('trash')}</button>
                    </div>
                  </td>
                </tr>`).join('')}
            </tbody>
          </table>
        </div>`;
    }
  }

  /* ======================================================================
     LIGAÇÃO DE EVENTOS
     ====================================================================== */
  function bindGlobal() {
    $$('[data-theme-toggle]').forEach((b) => b.addEventListener('click', toggleTheme));

    // Modal: fechar
    $('#modal').addEventListener('click', (e) => {
      if (e.target.closest('[data-modal-close]')) closeModal();
    });

    // Mantém o foco/seleção do textarea ao clicar nos botões de IA
    document.addEventListener('mousedown', (e) => {
      if (e.target.closest('.keep-focus')) e.preventDefault();
    });

    // Fecha o popover ao clicar fora
    document.addEventListener('mousedown', (e) => {
      const pop = $('#ai-popover');
      if (pop.hidden) return;
      if (pop.contains(e.target)) return;
      if (pop._anchor && pop._anchor.contains(e.target)) return;
      hidePopover();
    });

    window.addEventListener('resize', debounce(() => {
      const pop = $('#ai-popover');
      if (!pop.hidden && pop._anchor) positionPopover(pop, pop._anchor);
    }, 120));

    document.addEventListener('keydown', (e) => {
      const modal = $('#modal');

      if (e.key === 'Escape') {
        const pop = $('#ai-popover');
        if (!pop.hidden) { hidePopover(); e.preventDefault(); return; }
        if (!modal.hidden) { closeModal(); e.preventDefault(); return; }
        if (document.body.classList.contains('drawer-open')) { closeDrawer(); $('#menu-btn').focus(); return; }
      }

      // Prende o foco dentro do modal
      if (e.key === 'Tab' && !modal.hidden) {
        const focusables = $$('button:not([disabled]), input:not([disabled]), textarea, select, a[href], [tabindex="0"]', modal)
          .filter((el) => el.offsetParent !== null);
        if (!focusables.length) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }

      // Ctrl+S / Cmd+S salva o formulário ativo
      if ((e.ctrlKey || e.metaKey) && (e.key === 's' || e.key === 'S') && state.user && modal.hidden) {
        if (state.section === 'rel-form') { e.preventDefault(); saveRelatorio(); }
        else if (state.section === 'mod-form') { e.preventDefault(); saveModelo(); }
        else if (state.section === 'normas' && !$('#norma-form-card').hidden) { e.preventDefault(); saveNorma(); }
      }
    });

    // Avisa antes de fechar a aba com alterações não salvas em modelos/normas
    window.addEventListener('beforeunload', (e) => {
      if (!state.user) return;
      const normaAberta = !$('#norma-form-card').hidden && normaFormDirty();
      if (modFormDirty() || normaAberta) { e.preventDefault(); e.returnValue = ''; }
    });

    $('#config-retry').addEventListener('click', () => window.location.reload());
  }

  function bindAuth() {
    $$('[data-auth-tab]').forEach((t) => t.addEventListener('click', () => showAuthPanel(t.dataset.authTab)));
    $('#login-form').addEventListener('submit', handleLogin);
    $('#signup-form').addEventListener('submit', handleSignup);
    $('#forgot-form').addEventListener('submit', handleForgot);
    $('#reset-form').addEventListener('submit', handleReset);
    $('#forgot-link').addEventListener('click', () => {
      const email = $('#login-email').value.trim();
      showAuthPanel('forgot');
      if (email) $('#forgot-email').value = email;
    });
    $('#forgot-back').addEventListener('click', () => showAuthPanel('login'));
    $('#signup-password').addEventListener('input', updatePassMeter);

    $$('[data-toggle-pass]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const input = document.getElementById(btn.dataset.togglePass);
        const show = input.type === 'password';
        input.type = show ? 'text' : 'password';
        btn.setAttribute('aria-label', show ? 'Ocultar senha' : 'Mostrar senha');
        btn.innerHTML = icon(show ? 'eye-off' : 'eye');
      });
    });

    $$('#auth-view .input').forEach((inp) => inp.addEventListener('input', () => inp.classList.remove('invalid')));
  }

  function bindApp() {
    // Navegação
    $$('.nav-item[data-nav]').forEach((b) => b.addEventListener('click', () => showSection(b.dataset.nav)));
    $('#menu-btn').addEventListener('click', openDrawer);
    $('#sidebar-close').addEventListener('click', closeDrawer);
    $('#drawer-overlay').addEventListener('click', closeDrawer);
    $('#logout-btn').addEventListener('click', handleLogout);

    document.addEventListener('click', (e) => {
      const goto = e.target.closest('[data-goto]');
      if (goto) {
        if (goto.dataset.goto === 'mod-form') newModelo({ navigate: true });
        else newRelatorio();
      }
      if (e.target.closest('[data-norma-new]')) openNormaForm();
    });

    /* ---------- Relatório ---------- */
    const corpo = $('#rel-corpo');
    trackSelection(corpo);

    $('#rel-form').addEventListener('submit', (e) => { e.preventDefault(); saveRelatorio(); });
    $('#rel-form').addEventListener('input', (e) => {
      if (e.target.classList.contains('invalid')) setFieldError(e.target, '');
      if (e.target.id === 'rel-corpo') updateCounter();
      if (e.target.id === 'rel-tipo') syncQuickChips();
      if ((e.target.id === 'rel-natureza' || e.target.id === 'rel-tipo') && e.target.value.trim()) {
        const f = e.target.closest('.field');
        if (f) f.classList.remove('attention');
      }
      if (e.target.id === 'rel-titulo' && state.editingRelId) $('#rel-edit-name').textContent = e.target.value;
      saveDraft();
    });

    $$('.chip[data-quick]').forEach((chip) => {
      chip.addEventListener('click', () => {
        const tipo = $('#rel-tipo');
        tipo.value = chip.dataset.quick;
        tipo.closest('.field').classList.remove('attention');
        setFieldError(tipo, '');
        syncQuickChips();
        saveDraft();
        if (!$('#rel-titulo').value.trim()) $('#rel-titulo').focus();
        else $('#rel-corpo').focus();
      });
    });

    $('#rel-spell').addEventListener('click', (e) => aiCorrect(corpo, e.currentTarget));
    $('#rel-rewrite').addEventListener('click', (e) => aiRewrite(corpo, e.currentTarget));
    $('#rel-undo').addEventListener('click', () => undoLastAI($('#rel-form')));
    $('#rel-clear').addEventListener('click', clearRelForm);
    $('#rel-cancel-edit').addEventListener('click', cancelRelEdit);

    /* ---------- Meus Relatórios ---------- */
    $('#rel-new').addEventListener('click', newRelatorio);
    $('#rel-search').addEventListener('input', debounce(renderRelatorios, 150));
    $('#rel-filter-tipo').addEventListener('change', renderRelatorios);
    $('#rel-list').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-act]');
      if (!btn) return;
      const card = btn.closest('[data-id]');
      const r = card && state.relatorios.find((x) => x.id === card.dataset.id);
      if (!r) return;
      const act = btn.dataset.act;
      if (act === 'view') viewRelatorio(r);
      else if (act === 'edit') editRelatorio(r);
      else if (act === 'txt') downloadTxt(r);
      else if (act === 'del') deleteRelatorio(r);
    });

    /* ---------- Modelo ---------- */
    $('#mod-form').addEventListener('submit', (e) => { e.preventDefault(); saveModelo(); });
    $('#mod-form').addEventListener('input', (e) => {
      if (e.target.classList.contains('invalid')) setFieldError(e.target, '');
      if (e.target.classList.contains('sec-conteudo')) updateSecCounter(e.target.closest('.secao'));
    });
    $('#mod-add-secao').addEventListener('click', () => addSecao());
    $('#mod-secoes').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-sec]');
      if (btn && !btn.disabled) handleSecaoAction(btn);
    });
    $('#mod-undo').addEventListener('click', () => undoLastAI($('#mod-form')));
    $('#mod-new').addEventListener('click', () => newModelo());
    $('#mod-cancel-edit').addEventListener('click', async () => {
      if (modFormDirty()) {
        const ok = await confirmDialog({ title: 'Cancelar edição?', message: 'As alterações não salvas serão descartadas.', confirmText: 'Descartar alterações', danger: true });
        if (!ok) return;
      }
      resetModForm();
    });

    /* ---------- Meus Modelos ---------- */
    $('#mod-new-btn').addEventListener('click', () => newModelo({ navigate: true }));
    $('#mod-search').addEventListener('input', debounce(renderModelos, 150));
    $('#mod-list').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-act]');
      if (!btn) return;
      const card = btn.closest('[data-id]');
      const m = card && state.modelos.find((x) => x.id === card.dataset.id);
      if (!m) return;
      const act = btn.dataset.act;
      if (act === 'use') usarModelo(m);
      else if (act === 'view') viewModelo(m);
      else if (act === 'edit') editModelo(m);
      else if (act === 'del') deleteModelo(m);
    });

    /* ---------- Normas ---------- */
    $('#norma-new').addEventListener('click', async () => {
      if (!$('#norma-form-card').hidden && normaFormDirty()) {
        const ok = await confirmDialog({ title: 'Descartar alterações?', message: 'O formulário atual contém dados não salvos.', confirmText: 'Descartar', danger: true });
        if (!ok) return;
      }
      openNormaForm();
    });
    $('#norma-new-tipo').addEventListener('click', addTipoNorma);
    $('#norma-cancel').addEventListener('click', cancelNormaForm);
    $('#norma-form').addEventListener('submit', (e) => { e.preventDefault(); saveNorma(); });
    $('#norma-form').addEventListener('input', (e) => {
      if (e.target.classList.contains('invalid')) setFieldError(e.target, '');
      updateStatusPreview();
    });
    $('#norma-form').addEventListener('change', (e) => {
      if (e.target.classList.contains('invalid')) setFieldError(e.target, '');
      updateStatusPreview();
    });
    $('#norma-link').addEventListener('blur', (e) => {
      const v = e.target.value.trim();
      if (v && !isHttpUrl(v)) setFieldError(e.target, 'Link inválido. Ele deve começar com http:// ou https://');
    });
    $('#norma-search').addEventListener('input', debounce(renderNormas, 150));
    $('#norma-filter-status').addEventListener('change', renderNormas);
    $$('.seg-btn[data-layout]').forEach((b) => {
      b.addEventListener('click', () => {
        state.normasLayout = b.dataset.layout;
        lsSet('normas-layout', state.normasLayout);
        renderNormas();
      });
    });
    $('#norma-list').addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-act]');
      if (!btn) return;
      const row = btn.closest('[data-id]');
      const n = row && state.normas.find((x) => x.id === row.dataset.id);
      if (!n) return;
      if (btn.dataset.act === 'edit') {
        if (!$('#norma-form-card').hidden && normaFormDirty() && state.editingNormaId !== n.id) {
          const ok = await confirmDialog({ title: 'Descartar alterações?', message: 'O formulário atual contém dados não salvos.', confirmText: 'Descartar', danger: true });
          if (!ok) return;
        }
        openNormaForm(n);
      } else if (btn.dataset.act === 'del') {
        deleteNorma(n);
      }
    });

    // Atualiza o status das normas na virada do dia (se a aba ficar aberta)
    let lastDay = todayISO();
    setInterval(() => {
      const d = todayISO();
      if (d !== lastDay) { lastDay = d; if (state.loaded.normas) renderNormas(); }
    }, 60 * 1000);
  }

  /* ======================================================================
     INICIALIZAÇÃO
     ====================================================================== */
  function init() {
    bindGlobal();

    if (!sb) {
      $('#config-error-msg').textContent = window.sbConfigError || 'Configuração do Supabase ausente.';
      showView('config');
      return;
    }

    bindAuth();
    bindApp();
    $$('.seg-btn[data-layout]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.layout === state.normasLayout)));

    let initialized = false;

    sb.auth.onAuthStateChange((event, session) => {
      // As chamadas ao Supabase são adiadas para fora do callback (recomendação do supabase-js)
      setTimeout(() => {
        if (event === 'PASSWORD_RECOVERY') {
          state.recoveryMode = true;
          showView('auth');
          showAuthPanel('reset');
          setAuthMsg('Link validado. Defina sua nova senha abaixo.', 'info');
          return;
        }
        if (event === 'SIGNED_OUT') {
          if (state.user || !initialized) onSignedOut();
          initialized = true;
          return;
        }
        if (event === 'INITIAL_SESSION') {
          initialized = true;
          if (state.recoveryMode) {
            showView('auth');
            showAuthPanel('reset');
            setAuthMsg(session ? 'Link validado. Defina sua nova senha abaixo.' : 'Validando o link de redefinição…', 'info');
            return;
          }
          if (session) onSignedIn(session);
          else { showView('auth'); showAuthPanel('login'); }
          return;
        }
        if (event === 'SIGNED_IN' && session && !state.recoveryMode) {
          initialized = true;
          onSignedIn(session);
        }
        if (event === 'USER_UPDATED' && session && state.user) {
          state.user = session.user;
          $('#user-email').textContent = session.user.email || '';
        }
      }, 0);
    });

    // Segurança: se nenhum evento chegar (ex.: falha de rede), exibe o login
    setTimeout(() => {
      if (!initialized && !$('#boot-screen').hidden) {
        showView('auth');
        showAuthPanel(state.recoveryMode ? 'reset' : 'login');
      }
    }, 6000);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
