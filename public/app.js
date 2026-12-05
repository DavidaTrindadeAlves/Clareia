const app = document.querySelector('#app');
const toastElement = document.querySelector('#toast');
const pageTitle = document.querySelector('#page-title');
const THEME_STORAGE_KEY = 'clareia-theme';
const AREA_LABELS = {
  linguagens: 'Linguagens',
  humanas: 'Ciências Humanas',
  natureza: 'Ciências da Natureza',
  matematica: 'Matemática',
};
const DAY_INFO = {
  1: { title: 'Linguagens e Ciências Humanas', areas: ['linguagens', 'humanas'], duration: '5h30' },
  2: { title: 'Ciências da Natureza e Matemática', areas: ['natureza', 'matematica'], duration: '5h' },
};
const SYNC_TIPS = [
  { icon: '💧', message: 'Enquanto carregamos suas questões, hidrate o vestibulando: que tal um gole de água?' },
  { icon: '🧠', message: 'Dica de prova: se uma questão empacar, marque e volte depois. Não deixe uma só roubar seu tempo.' },
  { icon: '🌿', message: 'Pausa estratégica: solte os ombros e respire fundo. Até o gabarito precisa de um tempinho.' },
  { icon: '👀', message: 'Descanse a vista por 20 segundos olhando para longe. As questões continuam aqui!' },
  { icon: '✍️', message: 'Na redação, reserve uns minutinhos no final para revisar sua proposta de intervenção.' },
];
const state = {
  view: 'home',
  exam: null,
  activeExamId: null,
  questionIndex: 0,
  examChecks: {},
  focusMode: false,
  theme: localStorage.getItem(THEME_STORAGE_KEY) === 'dark' ? 'dark' : 'light',
  examTimer: null,
  toastTimer: null,
  essayId: null,
  newEssay: false,
  essayTimer: null,
  essaySavePending: false,
  syncPoll: null,
  syncTipTimer: null,
  syncTipIndex: 0,
  authRequired: false,
  authClient: null,
  authUser: null,
  isAdmin: false,
  authMode: 'login',
  authEmail: '',
};
const PASSWORD_SPECIAL_CHARACTERS = new Set(Array.from("!@#$%^&*()_+-=[]{};':\"\\|<>?,./`~"));

function escapeHtml(value = '') {
  return String(value).replace(/[&<>"']/g, (char) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[char]);
}

async function api(url, options = {}) {
  const headers = { 'content-type': 'application/json', ...(options.headers || {}) };
  if (state.authRequired && state.authClient) {
    const { data: { session } } = await state.authClient.auth.getSession();
    if (session?.access_token) headers.authorization = `Bearer ${session.access_token}`;
  }
  const response = await fetch(url, {
    ...options,
    credentials: 'same-origin',
    headers,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data.error || `A solicitação falhou (${response.status}).`);
    error.status = response.status;
    error.data = data;
    throw error;
  }
  return data;
}

async function adminApi(url, options = {}) {
  let token = sessionStorage.getItem('clareia-admin-token');
  if (!token) {
    token = window.prompt('Digite a chave administrativa configurada na Vercel.');
    if (!token) throw new Error('A chave administrativa é necessária para essa ação.');
  }
  try {
    const result = await api(url, {
      ...options,
      headers: { ...(options.headers || {}), 'x-admin-token': token },
    });
    sessionStorage.setItem('clareia-admin-token', token);
    return result;
  } catch (error) {
    if (error.status === 401) sessionStorage.removeItem('clareia-admin-token');
    throw error;
  }
}

function notify(message, type = 'success') {
  clearTimeout(state.toastTimer);
  toastElement.textContent = message;
  toastElement.className = `toast show${type === 'error' ? ' error' : ''}`;
  state.toastTimer = setTimeout(() => { toastElement.className = 'toast'; }, 3800);
}

function updateThemeControls() {
  const isDark = state.theme === 'dark';
  const label = isDark ? 'Ativar modo claro' : 'Ativar modo escuro';
  document.querySelectorAll('.theme-toggle').forEach((button) => {
    button.textContent = isDark ? '☀' : '☾';
    button.setAttribute('aria-label', label);
    button.setAttribute('aria-pressed', String(isDark));
    button.title = label;
  });
}

function toggleTheme() {
  state.theme = state.theme === 'dark' ? 'light' : 'dark';
  localStorage.setItem(THEME_STORAGE_KEY, state.theme);
  document.documentElement.dataset.theme = state.theme;
  document.querySelector('meta[name="theme-color"]').content = state.theme === 'dark' ? '#111816' : '#111827';
  updateThemeControls();
}

function setView(view) {
  if (state.authRequired && !state.authUser && view !== 'auth') {
    renderAuth('login');
    return;
  }
  if (view === 'admin' && !state.isAdmin) {
    notify('Esta área é restrita a administradores.', 'error');
    return;
  }
  state.view = view;
  state.examTimer && clearInterval(state.examTimer);
  state.examTimer = null;
  clearInterval(state.syncPoll);
  state.syncPoll = null;
  stopSyncTips();
  const appShell = document.querySelector('.app-shell');
  appShell.classList.toggle('exam-mode', view === 'exam');
  appShell.classList.toggle('focus-mode', view === 'exam' && state.focusMode);
  const labels = {
    home: 'Início',
    simulados: 'Simulados',
    redacao: 'Redação',
    admin: 'Banco de questões',
    exam: `Simulado — Dia ${state.exam ? state.exam.day : ''}`,
    results: 'Resultado do simulado',
  };
  pageTitle.textContent = labels[view] || 'Preparação';
  document.querySelectorAll('[data-nav]').forEach((item) => {
    item.classList.toggle('active', item.dataset.nav === view);
  });
  if (view === 'home') renderHome();
  else if (view === 'simulados') renderSimulados();
  else if (view === 'admin') renderAdmin();
  else if (view === 'redacao') renderEssays();
  else if (view === 'exam') renderExam();
  else if (view === 'results') renderResults();
}

function isConfirmedUser(user) {
  return Boolean(user && (user.email_confirmed_at || user.confirmed_at));
}

function updateAccountDisplay() {
  const accountEmail = document.querySelector('#account-email');
  const signOutButton = document.querySelector('#signout-button');
  const localBadge = document.querySelector('#storage-badge');
  const profileName = document.querySelector('#profile-name');
  const profileSubtitle = document.querySelector('#profile-subtitle');
  const profileAvatar = document.querySelector('#profile-avatar');
  document.querySelectorAll('[data-admin-only]').forEach((item) => {
    item.hidden = !state.isAdmin;
  });
  if (accountEmail) accountEmail.textContent = state.authUser?.email || '';
  if (signOutButton) signOutButton.hidden = !state.authUser;
  if (profileName) profileName.textContent = state.authUser?.email || 'Estudante';
  if (profileSubtitle) profileSubtitle.textContent = state.authUser ? 'Minha conta' : 'Minha jornada';
  if (profileAvatar) profileAvatar.textContent = state.authUser?.email?.[0]?.toUpperCase() || 'E';
  if (localBadge) {
    localBadge.innerHTML = state.authRequired
      ? '<span></span> Conta conectada'
      : '<span></span> Seus dados ficam neste dispositivo';
  }
}

async function activateUser(user) {
  if (!isConfirmedUser(user)) {
    renderAuth('login', 'Confirme seu email antes de entrar.');
    return;
  }
  const adminAccess = await api('/api/admin/access');
  state.authUser = user;
  state.isAdmin = adminAccess.isAdmin === true;
  document.querySelector('.app-shell').classList.remove('auth-mode');
  updateAccountDisplay();
  if (state.view === 'auth') setView('home');
}

function renderAuth(mode = 'login', message = '', { allowResendConfirmation = false } = {}) {
  const appShell = document.querySelector('.app-shell');
  const heading = {
    login: ['Boas-vindas de volta', 'Entre para continuar sua preparação.'],
    signup: ['Crie sua conta', 'Sua jornada de estudos começa com um passo.'],
    recover: ['Recuperar senha', 'Enviaremos um link para o email cadastrado.'],
    reset: ['Nova senha', 'Escolha uma senha forte para proteger sua conta.'],
    'check-email': ['Confira seu email', 'Enviamos as instruções para continuar.'],
  }[mode] || ['Acesse o Clareia', 'Entre para continuar sua preparação.'];
  const showEmail = ['login', 'signup', 'recover'].includes(mode);
  const showPassword = ['login', 'signup', 'reset'].includes(mode);
  const passwordLabel = mode === 'reset' ? 'Nova senha' : 'Senha';
  const confirmationEmailField = mode === 'check-email' && allowResendConfirmation ? `
    <label class="auth-field">Email
      <input id="auth-confirm-email" type="email" autocomplete="email" maxlength="254" value="${escapeHtml(state.authEmail)}" required>
    </label>` : '';
  const formFields = showEmail ? `
    <label class="auth-field">Email
      <input type="email" name="email" autocomplete="email" maxlength="254" value="${escapeHtml(state.authEmail)}" required>
    </label>` : '';
  const passwordFields = showPassword ? `
    ${renderPasswordField({
      id: 'auth-password',
      name: 'password',
      label: passwordLabel,
      autocomplete: mode === 'login' ? 'current-password' : 'new-password',
      minLength: mode === 'login' ? 0 : 8,
      hint: mode === 'login' ? '' : 'Use 8 ou mais caracteres, com uma letra maiúscula e um símbolo.',
    })}
    ${mode === 'signup' || mode === 'reset' ? renderPasswordField({
      id: 'auth-confirm-password',
      name: 'confirm-password',
      label: 'Confirme a senha',
      autocomplete: 'new-password',
      minLength: 8,
    }) : ''}` : '';
  const messageMarkup = message ? `<div class="auth-message" role="status">${escapeHtml(message)}</div>` : '';
  let formMarkup = '';
  if (['login', 'signup', 'recover', 'reset'].includes(mode)) {
    const buttonLabel = {
      login: 'Entrar',
      signup: 'Criar conta',
      recover: 'Enviar link de recuperação',
      reset: 'Salvar nova senha',
    }[mode];
    formMarkup = `<form id="auth-form" class="auth-form" data-auth-form-mode="${mode}">
      ${formFields}${passwordFields}
      <button class="button auth-submit" type="submit">${buttonLabel}</button>
    </form>`;
  } else {
    formMarkup = `${allowResendConfirmation ? '<button class="button auth-submit" type="button" data-auth-action="resend-confirmation">Reenviar email de confirmação</button>' : ''}<button class="button auth-submit" type="button" data-auth-mode="login">Voltar para entrar</button>`;
  }
  const links = mode === 'login'
    ? '<div class="auth-links"><button type="button" data-auth-mode="recover">Esqueci minha senha</button><span>Não tem conta? <button type="button" data-auth-mode="signup">Criar conta</button></span></div>'
    : mode === 'signup' || mode === 'recover'
      ? '<div class="auth-links"><span>Já tem conta? <button type="button" data-auth-mode="login">Entrar</button></span></div>'
      : '';
  state.view = 'auth';
  state.authMode = mode;
  appShell.classList.add('auth-mode');
  pageTitle.textContent = 'Acesso à conta';
  app.innerHTML = `<section class="auth-card">
    <div class="auth-brand"><span class="brand-mark" aria-hidden="true">c</span><span>clareia<span class="brand-dot">.</span></span></div>
    <div class="eyebrow">Sua preparação, no seu espaço</div>
    <h1>${heading[0]}</h1>
    <p class="auth-intro">${heading[1]}</p>
    ${messageMarkup}${confirmationEmailField}${formMarkup}${links}
    <p class="auth-security">Sua senha é protegida pelo Supabase e nunca é armazenada pelo Clareia.</p>
  </section>`;
  document.querySelector('#auth-form')?.addEventListener('submit', submitAuthForm);
  updateAccountDisplay();
}

function renderPasswordField({ id, name, label, autocomplete, minLength, hint = '' }) {
  const minimumLength = minLength ? `minlength="${minLength}"` : '';
  return `<div class="auth-field">
    <label for="${id}">${label}</label>
    <div class="auth-password-control">
      <input id="${id}" type="password" name="${name}" autocomplete="${autocomplete}" ${minimumLength} required>
      <button class="auth-password-toggle" type="button" data-action="toggle-password" data-target="${id}" aria-controls="${id}" aria-label="Mostrar senha" aria-pressed="false">Mostrar</button>
    </div>
    ${hint ? `<small>${hint}</small>` : ''}
  </div>`;
}

function validateNewPassword(password) {
  if (password.length < 8) throw new Error('A senha precisa ter pelo menos 8 caracteres.');
  if (!/[A-Z]/.test(password)) throw new Error('A senha precisa ter pelo menos uma letra maiúscula.');
  if (![...PASSWORD_SPECIAL_CHARACTERS].some((character) => password.includes(character))) {
    throw new Error('A senha precisa ter pelo menos um símbolo, como ! ou @.');
  }
}

async function submitAuthForm(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const mode = form.dataset.authFormMode;
  const submit = form.querySelector('button[type="submit"]');
  const email = form.elements.email?.value.trim().toLowerCase();
  const password = form.elements.password?.value;
  state.authEmail = email || state.authEmail;
  submit.disabled = true;
  try {
    if (mode === 'login') {
      const { data, error } = await state.authClient.auth.signInWithPassword({ email, password });
      if (error) {
        if (error.status === 400 || error.status === 401) {
          throw new Error('Email ou senha incorretos. Se acabou de se cadastrar, confirme seu email primeiro.');
        }
        throw new Error(error.message);
      }
      if (!isConfirmedUser(data.user)) {
        await state.authClient.auth.signOut();
        renderAuth('login', 'Confirme seu email pelo link enviado antes de entrar.');
        return;
      }
      await activateUser(data.user);
    } else if (mode === 'signup') {
      validateNewPassword(password);
      if (password !== form.elements['confirm-password'].value) throw new Error('As senhas não coincidem.');
      const { data, error } = await state.authClient.auth.signUp({
        email,
        password,
        options: { emailRedirectTo: window.location.origin },
      });
      if (error) throw new Error(error.message);
      if (isConfirmedUser(data.user) && data.session) await activateUser(data.user);
      else renderAuth('check-email', `Enviamos um link de confirmação para ${email}. Confirme o endereço para liberar sua conta.`, {
        allowResendConfirmation: true,
      });
    } else if (mode === 'recover') {
      const { error } = await state.authClient.auth.resetPasswordForEmail(email, {
        redirectTo: `${window.location.origin}/?auth=recovery`,
      });
      if (error) throw new Error(error.message);
      renderAuth('check-email', 'Se esse email estiver cadastrado, você receberá um link para redefinir a senha.');
    } else if (mode === 'reset') {
      validateNewPassword(password);
      if (password !== form.elements['confirm-password'].value) throw new Error('As senhas não coincidem.');
      const { data, error } = await state.authClient.auth.updateUser({ password });
      if (error) throw new Error(error.message);
      window.history.replaceState({}, '', window.location.pathname);
      await activateUser(data.user);
    }
  } catch (error) {
    renderAuth(mode, error.message);
  } finally {
    if (submit.isConnected) submit.disabled = false;
  }
}

async function initializeApp() {
  updateThemeControls();
  try {
    const authConfig = await api('/api/auth/config');
    state.authRequired = authConfig.enabled;
    if (!state.authRequired) {
      state.isAdmin = true;
      updateAccountDisplay();
      setView('home');
      return;
    }
    if (!window.ClareiaAuth?.createClient || !authConfig.supabaseUrl || !authConfig.supabaseAnonKey) {
      throw new Error('A configuração de autenticação está incompleta. Confira as variáveis do Supabase na Vercel.');
    }
    const callbackParams = [
      new URLSearchParams(window.location.search),
      new URLSearchParams(window.location.hash.slice(1)),
    ];
    const callbackError = callbackParams
      .map((params) => ({
        error: params.get('error'),
        code: params.get('error_code'),
      }))
      .find(({ error, code }) => error || code);
    if (callbackError) {
      const callbackUrl = new URL(window.location.href);
      ['error', 'error_code', 'error_description'].forEach((key) => callbackUrl.searchParams.delete(key));
      const callbackHash = new URLSearchParams(callbackUrl.hash.slice(1));
      if (callbackHash.has('error') || callbackHash.has('error_code')) callbackUrl.hash = '';
      window.history.replaceState({}, '', `${callbackUrl.pathname}${callbackUrl.search}${callbackUrl.hash}`);
    }
    state.authClient = window.ClareiaAuth.createClient(authConfig.supabaseUrl, authConfig.supabaseAnonKey, {
      auth: { flowType: 'pkce', persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
    });
    state.authClient.auth.onAuthStateChange((event) => {
      if (event === 'PASSWORD_RECOVERY') {
        setTimeout(() => renderAuth('reset'), 0);
      } else if (event === 'SIGNED_OUT' && state.authUser) {
        state.authUser = null;
        state.isAdmin = false;
        updateAccountDisplay();
        setTimeout(() => renderAuth('login', 'Sua sessão foi encerrada. Entre novamente para continuar.'), 0);
      }
    });
    const { data: { session }, error } = await state.authClient.auth.getSession();
    if (error) throw error;
    const isRecoveryFlow = new URLSearchParams(window.location.search).get('auth') === 'recovery';
    if (session) {
      const { data: { user }, error: userError } = await state.authClient.auth.getUser();
      if (!userError && isConfirmedUser(user)) {
        if (isRecoveryFlow) {
          renderAuth('reset');
          return;
        }
        await activateUser(user);
        setView('home');
        return;
      }
      await state.authClient.auth.signOut();
    }
    if (callbackError) {
      const expiredLink = callbackError.code === 'otp_expired';
      if (expiredLink && isRecoveryFlow) {
        renderAuth('login', 'Esse link de recuperação expirou ou já foi usado. Solicite outro.');
      } else if (expiredLink) {
        renderAuth('check-email', 'Este link de confirmação expirou ou já foi usado. Informe seu email para receber outro.', {
          allowResendConfirmation: true,
        });
      } else {
        renderAuth('login', 'Não foi possível confirmar o email. Tente novamente ou solicite ajuda.');
      }
      return;
    }
    if (isRecoveryFlow) {
      renderAuth('login', 'Esse link de recuperação expirou ou já foi usado. Solicite outro.');
      return;
    }
    renderAuth('login');
  } catch (error) {
    if (state.authRequired) document.querySelector('.app-shell').classList.add('auth-mode');
    app.innerHTML = `<div class="notice"><strong>Não foi possível iniciar o Clareia.</strong><br>${escapeHtml(error.message)}</div>`;
  }
}

async function signOutUser() {
  try {
    state.authUser = null;
    state.isAdmin = false;
    updateAccountDisplay();
    await state.authClient.auth.signOut();
    renderAuth('login', 'Você saiu da sua conta.');
  } catch (error) {
    renderAuth('login', 'Não foi possível confirmar o encerramento da sessão. Tente novamente.');
    notify(error.message, 'error');
  }
}

function formatDate(value) {
  if (!value) return '—';
  return new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: 'short', year: 'numeric' })
    .format(new Date(value));
}

function dayName(day) {
  return `Simulado — Dia ${day}`;
}

function renderStat(label, value, hint, symbol) {
  return `<div class="stat-card">
    <span class="stat-label"><span class="stat-symbol">${symbol}</span>${label}</span>
    <strong class="stat-value">${value}</strong>
    <small class="stat-hint">${hint}</small>
  </div>`;
}

function renderExamCard(day) {
  const info = DAY_INFO[day];
  return `<article class="exam-card ${day === 2 ? 'exam-day-two' : ''}">
    <div class="exam-top"><span class="day-chip">Dia 0${day}</span><span class="exam-time">${info.duration} de duração</span></div>
    <h3>${info.title}</h3>
    <p>Uma prova completa para praticar no seu ritmo. Suas respostas ficam salvas automaticamente.</p>
    <div class="area-tags">
      ${info.areas.map((area) => `<span class="area-tag">${AREA_LABELS[area]}</span>`).join('')}
      ${day === 1 ? '<span class="area-tag">Redação à parte</span>' : ''}
    </div>
    ${day === 1 ? `<label class="language-choice" for="language-preference">Idioma de Linguagens
      <select id="language-preference" aria-label="Idioma de Linguagens">
        <option value="espanhol">Espanhol</option><option value="ingles">Inglês</option>
      </select>
    </label>` : ''}
    <div class="exam-card-footer">
      <span class="question-count">90 questões · 45 por área</span>
      <button class="button" type="button" data-action="start-exam" data-day="${day}">Começar <span aria-hidden="true">→</span></button>
    </div>
  </article>`;
}

function renderHistory(completed) {
  if (!completed.length) {
    return `<div class="empty-state"><strong>Seu histórico começa aqui</strong>Quando concluir seu primeiro simulado, você poderá acompanhar sua evolução.</div>`;
  }
  return `<div class="history-list">${completed.slice(0, 5).map((exam) => `
    <div class="history-row">
      <span class="history-icon">${exam.day === 1 ? '01' : '02'}</span>
      <span class="history-info"><strong>${dayName(exam.day)}</strong><small>${formatDate(exam.completedAt)} · ${exam.correctCount} de ${exam.totalCount} acertos</small></span>
      <span class="history-score">${Math.round(exam.correctCount * 100 / exam.totalCount)}%</span>
    </div>`).join('')}</div>`;
}

function renderEvolution(completed) {
  const recent = [...completed].slice(0, 6).reverse();
  if (!recent.length) {
    return '<div class="empty-state"><strong>A evolução aparece com o tempo</strong>Conclua simulados para comparar seu percentual de acertos.</div>';
  }
  return `<div class="evolution-chart" role="img" aria-label="Percentual de acertos nos últimos ${recent.length} simulados">
    ${recent.map((exam) => {
      const accuracy = Math.round(exam.correctCount * 100 / exam.totalCount);
      return `<div class="evolution-column" title="${dayName(exam.day)} · ${accuracy}% em ${formatDate(exam.completedAt)}">
        <span class="evolution-value">${accuracy}%</span><span class="evolution-bar"><i style="height:${Math.max(7, accuracy)}%"></i></span>
        <small>${formatDate(exam.completedAt).replace('.', '')}</small>
      </div>`;
    }).join('')}
  </div>`;
}

async function renderHome() {
  app.innerHTML = '<div class="loading-state">Carregando seu painel...</div>';
  try {
    const dashboard = await api('/api/dashboard');
    const completed = dashboard.completed;
    app.innerHTML = `
      <div class="welcome-line">
        <div><div class="eyebrow">Seu espaço de preparação</div><h1>Oi, estudante. 🌿</h1><p class="intro">Cada questão respondida é um passo mais perto do seu objetivo.</p></div>
        <span class="today-date">${new Intl.DateTimeFormat('pt-BR', { dateStyle: 'full' }).format(new Date())}</span>
      </div>
      ${dashboard.latestActive ? `<div class="resume-banner">
        <div><strong>Você tem um simulado em andamento</strong><p>Seu progresso está salvo. Continue de onde parou.</p></div>
        <button class="button" type="button" data-action="resume-exam" data-id="${dashboard.latestActive.id}">Continuar →</button>
      </div>` : ''}
      <section class="hero">
        <div class="hero-copy"><div class="hero-kicker">Sua jornada começa com um passo</div>
          <h1>Um pouco todos os dias. <span class="hero-accent">Muito mais longe.</span></h1>
          <p>Pratique com simulados, acompanhe seu progresso e confie na sua preparação.</p>
          <button class="button button-light" type="button" data-nav="simulados">Explorar simulados <span aria-hidden="true">→</span></button>
        </div>
        <div class="hero-visual" aria-hidden="true"><span class="sun-disc"></span><span class="floating-star">✳</span><span class="book-shape"></span><span class="floating-dot"></span></div>
      </section>
      <section class="stats-grid" aria-label="Resumo de desempenho">
        ${renderStat('Simulados concluídos', dashboard.completedCount, 'Seu ritmo, sua jornada', '↗')}
        ${renderStat('Média de acertos', `${dashboard.averageAccuracy}%`, 'Percentual de respostas corretas', '◉')}
        ${renderStat('Questões no banco', dashboard.questionCount, dashboard.questionCount ? 'Questões importadas com fonte' : 'Importe seu acervo autorizado', '▤')}
        ${renderStat('Última atividade', completed.length ? formatDate(completed[0].completedAt) : '—', completed.length ? dayName(completed[0].day) : 'Seu primeiro simulado espera', '◷')}
      </section>
      <section>
        <div class="section-heading"><h2>Escolha seu próximo passo</h2><button class="text-button" type="button" data-nav="simulados">Ver simulados →</button></div>
        <div class="exam-grid">${renderExamCard(1)}${renderExamCard(2)}</div>
      </section>
      <section class="bottom-grid">
        <div class="panel"><div class="panel-heading"><h2>Seu histórico</h2><span class="panel-subtitle">ATIVIDADES RECENTES</span></div>${renderHistory(completed)}</div>
        <div class="panel"><div class="panel-heading"><h2>Treine também a redação</h2><span class="panel-subtitle">30 LINHAS</span></div>
          <div class="empty-state"><strong>Uma ideia de cada vez</strong>Escreva, salve seu rascunho e acompanhe suas redações. Nenhuma avaliação aqui é uma nota oficial do INEP.</div>
          <button class="button button-secondary" type="button" data-nav="redacao">Abrir redação →</button>
        </div>
        <div class="panel evolution-panel"><div class="panel-heading"><h2>Sua evolução</h2><span class="panel-subtitle">ÚLTIMOS SIMULADOS · % DE ACERTOS</span></div>${renderEvolution(completed)}</div>
      </section>`;
  } catch (error) {
    app.innerHTML = `<div class="notice"><strong>Não foi possível carregar o painel.</strong><br>${escapeHtml(error.message)}</div>`;
  }
}

function renderSimulados() {
  app.innerHTML = `<div class="page-heading"><div class="eyebrow">Prática no seu ritmo</div><h1>Seus simulados</h1><p>Provas completas, com 90 questões e divisão igual entre as áreas do dia.</p></div>
    <div class="notice"><strong>Sobre o banco de questões:</strong> para começar, este aplicativo precisa de ao menos 45 questões autorizadas para cada área do dia. Ele não cria questões fictícias nem preenche provas incompletas.</div>
    <div class="exam-grid">${renderExamCard(1)}${renderExamCard(2)}</div>`;
}

async function renderAdmin() {
  stopSyncTips();
  app.innerHTML = '<div class="loading-state">Consultando o banco de questões...</div>';
  try {
    const [stats, syncStatus] = await Promise.all([
      api('/api/admin/stats'),
      api('/api/admin/sync-enem'),
    ]);
    let syncJob = syncStatus.job;
    if (syncStatus.stepBased && (!syncJob || syncJob.status === 'failed')) {
      const { job } = await api('/api/admin/sync-enem/auto', { method: 'POST', body: '{}' });
      syncJob = job;
    }
    const showManualSync = !syncStatus.stepBased || syncJob?.status === 'failed';
    const areaNames = { linguagens: 'Linguagens', humanas: 'Ciências Humanas', natureza: 'Ciências da Natureza', matematica: 'Matemática' };
    app.innerHTML = `<div class="page-heading"><div class="eyebrow">Acervo e qualidade</div><h1>Banco de questões</h1><p>Gerencie um acervo de questões reais com proveniência e autorização documentadas.</p></div>
      <div class="admin-grid">
        <section class="panel admin-card sync-card">
          <div class="sync-heading"><div><h2>${syncStatus.stepBased ? 'Preparando banco de questões' : 'Sincronizar com a API ENEM'}</h2><p>${syncStatus.stepBased ? 'A sincronização começa automaticamente quando esta página é aberta e as questões ficam disponíveis para todos.' : 'Importa as edições atualmente disponíveis com enunciados, alternativas, gabaritos e imagens. O processo respeita o limite de chamadas da API.'}</p></div>
            ${showManualSync ? `<button class="button" type="button" id="sync-enem-button" data-sync-available="${syncStatus.syncAvailable}" data-step-based="${syncStatus.stepBased}" ${syncStatus.syncAvailable ? '' : 'disabled'}>Sincronizar banco</button>` : ''}
          </div>
          <div class="helper">Fonte: <a href="https://docs.enem.dev/introduction" target="_blank" rel="noreferrer">enem.dev</a> · licença dos dados informada pela API: GPL-2.0. As questões são guardadas no banco configurado; a API limita chamadas a uma por segundo e a importação pode levar alguns minutos.</div>
          <div id="enem-sync-status" role="status"></div>
        </section>
        <section class="panel admin-card">
          <h2>Importar arquivo JSON</h2>
          <p>Use esta opção para fontes próprias ou arquivos estruturados com permissão de uso.</p>
          <form id="import-form">
            <div class="field"><label for="import-file">Arquivo JSON</label><input id="import-file" name="file" type="file" accept=".json,application/json" required></div>
            <div class="field"><label for="import-json">Conteúdo</label><textarea id="import-json" name="json" spellcheck="false" placeholder='{"source":"Fonte autorizada","licenseReference":"Licença ou autorização","questions":[...]}' required></textarea><span class="helper">Obrigatórios por questão: enunciado, alternativas A–E, gabarito, ano, dia, área, fonte e referência de licença ou autorização. Veja o README para o formato completo.</span></div>
            <button class="button" type="submit">Validar e importar</button>
            <div id="import-summary" class="import-summary" role="status"></div>
          </form>
        </section>
        <section class="panel admin-card">
          <h2>Visão geral do acervo</h2>
          <p>${stats.questionCount} questões cadastradas · ${stats.completedExams} simulados concluídos</p>
          ${stats.questionCount ? `<div class="table-list">${stats.byArea.map((row) => `<div class="table-row"><span>Dia ${row.day} · ${escapeHtml(areaNames[row.area] || row.area)}</span><span>${row.count}</span></div>`).join('')}</div>` : '<div class="empty-state"><strong>Seu banco está vazio</strong>Importe questões com fonte e autorização para preparar o primeiro simulado.</div>'}
          <div class="notice"><strong>Pronto para usar:</strong> cada área precisa de 45 questões para formar um simulado completo. Dia 1: Linguagens + Humanas. Dia 2: Natureza + Matemática.</div>
          <h2>Distribuição por ano</h2>
          ${stats.byYear.length ? `<div class="table-list">${stats.byYear.map((row) => `<div class="table-row"><span>ENEM ${row.year}</span><span>${row.count}</span></div>`).join('')}</div>` : '<div class="helper">Nenhuma questão importada.</div>'}
        </section>
      </div>`;
    document.querySelector('#import-file').addEventListener('change', loadImportFile);
    document.querySelector('#import-form').addEventListener('submit', importQuestions);
    document.querySelector('#sync-enem-button')?.addEventListener('click', startEnemSync);
    renderEnemSyncStatus(syncJob);
    if (syncJob?.status === 'running') {
      watchEnemSync(syncJob.id, syncStatus.stepBased, syncJob.autoSync);
    }
  } catch (error) {
    app.innerHTML = `<div class="notice"><strong>Não foi possível consultar o banco.</strong><br>${escapeHtml(error.message)}</div>`;
  }
}

function renderEnemSyncStatus(job) {
  const container = document.querySelector('#enem-sync-status');
  const button = document.querySelector('#sync-enem-button');
  if (!container) return;
  const syncAvailable = button?.dataset.syncAvailable !== 'false';
  if (button) button.disabled = !syncAvailable || Boolean(job && job.status === 'running');
  if (!syncAvailable) {
    stopSyncTips();
    container.innerHTML = '<div class="empty-state sync-empty">Na Vercel, importe um arquivo JSON autorizado para adicionar questões.</div>';
    return;
  }
  if (!job) {
    container.innerHTML = '<div class="empty-state sync-empty">Nenhuma sincronização realizada ainda. Inicie para consultar as edições disponíveis.</div>';
    return;
  }
  const progress = job.totalYears ? Math.round(job.processedYears * 100 / job.totalYears) : 0;
  const details = `Edições ${job.processedYears}/${job.totalYears || '…'} · ${job.pagesCompleted} páginas · ${job.imported} importadas · ${job.skippedAsDuplicates} duplicadas · ${job.rejected} recusadas`;
  const heading = job.status === 'running'
    ? `Sincronização em andamento${job.currentYear ? ` — ENEM ${job.currentYear}` : ''}`
    : job.status === 'completed' ? (job.rejected ? 'Sincronização concluída com avisos' : 'Sincronização concluída') : 'Sincronização interrompida';
  const error = job.error ? `<div class="notice sync-error">${escapeHtml(job.error)}${job.status === 'failed' && job.imported ? '<br>As páginas já importadas foram mantidas no banco.' : ''}</div>` : '';
  const tip = SYNC_TIPS[state.syncTipIndex];
  container.innerHTML = `<div class="sync-progress-copy"><strong>${heading}</strong><span>${details}</span></div>
    <div class="progress-track sync-progress-track"><div class="progress-fill" style="width:${progress}%"></div></div>
    ${job.status === 'running' ? `<div class="sync-tip" aria-live="polite"><span class="sync-tip-icon" aria-hidden="true">${tip.icon}</span><p id="sync-tip-message">${escapeHtml(tip.message)}</p></div>` : ''}${error}`;
  if (job.status === 'running') startSyncTips();
  else stopSyncTips();
}

function stopSyncTips() {
  clearInterval(state.syncTipTimer);
  state.syncTipTimer = null;
  state.syncTipIndex = 0;
}

function startSyncTips() {
  if (state.syncTipTimer) return;
  state.syncTipTimer = setInterval(() => {
    state.syncTipIndex = (state.syncTipIndex + 1) % SYNC_TIPS.length;
    const tip = SYNC_TIPS[state.syncTipIndex];
    const icon = document.querySelector('.sync-tip-icon');
    const message = document.querySelector('#sync-tip-message');
    if (icon && message) {
      icon.textContent = tip.icon;
      message.textContent = tip.message;
    }
  }, 7000);
}

function watchEnemSync(jobId, stepBased = false, autoSync = false) {
  clearTimeout(state.syncPoll);
  const poll = async () => {
    try {
      if (stepBased) {
        const request = autoSync ? api : adminApi;
        await request('/api/admin/sync-enem/step', {
          method: 'POST',
          body: JSON.stringify({ id: jobId }),
        });
      }
      const statusUrl = jobId
        ? `/api/admin/sync-enem?id=${encodeURIComponent(jobId)}`
        : '/api/admin/sync-enem';
      const { job } = await api(statusUrl);
      renderEnemSyncStatus(job);
      if (!job || job.status !== 'running') {
        state.syncPoll = null;
        if (job?.status === 'completed') {
          notify(`Sincronização concluída: ${job.imported} questões adicionadas${job.rejected ? `; ${job.rejected} recusadas` : ''}.`, job.rejected ? 'error' : 'success');
          await renderAdmin();
        }
      } else {
        state.syncPoll = setTimeout(poll, 1500);
      }
    } catch (error) {
      state.syncPoll = null;
      notify(error.message, 'error');
    }
  };
  state.syncPoll = setTimeout(poll, 0);
}

async function startEnemSync() {
  const button = document.querySelector('#sync-enem-button');
  if (button) button.disabled = true;
  try {
    const { job } = await adminApi('/api/admin/sync-enem', { method: 'POST', body: '{}' });
    renderEnemSyncStatus(job);
    watchEnemSync(job.id, button?.dataset.stepBased === 'true', job.autoSync);
  } catch (error) {
    if (error.data?.job) {
      renderEnemSyncStatus(error.data.job);
      watchEnemSync(error.data.job.id, button?.dataset.stepBased === 'true', error.data.job.autoSync);
    } else {
      if (button) button.disabled = false;
      notify(error.message, 'error');
    }
  }
}

async function loadImportFile(event) {
  const file = event.target.files[0];
  if (!file) return;
  try {
    if (file.size > 5 * 1024 * 1024) throw new Error('O arquivo deve ter no máximo 5 MB.');
    document.querySelector('#import-json').value = await file.text();
  } catch (error) {
    notify(error.message, 'error');
  }
}

async function importQuestions(event) {
  event.preventDefault();
  const summary = document.querySelector('#import-summary');
  const submit = event.currentTarget.querySelector('button[type="submit"]');
  submit.disabled = true;
  summary.textContent = 'Validando o arquivo...';
  try {
    const payload = JSON.parse(document.querySelector('#import-json').value);
    const result = await adminApi('/api/admin/import', { method: 'POST', body: JSON.stringify(payload) });
    summary.textContent = `Importadas: ${result.imported}. Duplicadas ignoradas: ${result.skippedAsDuplicates}.`;
    notify('Importação concluída.');
    renderAdmin();
  } catch (error) {
    summary.textContent = error.message;
    notify(error.message, 'error');
  } finally {
    submit.disabled = false;
  }
}

async function startExam(day) {
  try {
    const language = day === 1 ? document.querySelector('#language-preference')?.value || 'espanhol' : '';
    const exam = await api('/api/exams', { method: 'POST', body: JSON.stringify({ day, language }) });
    state.exam = exam;
    state.activeExamId = exam.id;
    state.questionIndex = 0;
    state.examChecks = {};
    setView('exam');
  } catch (error) {
    notify(error.message, 'error');
    if (error.data && error.data.code === 'INSUFFICIENT_QUESTIONS') setView('admin');
  }
}

async function resumeExam(id) {
  try {
    const exam = await api(`/api/exams/${encodeURIComponent(id)}`);
    state.exam = exam;
    state.activeExamId = exam.id;
    state.examChecks = {};
    state.questionIndex = Math.max(0, exam.questions.findIndex((question) => !question.selectedAnswer));
    if (state.questionIndex < 0) state.questionIndex = 0;
    setView(exam.status === 'completed' ? 'results' : 'exam');
  } catch (error) {
    notify(error.message, 'error');
  }
}

function timerText(endsAt) {
  const seconds = Math.max(0, Math.ceil((Date.parse(endsAt) - Date.now()) / 1000));
  return `${String(Math.floor(seconds / 3600)).padStart(2, '0')}:${String(Math.floor((seconds % 3600) / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
}

function safeMediaUrl(value) {
  return typeof value === 'string'
    && /^https:\/\/(?:[a-z0-9-]+\.)*enem\.dev(?:[/?#][^\s]*)?$/i.test(value)
    ? value
    : '';
}

function renderImages(urls, label) {
  const images = urls.map(safeMediaUrl).filter(Boolean);
  if (!images.length) return '';
  return `<div class="question-media">${images.map((url, index) => `<img src="${escapeHtml(url)}" alt="${escapeHtml(label)}${images.length > 1 ? ` ${index + 1}` : ''}" loading="lazy" referrerpolicy="no-referrer">`).join('')}</div>`;
}

function renderExam() {
  if (!state.exam) {
    app.innerHTML = '<div class="loading-state">Carregando o simulado...</div>';
    return;
  }
  if (state.exam.status === 'completed') {
    setView('results');
    return;
  }
  const exam = state.exam;
  document.querySelector('.app-shell').classList.toggle('focus-mode', state.focusMode);
  const question = exam.questions[state.questionIndex];
  const answerCheck = state.examChecks[question.position];
  const answered = exam.questions.filter((item) => item.selectedAnswer).length;
  const marked = exam.questions.filter((item) => item.marked).length;
  const progress = Math.round(answered * 100 / exam.questions.length);
  const languageLabel = exam.day === 1 ? ` · ${exam.language === 'ingles' ? 'INGLÊS' : 'ESPANHOL'}` : '';
  const questionGroups = [];
  exam.questions.forEach((item, index) => {
    let group = questionGroups[questionGroups.length - 1];
    if (!group || group.area !== item.area) {
      group = { area: item.area, label: item.areaLabel, start: index + 1, questions: [] };
      questionGroups.push(group);
    }
    group.questions.push({ item, index });
  });
  const questionNavigation = questionGroups.map((group) => {
    const subjects = new Map();
    group.questions.forEach(({ item, index }) => {
      const subjectName = item.subject?.trim() || '';
      const language = (item.language || subjectName).toLocaleLowerCase();
      const subject = ['ingles', 'inglês', 'espanhol'].includes(language) ? '' : subjectName;
      if (!subjects.has(subject)) {
        subjects.set(subject, {
          label: subject || `${group.label} · subárea não informada`,
          questions: [],
        });
      }
      subjects.get(subject).questions.push({ item, index });
    });
    const hasSubjectDetails = [...subjects.keys()].some(Boolean);
    return `<section class="question-nav-group" aria-label="${escapeHtml(group.label)}">
      <div class="question-nav-heading"><h4>${escapeHtml(group.label)}</h4><span class="question-nav-range">Questões ${group.start}–${group.start + group.questions.length - 1}</span></div>
      <div class="question-nav-subjects">${[...subjects.values()].map((subjectGroup) => `<div class="question-nav-subject">
        ${hasSubjectDetails ? `<div class="question-nav-subject-heading"><span>${escapeHtml(subjectGroup.label)}</span><small>${subjectGroup.questions.length}</small></div>` : ''}
        <div class="question-dots">${subjectGroup.questions.map(({ item, index }) => {
          const subjectLabel = item.subject ? `, ${escapeHtml(item.subject)}` : hasSubjectDetails ? ', subárea não informada pela fonte' : '';
          return `<button type="button" class="question-dot ${item.selectedAnswer ? 'answered' : ''} ${item.marked ? 'marked' : ''} ${index === state.questionIndex ? 'current' : ''}" data-action="jump" data-index="${index}" aria-label="Questão ${index + 1}, ${escapeHtml(group.label)}${subjectLabel}${item.selectedAnswer ? ', respondida' : ', não respondida'}${item.marked ? ', marcada para revisão' : ''}">${index + 1}</button>`;
        }).join('')}</div>
      </div>`).join('')}</div>
    </section>`;
  }).join('');
  app.innerHTML = `<div class="exam-topbar">
      <div class="exam-topbar-left">
        <button class="exam-home-link" type="button" data-nav="home" aria-label="Voltar ao início" title="Voltar ao início"><span class="brand-mark" aria-hidden="true">c</span></button>
        <div class="exam-progress-title">SIMULADO · DIA ${String(exam.day).padStart(2, '0')}${languageLabel}<strong>${answered} de 90 respondidas · ${marked} para revisar</strong></div>
      </div>
      <div class="exam-topbar-actions">
        <button class="button button-secondary focus-toggle" type="button" data-action="toggle-focus" aria-pressed="${state.focusMode}" aria-label="${state.focusMode ? 'Mostrar navegação da prova' : 'Focar apenas na questão'}">${state.focusMode ? 'Mostrar navegação' : 'Foco na questão'}</button>
        <button class="icon-button theme-toggle" type="button" data-action="toggle-theme" aria-label="Ativar modo escuro" title="Ativar modo escuro">☾</button>
        <div class="timer" id="exam-timer" aria-label="Tempo restante">${timerText(exam.endsAt)}</div>
      </div>
    </div>
    <div class="progress-track" aria-label="${progress}% respondido"><div class="progress-fill" style="width:${progress}%"></div></div>
    <div class="exam-layout">
      <section class="question-card">
        <div class="question-meta"><span class="question-number">QUESTÃO ${String(question.position).padStart(2, '0')} DE 90</span><span class="question-area">${escapeHtml(question.areaLabel)}${question.subject ? ` · ${escapeHtml(question.subject)}` : ''}</span></div>
        ${question.support ? `<div class="question-support">${escapeHtml(question.support)}</div>` : ''}
        ${renderImages(question.media || [], 'Imagem de apoio da questão')}
        <div class="question-prompt">${escapeHtml(question.prompt)}</div>
        <div class="answer-list">${['A', 'B', 'C', 'D', 'E'].map((letter) => `<button class="answer-option ${question.selectedAnswer === letter ? 'selected' : ''}" type="button" data-action="answer" data-answer="${letter}" aria-pressed="${question.selectedAnswer === letter}">
          <span class="answer-letter">${letter}</span><span class="answer-content">${escapeHtml(question.alternatives[letter]?.text || '')}${renderImages(question.alternatives[letter]?.file ? [question.alternatives[letter].file] : [], `Imagem da alternativa ${letter}`)}</span>
        </button>`).join('')}</div>
        <div class="answer-check-toolbar">
          <button class="button button-secondary" type="button" data-action="check-answer" ${!question.selectedAnswer || answerCheck ? 'disabled' : ''}>${answerCheck ? 'Resposta conferida' : 'Conferir resposta'}</button>
          <span class="helper">${question.selectedAnswer ? 'A conferência revela o gabarito desta questão.' : 'Selecione uma alternativa para conferir.'}</span>
        </div>
        ${answerCheck ? `<div class="answer-check-result ${answerCheck.isCorrect ? 'correct' : 'incorrect'}" role="status" aria-live="polite">
          <strong>${answerCheck.isCorrect ? 'Você acertou!' : 'Esta não é a alternativa correta.'}</strong>
          <p>Gabarito: ${answerCheck.answerKey} — ${escapeHtml(answerCheck.correctAlternative)}</p>
          ${renderImages([answerCheck.correctAlternativeFile || ''], `Imagem da alternativa correta ${answerCheck.answerKey}`)}
          ${answerCheck.explanation ? `<div class="answer-check-explanation">${escapeHtml(answerCheck.explanation)}</div>` : ''}
        </div>` : ''}
        <div class="question-actions">
          <div class="action-group">
            <button class="button button-secondary" type="button" data-action="previous" ${state.questionIndex === 0 ? 'disabled' : ''}>← Anterior</button>
            <button class="button review-button ${question.marked ? 'is-marked' : ''}" type="button" data-action="mark">${question.marked ? '★ Marcada' : '☆ Revisar'}</button>
          </div>
          <div class="action-group">
            <button class="button button-secondary" type="button" data-action="next" ${state.questionIndex === 89 ? 'disabled' : ''}>Próxima →</button>
            <button class="button button-danger" type="button" data-action="finish">Finalizar</button>
          </div>
        </div>
      </section>
      <aside class="question-nav">
        <h3>Navegação da prova</h3><p>Escolha uma questão para ir direto a ela.</p>
        <div class="question-nav-sections">${questionNavigation}</div>
        <div class="legend"><span><i class="legend-answered"></i>Respondida</span><span><i class="legend-marked"></i>Marcada para revisão</span><span><i></i>Não respondida</span></div>
      </aside>
    </div>`;
  updateThemeControls();
  startTimer();
}

function startTimer() {
  clearInterval(state.examTimer);
  state.examTimer = setInterval(async () => {
    const timer = document.querySelector('#exam-timer');
    if (!timer || !state.exam) return;
    timer.textContent = timerText(state.exam.endsAt);
    const remaining = Date.parse(state.exam.endsAt) - Date.now();
    timer.classList.toggle('warning', remaining < 15 * 60_000);
    if (remaining <= 0) await finishExam(true);
  }, 1000);
}

async function saveAnswer(position, changes) {
  try {
    await api(`/api/exams/${encodeURIComponent(state.exam.id)}/answers`, {
      method: 'PUT',
      body: JSON.stringify({ position, ...changes }),
    });
    const question = state.exam.questions[position - 1];
    if (Object.hasOwn(changes, 'selectedAnswer')) {
      question.selectedAnswer = changes.selectedAnswer;
      delete state.examChecks[position];
    }
    if (Object.hasOwn(changes, 'marked')) question.marked = changes.marked;
    renderExam();
  } catch (error) {
    notify(error.message, 'error');
  }
}

async function checkAnswer(action) {
  if (!state.exam) return;
  const examId = state.exam.id;
  const position = state.exam.questions[state.questionIndex].position;
  action.disabled = true;
  action.textContent = 'Conferindo...';
  try {
    const result = await api(`/api/exams/${encodeURIComponent(examId)}/check-answer`, {
      method: 'POST',
      body: JSON.stringify({ position }),
    });
    if (state.exam?.id !== examId) return;
    state.examChecks[position] = result;
    if (state.exam.questions[state.questionIndex].position === position) renderExam();
  } catch (error) {
    notify(error.message, 'error');
    if (action.isConnected) {
      action.disabled = false;
      action.textContent = 'Conferir resposta';
    }
  }
}

async function finishExam(timeExpired = false) {
  if (!state.exam) return;
  if (!timeExpired && !window.confirm('Finalizar o simulado agora? Você verá o resultado e não poderá alterar suas respostas.')) return;
  clearInterval(state.examTimer);
  try {
    state.exam = await api(`/api/exams/${encodeURIComponent(state.exam.id)}/finish`, { method: 'POST', body: '{}' });
    setView('results');
    if (timeExpired) notify('O tempo acabou. Seu simulado foi finalizado.');
  } catch (error) {
    notify(error.message, 'error');
  }
}

function renderResults() {
  const exam = state.exam;
  if (!exam || exam.status !== 'completed') {
    app.innerHTML = '<div class="loading-state">Carregando seu resultado...</div>';
    return;
  }
  const languageLabel = exam.day === 1 ? ` · ${exam.language === 'ingles' ? 'Inglês' : 'Espanhol'}` : '';
  app.innerHTML = `<div class="page-heading"><div class="eyebrow">Simulado concluído</div><h1>Seu resultado</h1><p>${dayName(exam.day)}${languageLabel} · ${formatDate(exam.completedAt)}</p></div>
    <section class="result-hero">
      <div><h2>Boa jornada até aqui.</h2><p>Este resultado é o percentual de acertos, não uma nota TRI oficial do ENEM.</p></div>
      <div class="result-big">${exam.correctCount}<small> / 90 acertos</small></div>
    </section>
    <div class="stats-grid">
      ${renderStat('Acertos', exam.correctCount, 'Respostas corretas', '✓')}
      ${renderStat('Erros', exam.incorrectCount, 'Questões não acertadas', '↗')}
      ${renderStat('Aproveitamento', `${exam.accuracy}%`, 'Percentual de acertos', '◉')}
      ${renderStat('Em branco', exam.unansweredCount, 'Sem alternativa selecionada', '▤')}
    </div>
    <section class="panel">
      <div class="panel-heading"><h2>Desempenho por área</h2><span class="panel-subtitle">ACERTOS / QUESTÕES</span></div>
      <div class="result-area-list">${Object.entries(exam.resultsByArea).map(([area, result]) => `<div class="area-result">
        <span class="area-result-name">${escapeHtml(result.label || AREA_LABELS[area])}</span>
        <span class="area-result-bar"><span style="width:${result.total ? Math.round(result.correct * 100 / result.total) : 0}%"></span></span>
        <span class="area-result-score">${result.correct}/${result.total}</span>
      </div>`).join('')}</div>
    </section>
    <div class="section-heading" style="margin-top:27px"><h2>Gabarito comentado</h2><span class="panel-subtitle">AS RESPOSTAS SÓ APARECEM APÓS A FINALIZAÇÃO</span></div>
    <div class="answer-review">${exam.questions.map((question) => `<article class="review-item">
      <div class="review-item-head"><span>Questão ${String(question.position).padStart(2, '0')} · ${escapeHtml(question.areaLabel)}</span><span>${question.isCorrect ? 'Acertou' : 'Revisar'}</span></div>
      ${question.support ? `<div class="question-support">${escapeHtml(question.support)}</div>` : ''}
      ${renderImages(question.media || [], 'Imagem de apoio da questão')}
      <p>${escapeHtml(question.prompt)}</p>
      <div class="review-answers"><span class="${question.isCorrect ? 'correct-answer' : 'wrong-answer'}">Sua resposta: ${question.selectedAnswer ? `${question.selectedAnswer} — ${escapeHtml(question.alternatives[question.selectedAnswer]?.text || '')}` : 'Em branco'}</span><span class="correct-answer">Gabarito: ${question.answerKey} — ${escapeHtml(question.alternatives[question.answerKey]?.text || '')}</span></div>
      ${question.selectedAnswer ? renderImages([question.alternatives[question.selectedAnswer]?.file || ''], `Imagem da alternativa ${question.selectedAnswer}`) : ''}
      ${renderImages([question.alternatives[question.answerKey]?.file || ''], `Imagem do gabarito ${question.answerKey}`)}
      ${question.explanation ? `<div class="answer-explanation">${escapeHtml(question.explanation)}</div>` : ''}
    </article>`).join('')}</div>
    <button class="button button-secondary" type="button" data-nav="home" style="margin-top:19px">Voltar ao início</button>`;
}

async function renderEssays() {
  app.innerHTML = '<div class="loading-state">Carregando suas redações...</div>';
  try {
    const [essays, aiStatus] = await Promise.all([api('/api/essays'), api('/api/ai/status')]);
    const currentEssay = state.newEssay
      ? null
      : essays.find((essay) => essay.id === state.essayId) || essays[0] || null;
    state.essayId = currentEssay ? currentEssay.id : null;
    const usesGemini = aiStatus.provider === 'gemini';
    const aiStatusMarkup = !state.isAdmin
      ? ''
      : aiStatus.available
        ? `<div class="notice ai-notice ai-ready"><strong>${usesGemini ? 'Gemini disponível:' : 'IA local disponível:'}</strong> ${escapeHtml(aiStatus.model)} está pronto. ${usesGemini ? 'Os textos enviados para avaliação são processados pelo Google Gemini.' : 'O Ollama processa os textos neste computador.'}</div>`
        : `<div class="notice ai-notice"><strong>${usesGemini ? 'Gemini indisponível:' : 'IA local indisponível:'}</strong> ${escapeHtml(aiStatus.message)}${usesGemini ? '' : `<br><a href="https://ollama.com/download" target="_blank" rel="noopener noreferrer">Baixar Ollama</a> e depois executar <code>ollama pull ${escapeHtml(aiStatus.model)}</code>.`}</div>`;
    app.innerHTML = `<div class="page-heading"><div class="eyebrow">Escrita e reflexão</div><h1>Hora da redação</h1><p>Escreva com calma. Seu rascunho é salvo automaticamente.</p></div>
      ${aiStatusMarkup}
      <div class="notice"><strong>Sobre a IA:</strong> no site publicado, a redação e os textos de apoio são enviados ao Google Gemini para processamento; evite incluir dados pessoais. A avaliação é uma estimativa formativa, nunca uma nota oficial do ENEM.</div>
      <section class="panel">
        <div class="essay-toolbar">
          <div class="field" style="flex:1;margin:0"><label for="essay-title">Título do rascunho</label><input id="essay-title" maxlength="120" value="${escapeHtml(currentEssay ? currentEssay.title : '')}" placeholder="Ex.: Minha redação de hoje"></div>
          <button class="button button-secondary" type="button" data-action="new-essay">+ Novo rascunho</button>
        </div>
        <div class="essay-ai-actions">
          <button class="button button-secondary" type="button" data-action="generate-essay-theme" ${aiStatus.available ? '' : 'disabled'}>✦ Gerar tema com IA</button>
          <button class="button button-primary" type="button" data-action="review-essay" ${aiStatus.available ? '' : 'disabled'}>Avaliar pelas 5 competências</button>
        </div>
        <div class="field"><label for="essay-prompt">Tema escolhido (opcional)</label><input id="essay-prompt" value="${escapeHtml(currentEssay ? currentEssay.prompt : '')}" placeholder="Informe um tema de fonte autorizada ou escreva o seu"></div>
        <div class="field"><label for="essay-motivation">Textos motivadores / anotações (opcional)</label><textarea id="essay-motivation" style="min-height:84px;font:12px/1.6 'DM Sans',sans-serif" placeholder="Registre suas referências e anotações">${escapeHtml(currentEssay ? currentEssay.motivation : '')}</textarea></div>
        <div class="essay-toolbar"><div class="essay-meta"><span id="word-count">0 palavras</span><span>·</span><span id="line-count">0 de 30 linhas</span></div><span class="helper" id="essay-save-status">Salvamento automático</span></div>
        <label class="sr-only" for="essay-content">Texto da redação</label>
        <textarea id="essay-content" class="essay-editor" placeholder="Comece seu texto aqui...">${escapeHtml(currentEssay ? currentEssay.content : '')}</textarea>
      </section>
      ${currentEssay?.review ? renderEssayReview(currentEssay.review) : ''}
      <section class="panel essay-side"><div class="panel-heading"><h2>Seus rascunhos</h2><span class="panel-subtitle">${essays.length} SALVO${essays.length === 1 ? '' : 'S'}</span></div>
        ${essays.length ? `<div class="essay-history">${essays.map((essay) => `<div class="essay-item"><span>${escapeHtml(essay.title)} · ${formatDate(essay.updatedAt)}</span><button type="button" data-action="open-essay" data-id="${escapeHtml(essay.id)}">Abrir</button></div>`).join('')}</div>` : '<div class="empty-state">Seu primeiro rascunho será salvo assim que você começar.</div>'}</section>`;
    updateEssayCounters();
    ['#essay-title', '#essay-prompt', '#essay-motivation', '#essay-content'].forEach((selector) => {
      document.querySelector(selector).addEventListener('input', handleEssayInput);
    });
  } catch (error) {
    app.innerHTML = `<div class="notice"><strong>Não foi possível carregar suas redações.</strong><br>${escapeHtml(error.message)}</div>`;
  }
}

function renderEssayReview(review) {
  const competencyNames = {
    1: 'Domínio da escrita formal',
    2: 'Compreensão do tema',
    3: 'Organização dos argumentos',
    4: 'Coesão e mecanismos linguísticos',
    5: 'Proposta de intervenção',
  };
  return `<section class="panel essay-review-panel">
    <div class="panel-heading"><h2>Devolutiva da IA</h2><span class="panel-subtitle">ESTIMATIVA · NÃO OFICIAL</span></div>
    <div class="essay-score"><strong>${review.totalScore}</strong><span>/ 1000 pontos estimados</span><small>Avaliada em ${formatDate(review.reviewedAt)} · ${escapeHtml(review.model)}</small></div>
    <p class="essay-review-summary">${escapeHtml(review.generalFeedback)}</p>
    <div class="essay-competencies">${review.competencies.map((item) => `<article class="essay-competency">
      <div><strong>Competência ${item.number}</strong><span>${item.score}/200</span></div>
      <h3>${competencyNames[item.number]}</h3>
      <p>${escapeHtml(item.feedback)}</p>
    </article>`).join('')}</div>
    <div class="essay-review-columns">
      <div><h3>Pontos positivos</h3><ul>${review.strengths.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}</ul></div>
      <div><h3>Próximos passos</h3><ul>${review.nextSteps.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}</ul></div>
    </div>
  </section>`;
}

function updateEssayCounters() {
  const text = document.querySelector('#essay-content')?.value || '';
  const words = text.trim() ? text.trim().split(/\s+/).length : 0;
  const lines = text ? text.split('\n').length : 0;
  const wordCount = document.querySelector('#word-count');
  const lineCount = document.querySelector('#line-count');
  if (wordCount) wordCount.textContent = `${words} ${words === 1 ? 'palavra' : 'palavras'}`;
  if (lineCount) lineCount.textContent = `${lines} de 30 linhas${lines > 30 ? ' · limite excedido' : ''}`;
}

function handleEssayInput(event) {
  if (event.target.id === 'essay-content') {
    const lines = event.target.value.split('\n');
    if (lines.length > 30) {
      event.target.value = lines.slice(0, 30).join('\n');
      notify('A redação foi limitada a 30 linhas.', 'error');
    }
  }
  updateEssayCounters();
  clearTimeout(state.essayTimer);
  state.essaySavePending = true;
  const status = document.querySelector('#essay-save-status');
  if (status) status.textContent = 'Salvando...';
  state.essayTimer = setTimeout(saveEssay, 650);
}

async function saveEssay() {
  const titleField = document.querySelector('#essay-title');
  const contentField = document.querySelector('#essay-content');
  if (!titleField || !contentField) return false;
  const title = titleField.value.trim() || 'Rascunho sem título';
  try {
    const saved = await api('/api/essays', {
      method: 'POST',
      body: JSON.stringify({
        ...(state.newEssay ? {} : { id: state.essayId }),
        title,
        prompt: document.querySelector('#essay-prompt').value,
        motivation: document.querySelector('#essay-motivation').value,
        content: contentField.value,
      }),
    });
    state.essayId = saved.id;
    state.newEssay = false;
    state.essaySavePending = false;
    const status = document.querySelector('#essay-save-status');
    if (status) status.textContent = `Salvo às ${new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit' }).format(new Date(saved.savedAt))}`;
    return true;
  } catch (error) {
    const status = document.querySelector('#essay-save-status');
    if (status) status.textContent = 'Falha ao salvar';
    notify(error.message, 'error');
    return false;
  }
}

async function createEssay() {
  if (!await saveEssay()) return;
  state.essayId = null;
  state.newEssay = true;
  await renderEssays();
  document.querySelector('#essay-title')?.focus();
}

async function generateEssayTheme(action) {
  action.disabled = true;
  try {
    const generated = await api('/api/essays/generate-theme', { method: 'POST', body: '{}' });
    const titleField = document.querySelector('#essay-title');
    const promptField = document.querySelector('#essay-prompt');
    const motivationField = document.querySelector('#essay-motivation');
    if (!titleField || !promptField || !motivationField) return;
    if (!titleField.value.trim()) titleField.value = generated.theme.slice(0, 120);
    promptField.value = generated.theme;
    motivationField.value = [
      generated.task,
      ...generated.motivatingTexts.map((item) => `${item.title}\n${item.content}`),
      'Textos de apoio sintéticos, criados pela IA; não são citações nem fontes reais.',
    ].join('\n\n');
    handleEssayInput({ target: promptField });
    clearTimeout(state.essayTimer);
    state.essayTimer = null;
    if (!await saveEssay()) throw new Error('O tema foi gerado, mas não foi possível salvar o rascunho.');
    await renderEssays();
    notify('Novo tema original gerado e salvo neste dispositivo.');
  } catch (error) {
    notify(error.message, 'error');
  } finally {
    if (action.isConnected) action.disabled = false;
  }
}

async function reviewEssay(action) {
  action.disabled = true;
  try {
    clearTimeout(state.essayTimer);
    state.essayTimer = null;
    if (!await saveEssay() || !state.essayId) {
      throw new Error('Salve o rascunho antes de solicitar a avaliação.');
    }
    await api(`/api/essays/${encodeURIComponent(state.essayId)}/review`, { method: 'POST', body: '{}' });
    await renderEssays();
    notify('Avaliação local concluída. Revise as sugestões com senso crítico.');
  } catch (error) {
    notify(error.message, 'error');
  } finally {
    if (action.isConnected) action.disabled = false;
  }
}

document.addEventListener('click', async (event) => {
  const authMode = event.target.closest('[data-auth-mode]');
  if (authMode) {
    event.preventDefault();
    state.authEmail = document.querySelector('#auth-form [name="email"]')?.value.trim().toLowerCase() || state.authEmail;
    renderAuth(authMode.dataset.authMode);
    return;
  }
  const authAction = event.target.closest('[data-auth-action]');
  if (authAction?.dataset.authAction === 'logout') {
    event.preventDefault();
    await signOutUser();
    return;
  }
  if (authAction?.dataset.authAction === 'resend-confirmation') {
    event.preventDefault();
    const emailInput = document.querySelector('#auth-confirm-email');
    const email = emailInput?.value.trim().toLowerCase() || '';
    if (!emailInput?.checkValidity()) {
      emailInput?.reportValidity();
      return;
    }
    state.authEmail = email;
    authAction.disabled = true;
    try {
      const { error } = await state.authClient.auth.resend({
        type: 'signup',
        email,
        options: { emailRedirectTo: window.location.origin },
      });
      if (error) throw error;
      renderAuth('check-email', `Se a conta ${email} ainda precisar de confirmação, um novo link será enviado.`, {
        allowResendConfirmation: true,
      });
    } catch (error) {
      renderAuth('login', error.message);
    } finally {
      if (authAction.isConnected) authAction.disabled = false;
    }
    return;
  }
  const navigation = event.target.closest('[data-nav]');
  if (navigation) {
    event.preventDefault();
    setView(navigation.dataset.nav);
    return;
  }
  const action = event.target.closest('[data-action]');
  if (!action) return;
  const name = action.dataset.action;
  if (name === 'start-exam') await startExam(Number(action.dataset.day));
  else if (name === 'resume-exam') await resumeExam(action.dataset.id);
  else if (name === 'toggle-password') {
    const input = document.getElementById(action.dataset.target);
    if (!input) return;
    const showing = input.type === 'password';
    input.type = showing ? 'text' : 'password';
    action.textContent = showing ? 'Ocultar' : 'Mostrar';
    action.setAttribute('aria-label', showing ? 'Ocultar senha' : 'Mostrar senha');
    action.setAttribute('aria-pressed', String(showing));
  }
  else if (name === 'toggle-theme') toggleTheme();
  else if (name === 'toggle-focus') { state.focusMode = !state.focusMode; renderExam(); }
  else if (name === 'answer') await saveAnswer(state.questionIndex + 1, { selectedAnswer: action.dataset.answer });
  else if (name === 'previous' && state.questionIndex > 0) { state.questionIndex -= 1; renderExam(); }
  else if (name === 'next' && state.questionIndex < 89) { state.questionIndex += 1; renderExam(); }
  else if (name === 'jump') { state.questionIndex = Number(action.dataset.index); renderExam(); }
  else if (name === 'mark') {
    const question = state.exam.questions[state.questionIndex];
    await saveAnswer(question.position, { marked: !question.marked });
  } else if (name === 'finish') await finishExam();
  else if (name === 'check-answer') await checkAnswer(action);
  else if (name === 'new-essay') await createEssay();
  else if (name === 'open-essay') { state.essayId = action.dataset.id; await renderEssays(); }
  else if (name === 'generate-essay-theme') await generateEssayTheme(action);
  else if (name === 'review-essay') await reviewEssay(action);
});

document.documentElement.dataset.theme = state.theme;
document.querySelector('meta[name="theme-color"]').content = state.theme === 'dark' ? '#111816' : '#111827';
initializeApp();
