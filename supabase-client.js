/* ==========================================================================
   supabase-client.js
   - Aplica o tema salvo ANTES da renderização (evita "piscar" a tela).
   - Cria o cliente Supabase a partir de window.__ENV__ (servido por /env.js,
     que vem das variáveis de ambiente do Netlify).
   ========================================================================== */
(function applySavedTheme() {
  try {
    var saved = localStorage.getItem('theme');
    var dark = saved ? saved === 'dark' : window.matchMedia('(prefers-color-scheme: dark)').matches;
    document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
  } catch (e) {
    document.documentElement.setAttribute('data-theme', 'light');
  }
})();

(function initSupabase() {
  var env = window.__ENV__ || {};

  // O link de redefinição de senha chega com "type=recovery" na URL.
  // Guardamos isso antes que o Supabase limpe a URL.
  window.__AUTH_RECOVERY__ =
    /type=recovery/.test(window.location.hash) || /type=recovery/.test(window.location.search);

  window.sbClient = null;
  window.sbConfigError = null;

  if (!window.supabase || typeof window.supabase.createClient !== 'function') {
    window.sbConfigError =
      'Não foi possível carregar a biblioteca do Supabase (CDN). Verifique sua conexão com a internet e recarregue a página.';
    return;
  }

  if (!env.SUPABASE_URL || !env.SUPABASE_ANON_KEY) {
    window.sbConfigError =
      'As variáveis SUPABASE_URL e SUPABASE_ANON_KEY não estão configuradas no Netlify (Site configuration → Environment variables). ' +
      'Após configurá-las, faça um novo deploy. Em ambiente local, use "netlify dev".';
    return;
  }

  try {
    window.sbClient = window.supabase.createClient(env.SUPABASE_URL, env.SUPABASE_ANON_KEY, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
    });
  } catch (e) {
    window.sbConfigError = 'Configuração do Supabase inválida: ' + (e && e.message ? e.message : e);
  }
})();
