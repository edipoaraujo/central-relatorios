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
  const CATEGORIAS_PADRAO = [
    'REDS', 'BOS', 'RAT', 'Relatório', 'Relatório Técnico', 'Ofício', 'Memorando', 'Requerimento',
    'Parecer', 'Artigo', 'Aula', 'Sinopse', 'Resumo', 'Release', 'Texto', 'Outro',
  ];
  const CATEGORIAS_DESTAQUE = ['REDS', 'BOS', 'RAT', 'Ofício', 'Memorando', 'Artigo', 'Aula', 'Sinopse', 'Release'];
  const MIGRATION_MSG = 'O banco de dados ainda não foi atualizado para a versão 2. Execute o arquivo migration-v2.sql no SQL Editor do Supabase.';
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

  function downloadBlob(parts, type, filename) {
    const blob = new Blob(parts, { type });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }

  /** Converte texto em RTF (abre no Word, LibreOffice e Google Docs sem perder acentos). */
  function rtfEscape(text) {
    let out = '';
    for (const ch of normalizeNewlines(text)) {
      const c = ch.codePointAt(0);
      if (ch === '\\' || ch === '{' || ch === '}') out += `\\${ch}`;
      else if (ch === '\n') out += '\\par\n';
      else if (ch === '\t') out += '\\tab ';
      else if (c > 0xffff) {
        const hi = Math.floor((c - 0x10000) / 0x400) + 0xd800;
        const lo = ((c - 0x10000) % 0x400) + 0xdc00;
        out += `\\u${hi - 65536}?\\u${lo - 65536}?`;
      } else if (c > 127) out += `\\u${c > 32767 ? c - 65536 : c}?`;
      else out += ch;
    }
    return out;
  }

  /** Converte "2026-12-28" em número de dias desde hoje (negativo = passado). */
  function daysFromToday(isoDate) {
    if (!isoDate) return null;
    const [y, m, d] = String(isoDate).slice(0, 10).split('-').map(Number);
    const t = new Date();
    const today = Date.UTC(t.getFullYear(), t.getMonth(), t.getDate());
    return Math.round((Date.UTC(y, m - 1, d) - today) / 86400000);
  }

  /* ---------- Campos preenchíveis {{ }} ---------- */
  const PH_RE = /\{\{\s*([^{}\n]{1,60}?)\s*\}\}/g;

  function findPlaceholders(text) {
    const out = [];
    const seen = new Set();
    String(text || '').replace(PH_RE, (_, name) => {
      const k = norm(name.trim());
      if (!seen.has(k)) { seen.add(k); out.push(name.trim()); }
      return _;
    });
    return out;
  }

  function autoPlaceholderValue(name) {
    const k = norm(name).replace(/\s+/g, ' ').trim();
    const d = new Date();
    if (['data', 'data de hoje', 'data atual', 'hoje'].includes(k)) return d.toLocaleDateString('pt-BR');
    if (['hora', 'horario', 'hora atual'].includes(k)) return d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    if (['data por extenso', 'data extenso'].includes(k)) return d.toLocaleDateString('pt-BR', { day: 'numeric', month: 'long', year: 'numeric' });
    if (k === 'ano') return String(d.getFullYear());
    return '';
  }

  function fillPlaceholders(text, values) {
    return String(text || '').replace(PH_RE, (all, name) => {
      const v = values[norm(name.trim())];
      return v ? v : all;
    });
  }

  /** Abre um formulário com um campo para cada {{marcador}}. Resolve com {chave: valor}. */
  function placeholderDialog(names, { title = 'Preencher campos do modelo' } = {}) {
    return new Promise((resolve) => {
      let done = false;
      const finish = (v) => { if (!done) { done = true; resolve(v); } };
      const form = document.createElement('form');
      form.noValidate = true;
      form.innerHTML = `
        <p class="ph-intro">Preencha os campos abaixo. Os que ficarem em branco continuam marcados no texto como <code class="ph">{{campo}}</code> para você completar depois.</p>
        <div class="ph-grid">
          ${names.map((n, i) => `
            <div class="field">
              <label class="label" for="ph-${i}">${esc(n)}</label>
              <input class="input" id="ph-${i}" data-ph="${esc(norm(n))}" value="${esc(autoPlaceholderValue(n))}" maxlength="500" autocomplete="off" ${i === 0 ? 'data-autofocus' : ''}>
            </div>`).join('')}
        </div>`;
      const collect = () => {
        const values = {};
        $$('input[data-ph]', form).forEach((inp) => { if (inp.value.trim()) values[inp.dataset.ph] = inp.value.trim(); });
        return values;
      };
      const apply = () => { finish(collect()); closeModal(); };
      form.addEventListener('submit', (e) => { e.preventDefault(); apply(); });
      openModal({
        title,
        body: form,
        onClose: () => finish({}),
        actions: [
          { label: 'Deixar para depois', className: 'btn-ghost', onClick: () => { finish({}); closeModal(); } },
          { label: 'Aplicar', className: 'btn-primary', icon: 'check', onClick: apply },
        ],
      });
    });
  }

  /* ---------- Menu de ações flutuante ---------- */
  function showMenu(anchor, items) {
    const menu = $('#ctx-menu');
    if (!menu.hidden && menu._anchor === anchor) { hideMenu(); return; }
    menu.innerHTML = '';
    items.forEach((it) => {
      if (it === '-') { const sep = document.createElement('div'); sep.className = 'ctx-sep'; menu.appendChild(sep); return; }
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `ctx-item${it.danger ? ' danger' : ''}`;
      b.setAttribute('role', 'menuitem');
      b.innerHTML = `${icon(it.icon)}<span>${esc(it.label)}</span>`;
      b.addEventListener('click', () => { hideMenu(); it.onClick(); });
      menu.appendChild(b);
    });
    menu._anchor = anchor;
    anchor.setAttribute('aria-expanded', 'true');
    menu.hidden = false;
    const r = anchor.getBoundingClientRect();
    const w = menu.offsetWidth;
    const h = menu.offsetHeight;
    let left = r.right + window.scrollX - w;
    left = Math.max(window.scrollX + 8, Math.min(left, window.scrollX + window.innerWidth - w - 8));
    let top = r.bottom + window.scrollY + 6;
    if (r.bottom + h + 12 > window.innerHeight && r.top > h + 12) top = r.top + window.scrollY - h - 6;
    menu.style.left = `${left}px`;
    menu.style.top = `${top}px`;
    const first = menu.querySelector('.ctx-item');
    if (first) first.focus({ preventScroll: true });
  }

  function hideMenu() {
    const menu = $('#ctx-menu');
    if (!menu || menu.hidden) return;
    if (menu._anchor) menu._anchor.setAttribute('aria-expanded', 'false');
    menu.hidden = true;
    menu.innerHTML = '';
    menu._anchor = null;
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
    hideMenu();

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
    if (code === 'PGRST204' || /Could not find the '.+' column|column .+ does not exist/i.test(msg)) {
      return MIGRATION_MSG;
    }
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
    hideMenu();
    closeDrawer();
    if (document.body.classList.contains('editor-focus')) setEditorFocus(false);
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
    hideMenu();
    if (name !== 'rel-form' && document.body.classList.contains('editor-focus')) setEditorFocus(false);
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
    updatePhBar();
  }

  function relPlaceholders() {
    return findPlaceholders(`${$('#rel-titulo').value}\n${$('#rel-corpo').value}`);
  }

  function updatePhBar() {
    const names = relPlaceholders();
    $('#rel-ph-bar').hidden = names.length === 0;
    if (names.length) {
      $('#rel-ph-text').textContent = `${plural(names.length, 'campo a preencher', 'campos a preencher')}: ${truncate(names.join(', '), 90)}`;
    }
  }

  async function fillRelPlaceholders() {
    const names = relPlaceholders();
    if (!names.length) { toast('Não há campos {{ }} a preencher.', 'info'); return; }
    const values = await placeholderDialog(names);
    if (!Object.keys(values).length) return;
    const tituloEl = $('#rel-titulo');
    const corpo = $('#rel-corpo');
    tituloEl.value = fillPlaceholders(tituloEl.value, values);
    const novo = fillPlaceholders(corpo.value, values);
    if (novo !== corpo.value) applyAIReplacement(corpo, 0, corpo.value.length, corpo.value, novo);
    updateCounter();
    saveDraft();
    const restantes = relPlaceholders().length;
    toast(restantes ? `Campos preenchidos. Ainda restam ${restantes}.` : 'Todos os campos foram preenchidos.', 'success');
  }

  function setEditorFocus(on) {
    document.body.classList.toggle('editor-focus', on);
    const btn = $('#rel-focus');
    btn.setAttribute('aria-pressed', String(on));
    btn.innerHTML = on
      ? `${icon('minimize')}<span>Sair da tela cheia</span>`
      : `${icon('maximize')}<span>Tela cheia</span>`;
    if (on) $('#rel-corpo').focus();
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

    const pendentes = relPlaceholders();
    if (pendentes.length) {
      const ok = await confirmDialog({
        title: 'Há campos não preenchidos',
        message: `O texto ainda tem ${plural(pendentes.length, 'campo', 'campos')} entre {{ }}: ${truncate(pendentes.join(', '), 160)}.\n\nDeseja salvar mesmo assim?`,
        confirmText: 'Salvar mesmo assim',
      });
      if (!ok) return;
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

    const natSel = $('#rel-filter-natureza');
    const natCurrent = natSel.value;
    const naturezas = localeSort(uniqueCI(state.relatorios.map((r) => r.natureza)));
    natSel.innerHTML = `<option value="">Todas as naturezas</option>${naturezas.map((t) => `<option value="${esc(t)}">${esc(t)}</option>`).join('')}`;
    natSel.value = naturezas.includes(natCurrent) ? natCurrent : '';

    const tipoFilter = filterSel.value;
    const natFilter = natSel.value;
    const terms = norm($('#rel-search').value.trim()).split(/\s+/).filter(Boolean);
    const list = state.relatorios.filter((r) => {
      if (tipoFilter && norm(r.tipo_relatorio) !== norm(tipoFilter)) return false;
      if (natFilter && norm(r.natureza) !== norm(natFilter)) return false;
      if (!terms.length) return true;
      const hay = relHaystack(r);
      return terms.every((t) => hay.includes(t));
    });
    const sort = $('#rel-sort').value;
    if (sort === 'antigos') list.sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
    else if (sort === 'titulo') list.sort((a, b) => String(a.titulo).localeCompare(String(b.titulo), 'pt-BR', { sensitivity: 'base', numeric: true }));
    else list.sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)));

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
            <button type="button" class="btn btn-secondary btn-sm" data-act="download" title="Baixar" aria-haspopup="menu" aria-expanded="false">${icon('download')}<span>Baixar</span></button>
            <button type="button" class="btn btn-ghost btn-sm" data-act="more" title="Mais ações" aria-label="Mais ações" aria-haspopup="menu" aria-expanded="false">${icon('more')}</button>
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
        { label: 'Imprimir / PDF', className: 'btn-secondary', icon: 'printer', onClick: () => printModal() },
        { label: 'Word', className: 'btn-secondary', icon: 'word', onClick: () => downloadRtf(r) },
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
    const nome = `${slugify(r.titulo)}.txt`;
    downloadBlob(['\uFEFF', texto], 'text/plain;charset=utf-8', nome);
    toast(`Download iniciado: ${nome}`, 'success');
  }

  /** Gera um .RTF (abre direto no Word) com título, metadados e texto justificado. */
  function downloadRtf(r) {
    const meta = [
      `Natureza: ${r.natureza || '—'}`,
      `Tipo de relatório: ${r.tipo_relatorio || '—'}`,
      `Atualizado em: ${fmtDateTime(r.updated_at)}`,
    ].join('\n');
    const rtf = [
      '{\\rtf1\\ansi\\ansicpg1252\\deff0\\uc1',
      '{\\fonttbl{\\f0\\fswiss\\fcharset0 Arial;}}',
      '\\paperw11906\\paperh16838\\margl1701\\margr1134\\margt1701\\margb1134',
      `{\\pard\\qc\\sa240\\b\\fs28 ${rtfEscape(r.titulo)}\\par}`,
      `{\\pard\\sa240\\fs20 ${rtfEscape(meta)}\\par}`,
      `{\\pard\\qj\\sa120\\sl360\\slmult1\\fs24 ${rtfEscape(r.conteudo || '')}\\par}`,
      '}',
    ].join('\n');
    const nome = `${slugify(r.titulo)}.rtf`;
    downloadBlob([rtf], 'application/rtf', nome);
    toast(`Download iniciado: ${nome} (abre no Word)`, 'success');
  }

  function printModal() {
    document.body.classList.add('print-modal');
    const done = () => { document.body.classList.remove('print-modal'); window.removeEventListener('afterprint', done); };
    window.addEventListener('afterprint', done);
    window.print();
    setTimeout(done, 1500);
  }

  async function duplicateRelatorio(r) {
    if (relFormDirty()) {
      const ok = await confirmDialog({
        title: 'Substituir o formulário?',
        message: 'O formulário de cadastro contém alterações não salvas, que serão substituídas pela cópia.',
        confirmText: 'Continuar',
      });
      if (!ok) return;
    }
    clearUndoFor($('#rel-corpo'));
    setRelForm({ titulo: `${r.titulo} (cópia)`, natureza: r.natureza, tipo_relatorio: r.tipo_relatorio, conteudo: r.conteudo }, null);
    state.relSnapshot = EMPTY_REL;
    saveDraft();
    showSection('rel-form');
    $('#rel-titulo').focus();
    toast('Cópia criada no formulário. Ajuste o que precisar e clique em Salvar.', 'info', 5500);
  }

  /** Linha toda em MAIÚSCULAS (como os títulos gerados por "Usar Modelo") vira título de seção. */
  function isHeadingLine(line) {
    const t = line.trim();
    if (t.length < 3 || t.length > 100) return false;
    if (!/[A-Za-zÀ-ÿ]/.test(t)) return false;
    return t === t.toLocaleUpperCase('pt-BR') && t !== t.toLocaleLowerCase('pt-BR');
  }

  function textoParaSecoes(texto) {
    const secoes = [];
    let atual = null;
    normalizeNewlines(texto).split('\n').forEach((line) => {
      if (isHeadingLine(line)) {
        atual = { titulo_secao: line.trim(), linhas: [] };
        secoes.push(atual);
      } else {
        if (!atual) { atual = { titulo_secao: 'Texto', linhas: [] }; secoes.push(atual); }
        atual.linhas.push(line);
      }
    });
    return secoes
      .map((x) => ({ titulo_secao: x.titulo_secao, conteudo_padrao: x.linhas.join('\n').replace(/^\s*\n|\s+$/g, '') }))
      .filter((x, i, arr) => !(x.titulo_secao === 'Texto' && !x.conteudo_padrao && arr.length > 1));
  }

  async function relatorioParaModelo(r) {
    if (modFormDirty()) {
      const ok = await confirmDialog({
        title: 'Substituir o formulário de modelo?',
        message: 'O formulário de modelo contém alterações não salvas, que serão substituídas.',
        confirmText: 'Continuar',
      });
      if (!ok) return;
    }
    const secoes = textoParaSecoes(r.conteudo || '');
    setModForm({ titulo: r.titulo, categoria: r.tipo_relatorio || 'Outro', secoes: secoes.length ? secoes : [{ titulo_secao: 'Texto', conteudo_padrao: '' }] }, null);
    state.modSnapshot = EMPTY_MOD;
    showSection('mod-form');
    $('#mod-titulo').focus();
    toast(`Modelo montado com ${plural(secoes.length, 'seção', 'seções')}. Revise e clique em “Salvar Modelo”.`, 'info', 6000);
  }

  function relatorioMenu(btn, r) {
    if (btn.dataset.act === 'download') {
      showMenu(btn, [
        { label: 'Word (.RTF)', icon: 'word', onClick: () => downloadRtf(r) },
        { label: 'Texto (.TXT)', icon: 'files', onClick: () => downloadTxt(r) },
        { label: 'Imprimir / salvar PDF', icon: 'printer', onClick: () => { viewRelatorio(r); setTimeout(printModal, 250); } },
      ]);
      return;
    }
    showMenu(btn, [
      { label: 'Copiar texto', icon: 'copy', onClick: async () => toast(await copyText(r.conteudo || '') ? 'Texto copiado.' : 'Não foi possível copiar.', 'success') },
      { label: 'Duplicar', icon: 'duplicate', onClick: () => duplicateRelatorio(r) },
      { label: 'Salvar como modelo', icon: 'template-plus', onClick: () => relatorioParaModelo(r) },
      '-',
      { label: 'Excluir', icon: 'trash', danger: true, onClick: () => deleteRelatorio(r) },
    ]);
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
        <button type="button" class="btn btn-ghost btn-sm keep-focus" data-sec="field" title="Inserir um campo {{ }} na posição do cursor">${icon('braces')}<span>Inserir campo</span></button>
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
      categoria: $('#mod-categoria').value.trim(),
      secoes: $$('#mod-secoes .secao').map((el) => ({
        titulo_secao: el.querySelector('.sec-titulo').value.trim(),
        conteudo_padrao: el.querySelector('.sec-conteudo').value,
      })),
    };
  }

  function serializeMod(d) {
    return JSON.stringify([
      String(d.titulo || '').trim(),
      String(d.categoria || '').trim(),
      (d.secoes || []).map((s) => [String(s.titulo_secao || '').trim(), String(s.conteudo_padrao || '')]),
    ]);
  }
  const EMPTY_MOD = serializeMod({ titulo: '', categoria: '', secoes: [] });

  function modFormDirty() { return serializeMod(modFormData()) !== state.modSnapshot; }

  function setModForm(data, editingId) {
    $('#mod-titulo').value = data.titulo || '';
    $('#mod-categoria').value = data.categoria || '';
    syncCatChips();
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
    setModForm({ titulo: '', categoria: '', secoes: [] }, null);
    state.modSnapshot = EMPTY_MOD;
  }

  function categoriaDe(m) { return String((m && m.categoria) || '').trim() || 'Outro'; }

  function categoriasEmUso() {
    return localeSort(uniqueCI(state.modelos.map(categoriaDe)));
  }

  function refreshCategoriaList() {
    const todas = localeSort(uniqueCI([...CATEGORIAS_PADRAO, ...categoriasEmUso()]));
    $('#categoria-list').innerHTML = todas.map((c) => `<option value="${esc(c)}"></option>`).join('');
    const chips = uniqueCI([...CATEGORIAS_DESTAQUE, ...categoriasEmUso()]).slice(0, 16);
    $('#mod-cat-chips').innerHTML = chips.map((c) => `<button type="button" class="chip" data-cat="${esc(c)}">${esc(c)}</button>`).join('');
    syncCatChips();
  }

  function syncCatChips() {
    const cur = norm($('#mod-categoria').value.trim());
    $$('#mod-cat-chips .chip').forEach((c) => {
      const on = !!cur && norm(c.dataset.cat) === cur;
      c.classList.toggle('active', on);
      c.setAttribute('aria-pressed', String(on));
    });
  }

  async function insertFieldInto(ta) {
    const sel = ta._sel || { start: ta.value.length, end: ta.value.length };
    const nome = await promptDialog({
      title: 'Inserir campo preenchível',
      label: 'Nome do campo (ex.: nome do envolvido, local, placa)',
      placeholder: 'nome do campo',
      confirmText: 'Inserir',
      maxLength: 60,
      validate: (v) => (!v ? 'Informe o nome do campo.' : /[{}]/.test(v) ? 'Não use chaves no nome.' : null),
    });
    if (!nome) return;
    const marcador = `{{${nome}}}`;
    ta.focus();
    ta.setRangeText(marcador, sel.start, sel.end, 'end');
    ta._sel = { start: ta.selectionStart, end: ta.selectionEnd };
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    toast(`Campo ${marcador} inserido.`, 'success', 2500);
  }

  /* ---------- Galeria de modelos prontos ---------- */
  function openGaleria() {
    const prontos = Array.isArray(window.MODELOS_PRONTOS) ? window.MODELOS_PRONTOS : [];
    if (!prontos.length) { toast('A galeria de modelos não foi carregada.', 'error'); return; }
    const cats = uniqueCI(prontos.map((t) => t.categoria));
    const wrap = document.createElement('div');
    wrap.innerHTML = `
      <div class="gal-toolbar" role="group" aria-label="Filtrar por categoria">
        <button type="button" class="chip active" data-gal-cat="">Todos</button>
        ${cats.map((c) => `<button type="button" class="chip" data-gal-cat="${esc(c)}">${esc(c)}</button>`).join('')}
      </div>
      <div class="gal-grid">
        ${prontos.map((t) => `
          <article class="gal-card" data-gal-id="${esc(t.id)}" data-gal-cat-of="${esc(t.categoria)}">
            <span class="badge badge-accent" style="align-self:flex-start">${esc(t.categoria)}</span>
            <h4>${esc(t.titulo)}</h4>
            <p>${esc(t.descricao)}</p>
            <p class="gal-secs">${esc(t.secoes.map((x) => x.titulo_secao).join(' · '))}</p>
            <button type="button" class="btn btn-primary btn-sm" data-gal-use="${esc(t.id)}">${icon('arrow-right')}<span>Usar como base</span></button>
          </article>`).join('')}
      </div>
      <p class="gal-note">Os modelos prontos são pontos de partida genéricos. Ao escolher um, ele abre em “Cadastrar Modelo” para você ajustar aos padrões da sua unidade e salvar.</p>`;

    wrap.addEventListener('click', (e) => {
      const chip = e.target.closest('[data-gal-cat]');
      if (chip) {
        $$('[data-gal-cat]', wrap).forEach((c) => c.classList.toggle('active', c === chip));
        const cat = chip.dataset.galCat;
        $$('.gal-card', wrap).forEach((card) => { card.hidden = !!cat && card.dataset.galCatOf !== cat; });
        return;
      }
      const use = e.target.closest('[data-gal-use]');
      if (use) {
        const t = prontos.find((x) => x.id === use.dataset.galUse);
        closeModal(true);
        if (t) carregarModeloPronto(t);
      }
    });

    openModal({ title: 'Modelos prontos', size: 'lg', body: wrap, actions: [{ label: 'Fechar', className: 'btn-ghost', onClick: () => closeModal() }] });
  }

  async function carregarModeloPronto(t) {
    if (modFormDirty()) {
      const ok = await confirmDialog({
        title: 'Substituir o formulário de modelo?',
        message: 'O formulário de modelo contém alterações não salvas, que serão substituídas pelo modelo pronto.',
        confirmText: 'Continuar',
      });
      if (!ok) return;
    }
    setModForm({ titulo: t.titulo, categoria: t.categoria, secoes: t.secoes.map((x) => ({ ...x })) }, null);
    state.modSnapshot = EMPTY_MOD;
    showSection('mod-form');
    $('#mod-titulo').focus();
    toast('Modelo pronto carregado. Ajuste as seções e clique em “Salvar Modelo”.', 'info', 6000);
  }

  async function duplicateModelo(m) {
    if (modFormDirty()) {
      const ok = await confirmDialog({
        title: 'Substituir o formulário de modelo?',
        message: 'O formulário de modelo contém alterações não salvas, que serão substituídas pela cópia.',
        confirmText: 'Continuar',
      });
      if (!ok) return;
    }
    setModForm({ titulo: `${m.titulo} (cópia)`, categoria: categoriaDe(m), secoes: m.secoes.map((x) => ({ ...x })) }, null);
    state.modSnapshot = EMPTY_MOD;
    showSection('mod-form');
    $('#mod-titulo').focus();
    toast('Cópia do modelo criada. Ajuste e clique em “Salvar Modelo”.', 'info', 5500);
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
    } else if (act === 'field') {
      insertFieldInto(secEl.querySelector('.sec-conteudo'));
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
    if (!d.categoria) {
      setFieldError($('#mod-categoria'), 'Escolha ou digite a categoria (ex.: REDS, Ofício, Aula).');
      if (!firstInvalid) firstInvalid = $('#mod-categoria');
    }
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
        const payload = { titulo: d.titulo, categoria: d.categoria, secoes: d.secoes };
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
        refreshCategoriaList();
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
    refreshCategoriaList();
  }

  function renderModelos() {
    updateNavCounts();
    if (!state.loaded.modelos) return;

    const catSel = $('#mod-filter-cat');
    const catCurrent = catSel.value;
    const cats = categoriasEmUso();
    catSel.innerHTML = `<option value="">Todas as categorias</option>${cats.map((c) => {
      const n = state.modelos.filter((m) => norm(categoriaDe(m)) === norm(c)).length;
      return `<option value="${esc(c)}">${esc(c)} (${n})</option>`;
    }).join('')}`;
    catSel.value = cats.includes(catCurrent) ? catCurrent : '';
    const catFilter = catSel.value;

    const terms = norm($('#mod-search').value.trim()).split(/\s+/).filter(Boolean);
    const list = state.modelos.filter((m) => {
      if (catFilter && norm(categoriaDe(m)) !== norm(catFilter)) return false;
      if (!terms.length) return true;
      const hay = norm([m.titulo, categoriaDe(m), ...m.secoes.map((s) => s.titulo_secao)].join(' \n '));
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
          <p>Crie modelos com seções padronizadas (REDS, BOS, RAT, ofícios, artigos, aulas…) ou comece por um modelo pronto.</p>
          <div class="actions-group" style="justify-content:center">
            <button type="button" class="btn btn-secondary" data-open-gallery>${icon('gallery')}<span>Ver modelos prontos</span></button>
            <button type="button" class="btn btn-primary" data-goto="mod-form">${icon('plus')}<span>Cadastrar Modelo</span></button>
          </div>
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
            <div class="meta"><span class="badge badge-accent">${esc(categoriaDe(m))}</span></div>
            <p class="dates">${plural(n, 'seção', 'seções')} · Atualizado em ${esc(fmtDateTime(m.updated_at || m.created_at))}</p>
            ${n ? `<div class="chips">${shown.map((s) => `<span class="chip-static" title="${esc(s.titulo_secao)}">${esc(s.titulo_secao || '(sem título)')}</span>`).join('')}${rest > 0 ? `<span class="chip-static">+${rest}</span>` : ''}</div>` : ''}
          </div>
          <div class="item-actions">
            <button type="button" class="btn btn-primary btn-sm" data-act="use" title="Usar este modelo em um novo relatório">${icon('arrow-right')}<span>Usar Modelo</span></button>
            <button type="button" class="btn btn-secondary btn-sm" data-act="view" title="Visualizar">${icon('eye')}<span>Visualizar</span></button>
            <button type="button" class="btn btn-secondary btn-sm" data-act="edit" title="Editar">${icon('edit')}<span>Editar</span></button>
            <button type="button" class="btn btn-ghost btn-sm" data-act="more" title="Mais ações" aria-label="Mais ações" aria-haspopup="menu" aria-expanded="false">${icon('more')}</button>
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
      body: `<div class="meta" style="margin-bottom:6px"><span class="badge badge-accent">${esc(categoriaDe(m))}</span></div>${body}`,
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

    let corpo = m.secoes
      .map((s) => {
        const titulo = String(s.titulo_secao || '').trim().toLocaleUpperCase('pt-BR');
        const conteudo = String(s.conteudo_padrao || '').replace(/\s+$/, '');
        return `${titulo}\n${conteudo}`;
      })
      .join('\n\n');
    let titulo = m.titulo;

    // Campos {{ }}: pergunta os valores antes de montar o relatório
    const campos = findPlaceholders(`${titulo}\n${corpo}`);
    if (campos.length) {
      const values = await placeholderDialog(campos, { title: `Preencher campos — ${truncate(m.titulo, 60)}` });
      corpo = fillPlaceholders(corpo, values);
      titulo = fillPlaceholders(titulo, values);
    }

    // A categoria do modelo sugere o Tipo de Relatório; a Natureza fica para o usuário
    const categoria = categoriaDe(m);
    const tipoSugerido = categoria !== 'Outro' ? categoria : '';

    clearUndoFor($('#rel-corpo'));
    setRelForm({ titulo, natureza: '', tipo_relatorio: tipoSugerido, conteudo: corpo }, null);
    state.relSnapshot = EMPTY_REL; // conta como conteúdo novo (gera rascunho)
    addAttention();
    saveDraft();
    showSection('rel-form');
    $('#rel-natureza').focus();
    const pend = relPlaceholders().length;
    toast(
      `Modelo aplicado. Preencha ${tipoSugerido ? '“Natureza”' : '“Natureza” e “Tipo de Relatório”'} antes de salvar${pend ? ` (${plural(pend, 'campo', 'campos')} {{ }} pendentes)` : ''}.`,
      'info', 6500
    );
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

  /** Aviso para normas em vigor cuja data de fim está próxima (até 30 dias). */
  function venceBadge(n, st) {
    if (st !== 'vigor' || !n.data_fim) return '';
    const dias = daysFromToday(n.data_fim);
    if (dias === null || dias < 0 || dias > 30) return '';
    const txt = dias === 0 ? 'Vence hoje' : `Vence em ${plural(dias, 'dia', 'dias')}`;
    return `<span class="badge badge-warning vence">${icon('alert')}${txt}</span>`;
  }

  function referenciaNorma(n) {
    return [`${n.tipo} ${n.numero}`, n.assunto, n.link].filter(Boolean).join(' — ');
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

    const sort = $('#norma-sort').value;
    const cmp = (a, b) => String(a || '').localeCompare(String(b || ''), 'pt-BR', { sensitivity: 'base', numeric: true });
    if (sort === 'tipo') list.sort((a, b) => cmp(a.n.tipo, b.n.tipo) || cmp(a.n.numero, b.n.numero));
    else if (sort === 'vigencia') list.sort((a, b) => cmp(b.n.data_inicio || '', a.n.data_inicio || '') || cmp(b.n.created_at, a.n.created_at));
    else if (sort === 'situacao') list.sort((a, b) => cmp(b.st, a.st) || cmp(a.n.tipo, b.n.tipo) || cmp(a.n.numero, b.n.numero));
    else list.sort((a, b) => cmp(b.n.created_at, a.n.created_at));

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
          ${venceBadge(n, st)}
          <div class="card-actions">
            ${linkButton(n, false)}
            <button type="button" class="btn btn-secondary btn-sm" data-act="copy" title="Copiar referência (tipo, número, assunto e link)">${icon('copy')}<span>Copiar</span></button>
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
                <th scope="col" class="col-tipo">Tipo</th>
                <th scope="col" class="col-num">Número</th>
                <th scope="col" class="col-assunto">Assunto</th>
                <th scope="col" class="col-vig">Vigência</th>
                <th scope="col" class="col-sit">Situação</th>
                <th scope="col" class="col-acoes ta-right">Ações</th>
              </tr>
            </thead>
            <tbody>
              ${list.map(({ n, st }) => `
                <tr data-id="${esc(n.id)}">
                  <td data-label="Tipo" class="col-tipo">${esc(n.tipo)}</td>
                  <td data-label="Número" class="col-num">${esc(n.numero)}</td>
                  <td data-label="Assunto" class="col-assunto">${esc(n.assunto)}</td>
                  <td data-label="Vigência" class="col-vig">${esc(vigenciaText(n))}${n.revogada_manual ? '<br><span class="manual-tag">Revogada manualmente</span>' : ''}</td>
                  <td data-label="Situação" class="col-sit">${statusBadge(st)}${venceBadge(n, st)}</td>
                  <td data-label="Ações" class="col-acoes ta-right">
                    <div class="row-actions">
                      ${linkButton(n, true)}
                      <button type="button" class="btn-icon sm" data-act="copy" title="Copiar referência" aria-label="Copiar referência de ${esc(n.tipo)} ${esc(n.numero)}">${icon('copy')}</button>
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

    // Fecha o menu de ações ao clicar fora
    document.addEventListener('mousedown', (e) => {
      const menu = $('#ctx-menu');
      if (menu.hidden || menu.contains(e.target)) return;
      if (menu._anchor && menu._anchor.contains(e.target)) return;
      hideMenu();
    });
    window.addEventListener('scroll', () => hideMenu(), { passive: true });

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
        const menu = $('#ctx-menu');
        if (!menu.hidden) { const a = menu._anchor; hideMenu(); if (a) a.focus(); e.preventDefault(); return; }
        if (!pop.hidden) { hidePopover(); e.preventDefault(); return; }
        if (!modal.hidden) { closeModal(); e.preventDefault(); return; }
        if (document.body.classList.contains('editor-focus')) { setEditorFocus(false); e.preventDefault(); return; }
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
      if (e.target.closest('[data-open-gallery]')) openGaleria();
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
      if (e.target.id === 'rel-titulo') {
        if (state.editingRelId) $('#rel-edit-name').textContent = e.target.value;
        updatePhBar();
      }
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
    $('#rel-ph-fill').addEventListener('click', fillRelPlaceholders);
    $('#rel-focus').addEventListener('click', () => setEditorFocus(!document.body.classList.contains('editor-focus')));
    $('#rel-cancel-edit').addEventListener('click', cancelRelEdit);

    /* ---------- Meus Relatórios ---------- */
    $('#rel-new').addEventListener('click', newRelatorio);
    $('#rel-search').addEventListener('input', debounce(renderRelatorios, 150));
    $('#rel-filter-tipo').addEventListener('change', renderRelatorios);
    $('#rel-filter-natureza').addEventListener('change', renderRelatorios);
    $('#rel-sort').addEventListener('change', () => { lsSet('rel-sort', $('#rel-sort').value); renderRelatorios(); });
    if (lsGet('rel-sort')) $('#rel-sort').value = lsGet('rel-sort');
    $('#rel-list').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-act]');
      if (!btn) return;
      const card = btn.closest('[data-id]');
      const r = card && state.relatorios.find((x) => x.id === card.dataset.id);
      if (!r) return;
      const act = btn.dataset.act;
      if (act === 'view') viewRelatorio(r);
      else if (act === 'edit') editRelatorio(r);
      else if (act === 'download' || act === 'more') relatorioMenu(btn, r);
    });

    /* ---------- Modelo ---------- */
    $('#mod-form').addEventListener('submit', (e) => { e.preventDefault(); saveModelo(); });
    $('#mod-form').addEventListener('input', (e) => {
      if (e.target.classList.contains('invalid')) setFieldError(e.target, '');
      if (e.target.classList.contains('sec-conteudo')) updateSecCounter(e.target.closest('.secao'));
    });
    $('#mod-add-secao').addEventListener('click', () => addSecao());
    $('#mod-cat-chips').addEventListener('click', (e) => {
      const chip = e.target.closest('[data-cat]');
      if (!chip) return;
      $('#mod-categoria').value = chip.dataset.cat;
      setFieldError($('#mod-categoria'), '');
      syncCatChips();
    });
    $('#mod-categoria').addEventListener('input', syncCatChips);
    $('#mod-filter-cat').addEventListener('change', renderModelos);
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
      else if (act === 'more') {
        showMenu(btn, [
          { label: 'Duplicar', icon: 'duplicate', onClick: () => duplicateModelo(m) },
          '-',
          { label: 'Excluir', icon: 'trash', danger: true, onClick: () => deleteModelo(m) },
        ]);
      }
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
    if (lsGet('norma-sort')) $('#norma-sort').value = lsGet('norma-sort');
    $('#norma-sort').addEventListener('change', () => { lsSet('norma-sort', $('#norma-sort').value); renderNormas(); });
    refreshCategoriaList();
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
      } else if (btn.dataset.act === 'copy') {
        const ok = await copyText(referenciaNorma(n));
        toast(ok ? 'Referência copiada.' : 'Não foi possível copiar.', ok ? 'success' : 'error', 2500);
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
