/* Claudin · Aprovações — app (PWA) */
(() => {
  'use strict';
  const CHAVE = 'aprov.config';
  const PADRAO_NOMES = ['Zaquê', 'André'];   // quem entra com senha (propriedades SENHA_ZAQUE / SENHA_ANDRE)
  const API_PADRAO = 'https://script.google.com/macros/s/AKfycbwc3GzVZnMPVSGe4qRajrR076sLQop9x46LEvCquDs5CtC3r1qr1CKsQHzvlJVMV0o/exec';
  const ROTULO = { APROVADO: 'Aprovado', ALTERACOES: 'Alterações', NAO_APROVADO: 'Não aprovado', PUBLICADO_FORA: 'PUBLICADO FORA DO APP' };
  const TIPO = { feed: 'Post', carrossel: 'Carrossel', stories: 'Stories', reels: 'Reels' };
  const $ = (s, el = document) => el.querySelector(s);

  let cfg = carregarCfg();
  let demo = new URLSearchParams(location.search).has('demo');
  let estado = { aba: 'pendentes', filtro: cfg.cliente || '', clientes: [], pecas: [], historico: null, agendamentos: null, carregando: false, mes: null };

  // ---------- Config ----------
  // Sessão "sem lembrar" fica só no sessionStorage (some ao fechar o app).
  // Cópia da sessão num cookie de 1 ano: se o navegador do celular limpar o localStorage, o login continua.
  function lerCookieSessao() { const m = document.cookie.match(/(?:^|; )aprov_sessao=([^;]+)/); return m ? decodeURIComponent(m[1]) : ''; }
  function gravarCookieSessao(t) {
    document.cookie = t ? `aprov_sessao=${encodeURIComponent(t)}; max-age=${365 * 86400}; path=/; SameSite=Strict; Secure`
      : 'aprov_sessao=; max-age=0; path=/; SameSite=Strict; Secure';
  }
  function carregarCfg() {
    let c = {};
    try { c = JSON.parse(localStorage.getItem(CHAVE)) || {}; } catch { /* vazio */ }
    if (!c.token) { const t = sessionStorage.getItem(CHAVE + '.sessao'); if (t) c.token = t; }
    if (!c.token) {   // localStorage apagado pelo navegador: recupera do cookie
      const t = lerCookieSessao();
      if (t) { c.token = t; c.lembrar = true; try { const n = JSON.parse(decodeURIComponent(escape(atob(t.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))))).n; if (n) c.nome = n; } catch { /* sem nome */ } }
    }
    return c;
  }
  function salvarCfg(c) {
    cfg = c;
    const guardar = { ...c };
    if (c.lembrar === false && c.token) { sessionStorage.setItem(CHAVE + '.sessao', c.token); delete guardar.token; gravarCookieSessao(''); }
    else {
      sessionStorage.removeItem(CHAVE + '.sessao');
      gravarCookieSessao(String(c.token || '').startsWith('s.') ? c.token : '');
      if (c.token) navigator.storage?.persist?.().catch(() => {});   // pede ao navegador para não apagar os dados do app
    }
    localStorage.setItem(CHAVE, JSON.stringify(guardar));
    navigator.serviceWorker?.controller?.postMessage({ tipo: 'config', cfg: c });
  }
  function lerLink(texto) {
    try {
      const u = new URL(texto);
      const h = new URLSearchParams(u.hash.slice(1));
      if (h.get('api') && h.get('token')) return { api: h.get('api'), token: h.get('token'), nome: h.get('nome') || '' };
    } catch { /* inválido */ }
    return null;
  }

  // ---------- API ----------
  async function api(action, params = {}) {
    if (demo) return Demo.api(action, params);
    const q = new URLSearchParams({ action, token: cfg.token, ...params });
    const r = await fetch(`${cfg.api}?${q}`, { cache: 'no-store' });
    const j = await r.json();
    if (!j.ok) { sessaoExpirada(j.erro); throw new Error(j.erro || 'Erro no servidor'); }
    return j.data;
  }
  let conferindoSessao = false;
  async function sessaoExpirada(erro) {
    if (erro === 'Acesso negado' && String(cfg.token || '').startsWith('s.') && !conferindoSessao) {
      // Confere de novo antes de deslogar (uma falha isolada não pode apagar o acesso salvo).
      conferindoSessao = true;
      try {
        const j = await fetch(`${cfg.api}?${new URLSearchParams({ action: 'ping', token: cfg.token })}`, { cache: 'no-store' }).then(r => r.json());
        if (j.ok) return;
      } catch { return; } finally { conferindoSessao = false; }
      salvarCfg({ api: cfg.api, nome: cfg.nome, cliente: cfg.cliente });
      abrirSetup('Sua sessão expirou. Entre de novo.');
    }
  }
  async function apiPost(body) {
    if (demo) return Demo.post(body);
    const r = await fetch(cfg.api, {
      method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ token: cfg.token, ...body })
    });
    const j = await r.json();
    if (!j.ok) { if (body.action !== 'login') sessaoExpirada(j.erro); throw new Error(j.erro || 'Erro no servidor'); }
    return j.data;
  }

  // ---------- Badge ----------
  function atualizarBadge(n) {
    document.title = n ? `(${n}) Aprovações · Claudin` : 'Aprovações · Claudin';
    if ('setAppBadge' in navigator) {
      (n ? navigator.setAppBadge(n) : navigator.clearAppBadge()).catch(() => {});
    }
    navigator.serviceWorker?.controller?.postMessage({ tipo: 'badge', n });
  }

  // ---------- Telas ----------
  function iniciar() {
    // Link de acesso aberto direto (…/#api=…&token=…&nome=…)
    const doHash = lerLink(location.href);
    if (doHash) {
      // Link de acesso antigo (favorito ou atalho na tela inicial): não derruba a sessão já aberta com senha.
      if (!String(cfg.token || '').startsWith('s.')) salvarCfg({ ...cfg, api: doHash.api || cfg.api, nome: cfg.nome || doHash.nome || '' });
      history.replaceState(null, '', location.pathname + location.search);
    }
    // Sempre começa pelo login: só uma sessão aberta com senha (token "s.…") entra direto.
    if (!demo && !String(cfg.token || '').startsWith('s.')) {
      salvarCfg({ api: cfg.api || API_PADRAO, cliente: cfg.cliente || '' });
      abrirSetup(); return;
    }
    abrirApp();
  }

  // Modos: login · codigo (primeiro acesso / esqueci: pede o código) · redefinir (código + senha nova)
  //        nova (senha provisória: criar a sua) · alterar (pelo menu, já logado)
  // Olhinho para mostrar/ocultar a senha enquanto digita.
  const OLHO = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="12" r="3" fill="none" stroke="currentColor" stroke-width="2"/></svg>';
  const OLHO_FECHADO = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 3l18 18M10.6 5.1A10.7 10.7 0 0 1 12 5c6.4 0 10 7 10 7a17.6 17.6 0 0 1-3.2 4.2M6.6 6.6A17.4 17.4 0 0 0 2 12s3.6 7 10 7a10 10 0 0 0 4.4-1M9.9 9.9a3 3 0 0 0 4.2 4.2" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
  function ligarOlhos() {
    document.querySelectorAll('#form-login input[type=password]').forEach(inp => {
      if (inp.parentElement.classList.contains('senha-campo')) return;
      const box = document.createElement('span'); box.className = 'senha-campo';
      inp.before(box); box.append(inp);
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'olho'; b.innerHTML = OLHO; b.setAttribute('aria-label', 'Mostrar senha');
      b.onclick = () => {
        const ver = inp.type === 'password';
        inp.type = ver ? 'text' : 'password';
        b.innerHTML = ver ? OLHO_FECHADO : OLHO;
        b.setAttribute('aria-label', ver ? 'Ocultar senha' : 'Mostrar senha');
        inp.focus();
      };
      box.append(b);
    });
  }
  function ocultarSenhas() {
    document.querySelectorAll('#form-login .senha-campo').forEach(box => {
      const inp = box.querySelector('input'), b = box.querySelector('.olho');
      inp.type = 'password'; b.innerHTML = OLHO; b.setAttribute('aria-label', 'Mostrar senha');
    });
  }

  function abrirSetup(aviso = '', modo = 'login', extra = {}) {
    ligarOlhos(); ocultarSenhas();
    $('#tela-app').hidden = true; $('#tela-clientes').hidden = true;
    $('#tela-setup').hidden = false;
    $('#setup-erro').textContent = aviso;
    const box = $('#escolha-nome'), senha = $('#campo-senha'), form = $('#form-login');
    const codigo = $('#campo-codigo'), nova = $('#campo-nova'), nova2 = $('#campo-nova2'), btn = $('#btn-entrar');
    let escolhido = extra.nome || (PADRAO_NOMES.includes(cfg.nome) ? cfg.nome : '');
    const TIT = { codigo: 'Primeiro acesso ou esqueci a senha. Vamos mandar um código para o seu e-mail.',
      redefinir: 'Digite o código e crie a sua senha.', nova: `Olá, ${escolhido}! Essa é uma senha provisória: crie a sua agora.`,
      alterar: `Alterar a senha de ${escolhido}.` };
    $('#setup-titulo').hidden = !TIT[modo]; $('#setup-titulo').textContent = TIT[modo] || '';
    $('#passo-nome').hidden = modo === 'nova' || modo === 'alterar';
    $('#passo-senha').hidden = !(modo === 'login' || modo === 'alterar');
    $('#rotulo-senha').textContent = modo === 'alterar' ? 'Senha atual' : 'Senha';
    $('#passo-codigo').hidden = modo !== 'redefinir';
    $('#passo-nova').hidden = !['redefinir', 'nova', 'alterar'].includes(modo);
    $('#btn-esqueci').hidden = modo !== 'login';
    $('#passo-lembrar').hidden = !['login', 'redefinir', 'nova'].includes(modo);
    if (modo === 'login') $('#campo-lembrar').checked = cfg.lembrar !== false;
    const lembrar = () => $('#campo-lembrar').checked;
    $('#btn-voltar-login').hidden = modo === 'login' || modo === 'nova';
    $('#btn-voltar-login').textContent = modo === 'alterar' ? 'Cancelar' : 'Voltar';
    $('#btn-demo').hidden = modo !== 'login';
    if (extra.dica) $('#dica-codigo').textContent = extra.dica;
    const ROT = { login: 'Entrar', codigo: 'Enviar código', redefinir: 'Criar senha e entrar', nova: 'Salvar senha e entrar', alterar: 'Salvar senha nova' };
    [senha, codigo, nova, nova2].forEach(x => { x.value = ''; });
    const validar = () => {
      $('#campo-usuario').value = escolhido;
      const okNova = nova.value.length >= 8 && nova.value === nova2.value;
      btn.disabled = !({ login: escolhido && senha.value, codigo: escolhido, redefinir: escolhido && codigo.value.trim().length === 6 && okNova,
        nova: okNova, alterar: senha.value && okNova })[modo];
      btn.textContent = ROT[modo];
      if (nova.value && nova2.value && nova.value !== nova2.value) $('#setup-erro').textContent = 'As duas senhas novas não são iguais.';
      else if ($('#setup-erro').textContent === 'As duas senhas novas não são iguais.') $('#setup-erro').textContent = '';
    };
    box.innerHTML = '';
    for (const n of PADRAO_NOMES) {
      const b = document.createElement('button');
      b.type = 'button'; b.textContent = n; b.setAttribute('aria-pressed', String(n === escolhido));
      b.onclick = () => {
        escolhido = n;
        box.querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
        validar(); if (modo === 'login') senha.focus();
      };
      box.append(b);
    }
    [senha, codigo, nova, nova2].forEach(x => { x.oninput = validar; });
    validar();
    $('#btn-esqueci').onclick = () => abrirSetup('', 'codigo', { nome: escolhido });
    $('#btn-voltar-login').onclick = () => (modo === 'alterar' ? abrirApp() : abrirSetup('', 'login', { nome: escolhido }));
    const entrou = (r) => {
      if (r.trocarSenha) {   // senha provisória: a sessão só fica salva depois que a pessoa cria a própria senha
        cfg = { ...cfg, api: cfg.api || API_PADRAO, token: r.token, nome: r.nome, lembrar: lembrar() };
        abrirSetup('', 'nova', { nome: r.nome, atual: extra.digitada }); return;
      }
      salvarCfg({ api: cfg.api || API_PADRAO, token: r.token, nome: r.nome, cliente: cfg.cliente || '', lembrar: lembrar() });
      // Oferece salvar a senha no gerenciador de senhas do navegador (Chrome/Android), se a pessoa quiser lembrar.
      const s = extra.salvarSenha;
      if (lembrar() && s && window.PasswordCredential) {
        try { navigator.credentials.store(new PasswordCredential({ id: r.nome, password: s, name: r.nome })).catch(() => {}); } catch { /* sem suporte */ }
      }
      [senha, codigo, nova, nova2].forEach(x => { x.value = ''; });
      abrirApp();
    };
    form.onsubmit = async (ev) => {
      ev.preventDefault();
      if (btn.disabled) return;
      btn.disabled = true; btn.textContent = 'Aguarde…'; $('#setup-erro').textContent = '';
      cfg = { ...cfg, api: cfg.api || API_PADRAO };
      try {
        if (modo === 'login') {
          const digitada = senha.value;
          const r = await apiPost({ action: 'login', nome: escolhido, senha: digitada, lembrar: lembrar() });
          extra.digitada = digitada; if (!r.trocarSenha) extra.salvarSenha = digitada;
          entrou(r);
        } else if (modo === 'codigo') {
          const r = await apiPost({ action: 'pedir-codigo', nome: escolhido });
          abrirSetup('', 'redefinir', { nome: escolhido, dica: `Enviamos para ${r.enviadoPara}. Vale por 15 minutos.` });
        } else if (modo === 'redefinir') {
          extra.salvarSenha = nova.value;
          entrou(await apiPost({ action: 'redefinir-senha', nome: escolhido, codigo: codigo.value.trim(), novaSenha: nova.value, lembrar: lembrar() }));
        } else if (modo === 'nova') {
          extra.salvarSenha = nova.value;
          entrou(await apiPost({ action: 'trocar-senha', senhaAtual: extra.atual, novaSenha: nova.value, lembrar: lembrar() }));
          toast('Senha criada ✓');
        } else if (modo === 'alterar') {
          extra.salvarSenha = nova.value; $('#campo-lembrar').checked = cfg.lembrar !== false;
          entrou(await apiPost({ action: 'trocar-senha', senhaAtual: senha.value, novaSenha: nova.value, lembrar: cfg.lembrar !== false }));
          toast('Senha alterada ✓');
        }
      } catch (e) { $('#setup-erro').textContent = e.message; btn.textContent = ROT[modo]; validar(); }
    };
    $('#btn-demo').onclick = () => { location.search = '?demo'; };
  }

  // ---------- Navegação (setas voltar/avançar do navegador e do Android) ----------
  // Cada passo (cliente, aba, arte em tela cheia, peça reaberta) vira uma entrada no histórico.
  let aplicandoHistorico = false;
  function estadoNav(extra = {}) {
    return { app: 1, tela: $('#tela-clientes').hidden ? 'app' : 'clientes', cliente: estado.filtro, aba: estado.aba, ...extra };
  }
  function navegar(st, substituir = false) {
    if (aplicandoHistorico) return;
    const atual = history.state;
    if (!substituir && atual?.app && JSON.stringify(atual) === JSON.stringify(st)) return;
    history[substituir || !atual?.app ? 'replaceState' : 'pushState'](st, '');
  }
  function trocarAba(aba) {
    estado.aba = aba;
    document.querySelectorAll('.aba').forEach(x => x.setAttribute('aria-selected', String(x.dataset.aba === aba)));
    if (aba === 'respondidas') estado.historico = null;
    if (aba === 'programacao') estado.agendamentos = null;
    render();
  }
  window.addEventListener('popstate', (e) => {
    const st = e.state;
    if (!st?.app || $('#tela-app').hidden && $('#tela-clientes').hidden) return;   // login: ignora
    aplicandoHistorico = true;
    try {
      if (!st.viewer && !$('#viewer').hidden) mostrarViewer(null);
      else if (st.viewer && !$('#viewer').hidden) irParaSlideViewer(st.viewer.i || 0, false);
      if (!st.editor && editorAtual) editorAtual.fechar();
      if (st.tela === 'clientes') { if ($('#tela-clientes').hidden) abrirClientes(); }
      else {
        if (st.cliente && (st.cliente !== estado.filtro || !$('#tela-clientes').hidden)) escolherCliente(st.cliente);
        if (st.aba && st.aba !== estado.aba) trocarAba(st.aba);
        if (st.editor && !editorAtual) abrirEditor(st.editor);
        if (st.viewer && $('#viewer').hidden) mostrarViewer(st.viewer.grupo || [{ src: st.viewer.src, alt: st.viewer.alt }], st.viewer.i || 0);
      }
    } finally { aplicandoHistorico = false; }
  });

  // ---------- Escolha do cliente ----------
  function abrirClientes() {
    navegar({ app: 1, tela: 'clientes', cliente: estado.filtro, aba: estado.aba });
    $('#tela-app').hidden = true; $('#tela-setup').hidden = true;
    $('#tela-clientes').hidden = false;
    $('#clientes-ola').textContent = `Olá, ${demo ? 'Zaquê' : cfg.nome}. Escolha o cliente para ver o conteúdo.`;
    $('#btn-sair-clientes').onclick = sair;
    renderClientes();
    if (!estado.clientes.length) carregar({ silencioso: true }).then(renderClientes);
  }
  function renderClientes() {
    const grade = $('#clientes-grade');
    if ($('#tela-clientes').hidden) return;
    if (!estado.clientes.length) { if (!estado.carregando) grade.innerHTML = '<p class="muted">Nenhum cliente encontrado na pasta CLIENTES do Drive.</p>'; return; }
    grade.innerHTML = '';
    for (const c of estado.clientes) {
      const n = estado.pecas.filter(p => p.cliente === c.nome).length;
      const b = document.createElement('button');
      b.className = 'cliente-card' + (c.nome === estado.filtro ? ' cliente-card--atual' : '');
      b.innerHTML = `<span class="cliente-card__foto"><span>${esc(iniciais(c.nome))}</span></span>
        <span class="cliente-card__nome">${esc(c.nome)}</span>
        <span class="cliente-card__qtd${n ? '' : ' cliente-card__qtd--zero'}">${n ? `${n} aguardando` : 'Tudo em dia'}</span>`;
      if (c.perfil) {
        const foto = document.createElement('img'); foto.alt = '';
        foto.onload = () => b.querySelector('.cliente-card__foto').replaceChildren(foto);
        carregarImagem(foto, c.perfil);
      }
      b.onclick = () => escolherCliente(c.nome);
      grade.append(b);
    }
  }
  function escolherCliente(nome) {
    estado.filtro = nome; estado.mes = null;
    if (!demo) salvarCfg({ ...cfg, cliente: nome });
    $('#tela-clientes').hidden = true; $('#tela-app').hidden = false;
    navegar(estadoNav());
    pintarTopo(); render();
  }
  function pintarTopo() {
    const c = estado.clientes.find(x => x.nome === estado.filtro);
    $('#topo-titulo').textContent = estado.filtro || 'Aprovações';
    const foto = $('#topo-foto');
    foto.innerHTML = `<span>${esc(iniciais(estado.filtro || 'A'))}</span>`;
    if (c?.perfil) { const img = document.createElement('img'); img.alt = ''; img.onload = () => foto.replaceChildren(img); carregarImagem(img, c.perfil); }
  }
  function sair() {
    if (demo) { location.search = ''; return; }
    localStorage.removeItem(CHAVE); sessionStorage.removeItem(CHAVE + '.sessao'); gravarCookieSessao(''); cfg = {}; estado.filtro = ''; estado.clientes = []; estado.pecas = [];
    atualizarBadge(0); abrirSetup();
  }

  function abrirApp() {
    $('#tela-setup').hidden = true;
    $('#banner-demo').hidden = !demo;
    const nome = demo ? 'Zaquê' : cfg.nome;
    $('#btn-menu').textContent = (nome || '?').slice(0, 1).toUpperCase();
    $('#menu-quem').textContent = demo ? 'Demonstração' : `Você está como ${nome}`;
    mostrarBannerNotif();
    $('#btn-cliente').onclick = abrirClientes;
    if (!estado.filtro) { abrirClientes(); return; }
    $('#tela-app').hidden = false;
    navegar(estadoNav(), true);
    pintarTopo();
    carregar();
  }

  async function carregar({ silencioso = false } = {}) {
    if (estado.carregando) return;
    estado.carregando = true;
    $('#btn-atualizar').classList.add('girando');
    if (!silencioso && !estado.pecas.length) $('#lista').innerHTML = '<div class="esqueleto"></div><div class="esqueleto"></div>';
    try {
      const d = await api('pendentes');
      estado.pecas = d.pecas || [];
      estado.clientes = d.clientes || [...new Set(estado.pecas.map(p => p.cliente))].map(nome => ({ nome, perfil: estado.pecas.find(p => p.cliente === nome)?.perfil }));
      if (estado.filtro && !estado.clientes.some(c => c.nome === estado.filtro)) estado.filtro = '';
      renderClientes();
      if ($('#tela-clientes').hidden && !estado.filtro) { abrirClientes(); return; }
      pintarTopo();
      atualizarBadge(d.count);
      if (estado.aba !== 'pendentes') { estado.historico = null; estado.agendamentos = null; }
      render();
    } catch (e) {
      if (!silencioso) {
        $('#resumo').textContent = 'Sem conexão';
        $('#lista').innerHTML = `<div class="vazio"><div class="grande">⚠️</div><h2>Não consegui carregar</h2><p>${esc(e.message)}</p><button class="btn btn--primary" id="tentar">Tentar de novo</button></div>`;
        $('#tentar').onclick = () => carregar();
      }
    } finally {
      estado.carregando = false;
      $('#btn-atualizar').classList.remove('girando');
    }
  }

  function render() {
    const n = estado.pecas.filter(p => !estado.filtro || p.cliente === estado.filtro).length;
    $('#contador-aba').textContent = n;
    $('#contador-aba').dataset.zero = String(n === 0);
    $('#resumo').textContent = n === 0 ? 'Tudo em dia' : n === 1 ? '1 publicação aguardando você' : `${n} publicações aguardando você`;
    renderFiltros();
    if (estado.aba === 'respondidas') return renderHistorico();
    if (estado.aba === 'programacao') return renderProgramacao();

    const lista = $('#lista');
    lista.innerHTML = '';
    const visiveis = estado.pecas.filter(p => !estado.filtro || p.cliente === estado.filtro);
    if (!visiveis.length) {
      lista.innerHTML = '<div class="vazio"><div class="grande">🎉</div><h2>Tudo em dia</h2><p>Nenhuma publicação aguardando aprovação. Quando o Claudin entregar novas peças, elas aparecem aqui.</p></div>';
      return;
    }
    for (const p of visiveis) lista.append(montarCard(p));
  }

  function renderFiltros() { $('#filtros').hidden = true; }   // o cliente agora é escolhido na tela de clientes

  // ---------- Card de publicação ----------
  function montarCard(p, opts = {}) {
    const el = $('#tpl-card').content.firstElementChild.cloneNode(true);
    el.dataset.id = p.id;
    $('.tag', el).textContent = TIPO[p.tipo] || p.tipo || 'Post';
    $('.card__cliente', el).textContent = p.cliente;
    $('.card__data', el).textContent = p.agendado ? 'Publicar em ' + p.agendado.replace(/\s*\(calend[^)]*\)\s*$/i, '') : '';
    if (!p.agendado) $('.card__data', el).hidden = true;
    $('.card__titulo', el).textContent = p.titulo.replace(/^#\d+\s*/, '');
    if (p.manual) { const t = document.createElement('span'); t.className = 'tag tag--manual'; t.textContent = 'Adicionada na pasta'; $('.card__meta', el).append(t); }

    const handle = p.handle || p.cliente.toLowerCase().normalize('NFD').replace(/[^a-z0-9]/g, '');
    $('.ig__avatar', el).innerHTML = `<span>${esc(iniciais(p.cliente))}</span>`;
    if (p.perfil) {  // foto de perfil do cliente (perfil.png na pasta do cliente no Drive)
      const foto = document.createElement('img');
      foto.alt = '';
      foto.onload = () => { $('.ig__avatar', el).replaceChildren(foto); };
      carregarImagem(foto, p.perfil);
    }
    $('.ig__handle', el).textContent = handle;
    $('.ig__handle2', el).textContent = handle;

    // Formatos (feed / stories)
    const grupos = { feed: p.imagens.filter(i => i.papel !== 'stories'), stories: p.imagens.filter(i => i.papel === 'stories') };
    const formatos = Object.keys(grupos).filter(k => grupos[k].length);
    const tabs = $('.formatos', el);
    if (formatos.length > 1) {
      tabs.hidden = false;
      for (const f of formatos) {
        const b = document.createElement('button');
        b.type = 'button'; b.role = 'tab';
        b.textContent = f === 'feed' ? (grupos.feed.some(i => i.video) ? 'Reels' : grupos.feed.length > 1 ? `Carrossel · ${grupos.feed.length}` : 'Feed') : 'Stories';
        b.setAttribute('aria-selected', String(f === formatos[0]));
        b.onclick = () => {
          tabs.querySelectorAll('button').forEach(x => x.setAttribute('aria-selected', String(x === b)));
          montarMidia(el, grupos[f], f);
        };
        tabs.append(b);
      }
    }
    montarMidia(el, grupos[formatos[0]] || [], formatos[0]);
    if (p.canvas) { const ed = $('.editar-design', el); ed.href = linkEdicao(p.canvas); ed.hidden = false; }

    // Legenda (como no Instagram: 2 linhas + "mais")
    const btnMais = $('.ver-mais', el), alvo = $('.legenda__texto', el);
    const original = p.legenda.trim();
    let legendaNova = null;   // null = não editada
    const mostrarLegenda = (texto) => {
      const completa = texto.trim() || '(sem legenda)';
      let curta = completa.split('\n').slice(0, 2).join('\n');
      if (curta.length > 125) curta = curta.slice(0, 125).replace(/\s+\S*$/, '');
      if (curta.length < completa.length) {
        alvo.textContent = curta.trimEnd() + '… ';
        btnMais.hidden = false;
        alvo.after(btnMais);
        btnMais.onclick = () => { alvo.textContent = completa; btnMais.hidden = true; };
      } else { alvo.textContent = completa; btnMais.hidden = true; }
    };
    mostrarLegenda(original);
    // Curtir: coração separado da decisão; grava na hora.
    const btnCurtir = $('.curtir', el), quemCurtiu = $('.curtir__quem', el);
    const eu = demo ? 'Isaac' : cfg.nome;
    let curtidas = Array.isArray(p.curtidas) ? p.curtidas.slice() : [];
    const pintarCurtida = () => {
      const minha = curtidas.includes(eu);
      btnCurtir.classList.toggle('curtir--on', minha);
      btnCurtir.setAttribute('aria-pressed', String(minha));
      quemCurtiu.textContent = curtidas.length ? 'Curtido por ' + curtidas.join(' e ') : '';
    };
    pintarCurtida();
    btnCurtir.onclick = async () => {
      const antes = curtidas.slice(), vai = !curtidas.includes(eu);
      curtidas = vai ? [...curtidas, eu] : curtidas.filter(n => n !== eu);
      pintarCurtida(); btnCurtir.classList.add('curtir--pulo'); setTimeout(() => btnCurtir.classList.remove('curtir--pulo'), 350);
      try { const r = await apiPost({ action: 'curtir', pecaId: p.id, curtiu: vai, aprovador: eu }); curtidas = r.curtidas; p.curtidas = r.curtidas; pintarCurtida(); }
      catch (e) { curtidas = antes; pintarCurtida(); toast('Não deu para curtir: ' + e.message); }
    };
    const edicao = $('.legenda-edicao', el), areaLeg = $('textarea', edicao), conta = $('.legenda-edicao__conta', edicao);
    const contar = () => { conta.textContent = `${areaLeg.value.length}/2200`; };
    $('.editar-legenda', el).onclick = () => {
      edicao.hidden = !edicao.hidden;
      if (!edicao.hidden) { areaLeg.value = legendaNova ?? original; contar(); areaLeg.focus(); }
    };
    areaLeg.oninput = () => {
      contar();
      legendaNova = areaLeg.value.trim() === original ? null : areaLeg.value;
      mostrarLegenda(legendaNova ?? original);
      marcarEditada();
      atualizar();
    };
    $('.legenda-edicao__desfazer', edicao).onclick = () => { areaLeg.value = original; areaLeg.oninput(); };
    $('.legenda-edicao__ok', edicao).onclick = () => { edicao.hidden = true; };
    // Gerar com IA: a sugestão só entra na legenda quando a pessoa toca em "Usar esta".
    const ia = $('.ia', edicao), iaBtn = $('.ia__gerar', ia), iaSug = $('.ia__sugestao', ia), iaTxt = $('.ia__texto', ia), iaErro = $('.ia__erro', ia);
    const gerarIA = async () => {
      iaErro.hidden = true; iaBtn.disabled = true; $('.ia__outra', ia).disabled = true;
      iaBtn.textContent = 'Gerando… (até 30 s)';
      try {
        const r = await apiPost({ action: 'gerar-legenda', pecaId: p.id, instrucao: $('.ia__pedido', ia).value.trim(), atual: areaLeg.value });
        iaTxt.textContent = r.legenda; iaSug.hidden = false;
      } catch (e) {
        iaErro.textContent = /configurad/i.test(e.message) ? 'A IA ainda não foi ligada no servidor. Avise o Claudin.' : 'Não deu para gerar agora: ' + e.message;
        iaErro.hidden = false;
      } finally { iaBtn.disabled = false; $('.ia__outra', ia).disabled = false; iaBtn.textContent = '✨ Gerar com IA'; }
    };
    iaBtn.onclick = gerarIA;
    $('.ia__outra', ia).onclick = gerarIA;
    $('.ia__descartar', ia).onclick = () => { iaSug.hidden = true; };
    $('.ia__usar', ia).onclick = () => { areaLeg.value = iaTxt.textContent; iaSug.hidden = true; areaLeg.oninput(); };
    const marcarEditada = () => {
      let t = $('.tag--editada', el);
      if (legendaNova !== null && !t) { t = document.createElement('span'); t.className = 'tag tag--editada'; t.textContent = 'Legenda editada'; $('.card__meta', el).append(t); }
      if (legendaNova === null && t) t.remove();
      $('.editar-legenda', el).textContent = legendaNova !== null ? 'Editar legenda (alterada)' : 'Editar legenda';
    };

    // Nova versão: mostra o que foi pedido nas respostas anteriores
    if (p.anteriores?.length) {
      $('.revisao', el).hidden = false;
      $('.revisao ul', el).innerHTML = p.anteriores.map(r =>
        `<li>${esc(r.aprovador)} pediu em ${esc(r.quando)} (${esc(r.decisao.toLowerCase())})${r.consideracoes ? ': “' + esc(r.consideracoes) + '”' : ''}</li>`).join('');
      const t = document.createElement('span'); t.className = 'tag tag--nova'; t.textContent = `Versão ${p.anteriores.length + 1}`;
      $('.tag', el).after(t);
    }

    // Pontos de atenção
    if (p.atencao?.length) {
      $('.atencao', el).hidden = false;
      $('.atencao ul', el).innerHTML = p.atencao.map(t => `<li>${esc(t)}</li>`).join('');
    }

    // Decisão
    const form = $('.decisao', el), txt = $('textarea', form), btn = $('.enviar', form), err = $('.erro', form);
    const rascunho = `aprov.rascunho.${p.id}`;
    try {
      const r = JSON.parse(sessionStorage.getItem(rascunho));
      if (r) { txt.value = r.t || ''; if (r.d) form.d.value = r.d; if (typeof r.l === 'string') { legendaNova = r.l; mostrarLegenda(r.l); marcarEditada(); } }
    } catch {}
    // Agendamento (só quando aprova)
    const agenda = $('.agenda', form), liga = form.agendar, quando = form.quando, nota = $('.agenda__nota', form);
    quando.min = paraInputLocal(new Date(Date.now() + 15 * 60000).toISOString());
    quando.value = p.sugestao && new Date(p.sugestao) > new Date(Date.now() + 15 * 60000) ? paraInputLocal(p.sugestao) : '';
    const temFeed = p.imagens.some(i => i.papel !== 'stories'), temStories = p.imagens.some(i => i.papel === 'stories');
    const temVideo = p.imagens.some(i => i.video);
    const boxStories = $('.agenda__stories', form), comStories = form.comStories;
    boxStories.hidden = !(temFeed && temStories);
    if (opts.reabrir) {
      const ag = p.agendamento;
      // Peça aprovada: abre já em "Aprovado" com a data/hora programada à vista.
      if (/^APROVADO|PUBLICADO/i.test(p.status || '') || p.publicada) form.d.value = 'APROVADO';
      if (p.publicada) {
        quando.removeAttribute('min');
        quando.value = paraInputLocal(p.publicadoEm || ag?.publicarEm || '');
        liga.checked = true; comStories.checked = !!p.publicadoComStories;
        agenda.classList.add('agenda--publicada');
        $('.agenda__liga', form).lastChild.textContent = ' Publicado no Instagram em';
      } else if (ag) {
        quando.removeAttribute('min');
        quando.value = paraInputLocal(ag.publicarEm);
        liga.checked = true; comStories.checked = !!ag.comStories;
      } else if (/^APROVADO/i.test(p.status || '')) {
        liga.checked = !!quando.value;
      }
      const aviso = document.createElement('p');
      aviso.className = 'reaberta';
      aviso.textContent = p.publicada ? `Esta peça já foi publicada (${p.status}). Não dá para mudar por aqui.`
        : `Situação atual: ${p.status || 'sem status'}${ag ? ' · agendada para ' + dataLonga(ag.publicarEm) : ''}. Escolha uma nova decisão abaixo.`;
      form.prepend(aviso);
      if (p.publicada) form.querySelectorAll('input, textarea, button').forEach(x => { x.disabled = true; });
    }
    const notaBase = () => {
      const feedTxt = temFeed ? 'Feed' + (p.imagens.filter(i => i.papel !== 'stories').length > 1 ? ' (carrossel)' : '') + ' com a legenda' : '';
      if (!temFeed) return 'Os stories são publicados no horário escolhido.';
      if (!temStories) return feedTxt + '.';
      return comStories.checked ? feedTxt + ' + stories no mesmo horário.' : feedTxt + '. Os stories não saem junto: publique-os à parte, ou ligue a opção acima.';
    };
    liga.onchange = () => { quando.disabled = !liga.checked; atualizar(); };
    if (!p.publicada) quando.disabled = !liga.checked;

    // Anexos (só em "Alterações"): imagem nova para o feed e/ou os stories.
    const anexos = {}, boxAnexos = $('.anexos', form);
    form.querySelectorAll('.anexo').forEach(a => {
      const papel = a.dataset.papel, inp = $('input', a), nome = $('.anexo__nome', a), tirar = $('.anexo__tirar', a), btnA = $('.anexo__btn', a);
      a.hidden = papel === 'stories' ? !temStories : !temFeed;
      const rotulo = nome.textContent;
      btnA.onclick = () => inp.click();
      inp.onchange = async () => {
        const f = inp.files[0]; if (!f) return;
        btnA.disabled = true; nome.textContent = 'Preparando…';
        try {
          anexos[papel] = await prepararAnexo(f);
          btnA.classList.add('anexo__btn--ok');
          btnA.style.backgroundImage = `url("${anexos[papel].previa}")`;
          nome.textContent = f.name; tirar.hidden = false; atualizar();
        } catch (e) { toast('Não consegui ler essa imagem'); nome.textContent = rotulo; }
        finally { btnA.disabled = false; inp.value = ''; }
      };
      tirar.onclick = () => { delete anexos[papel]; btnA.classList.remove('anexo__btn--ok'); btnA.style.backgroundImage = ''; nome.textContent = rotulo; tirar.hidden = true; atualizar(); };
    });
    const atualizar = () => {
      const d = form.d.value;
      agenda.hidden = d !== 'APROVADO';
      boxAnexos.hidden = d !== 'ALTERACOES';
      nota.textContent = notaBase() + (temFeed && el.querySelector('.slide--alto') ? ' No feed, o Instagram só aceita até 4:5: as faixas escuras na arte saem cortadas.' : '')
        + (temVideo ? ' Vídeos ainda não são publicados pelo robô: publique-os pelo Instagram.' : '');
      el.classList.toggle('recorte', d === 'APROVADO' && liga.checked);
      const exige = d && d !== 'APROVADO';
      $('.consid__rotulo', form).innerHTML = exige
        ? (d === 'ALTERACOES' ? 'O que precisa mudar? <em>(escreva ou anexe uma imagem)</em>' : 'Por que não foi aprovado? <em>(obrigatório)</em>')
        : 'Considerações <em>(opcional)</em>';
      txt.placeholder = exige ? 'Ex.: trocar a foto do card 2, a legenda está longa…' : 'Escreva aqui o que achou ou um recado para o time.';
      const semData = d === 'APROVADO' && liga.checked && !quando.value;
      const ok = d && (!exige || txt.value.trim().length > 2 || (d === 'ALTERACOES' && Object.keys(anexos).length > 0)) && !semData;
      btn.disabled = !ok;
      btn.dataset.d = d || '';
      btn.textContent = !d ? 'Escolha uma opção' : semData ? 'Escolha a data da publicação'
        : (ok ? (d === 'APROVADO' && liga.checked ? 'Aprovar e agendar' : `Enviar: ${ROTULO[d]}`) : 'Escreva as considerações');
      if (opts.reabrir && p.publicada) { btn.disabled = true; btn.textContent = 'Já publicada no Instagram'; }
      sessionStorage.setItem(rascunho, JSON.stringify({ d, t: txt.value, l: legendaNova }));
    };
    form.addEventListener('change', atualizar);
    txt.addEventListener('input', atualizar);
    quando.addEventListener('input', atualizar);
    atualizar();

    // Peça postada por fora do app: sai de Pendentes, vai para Respondidas como publicada.
    const jaPub = $('.ja-pub', el), jaConf = $('.ja-pub__confirma', jaPub);
    if (opts.reabrir) jaPub.hidden = true;
    $('.ja-pub__btn', jaPub).onclick = () => { jaConf.hidden = false; $('.ja-pub__btn', jaPub).hidden = true; };
    $('.ja-pub__nao', jaPub).onclick = () => { jaConf.hidden = true; $('.ja-pub__btn', jaPub).hidden = false; };
    $('.ja-pub__sim', jaPub).onclick = async (ev) => {
      const b = ev.currentTarget; b.disabled = true; b.textContent = 'Enviando…'; err.textContent = '';
      try {
        await apiPost({ action: 'responder', pecaId: p.id, decisao: 'PUBLICADO_FORA', consideracoes: txt.value.trim(), aprovador: demo ? 'Isaac' : cfg.nome });
        estado.agendamentos = null; estado.historico = null; sessionStorage.removeItem(rascunho);
        el.classList.add('saindo');
        setTimeout(() => { estado.pecas = estado.pecas.filter(x => x.id !== p.id); atualizarBadge(estado.pecas.length); render(); }, 260);
        toast('PUBLICADO FORA DO APP ✓');
      } catch (e) {
        err.textContent = 'Não foi marcada: ' + e.message;
        b.disabled = false; b.textContent = 'Sim, já foi publicada';
        if (/já foi respondida/.test(e.message)) setTimeout(() => carregar({ silencioso: true }), 1500);
      }
    };
    form.onsubmit = async (ev) => {
      ev.preventDefault();
      if (btn.disabled) return;
      const d = form.d.value;
      btn.disabled = true; btn.textContent = 'Enviando…'; err.textContent = '';
      try {
        const publicarEm = d === 'APROVADO' && liga.checked && quando.value ? new Date(quando.value).toISOString() : '';
        const corpo = { action: 'responder', pecaId: p.id, decisao: d, consideracoes: txt.value.trim(), aprovador: demo ? 'Isaac' : cfg.nome, publicarEm,
          comStories: !!(publicarEm && comStories.checked) };
        if (opts.reabrir) corpo.reabrir = true;
        if (legendaNova !== null) corpo.legenda = legendaNova.trim();
        if (d === 'ALTERACOES') {
          const lista = Object.entries(anexos).map(([papel, a]) => ({ papel, nome: a.nome, tipo: a.tipo, base64: a.base64 }));
          if (lista.length) { corpo.anexos = lista; btn.textContent = 'Enviando imagem…'; }
        }
        await apiPost(corpo);
        estado.agendamentos = null;
        sessionStorage.removeItem(rascunho);
        estado.historico = null;
        if (opts.reabrir) {
          toast(publicarEm ? `Atualizado e agendado para ${dataCurta(publicarEm)} ✓` : `${ROTULO[d]}: resposta atualizada ✓`);
          opts.aoConcluir?.();
          return;
        }
        el.classList.add('saindo');
        setTimeout(() => {
          estado.pecas = estado.pecas.filter(x => x.id !== p.id);
          atualizarBadge(estado.pecas.length);
          render();
        }, 260);
        toast(publicarEm ? `Aprovado e agendado para ${dataCurta(publicarEm)} ✓` : `${ROTULO[d]}: resposta enviada ✓`);
      } catch (e) {
        err.textContent = /já foi respondida/.test(e.message)
          ? e.message + '. Atualizando a lista…'
          : 'Não foi enviado: ' + e.message + '. Sua resposta continua aqui; tente de novo.';
        atualizar();
        if (/já foi respondida/.test(e.message)) setTimeout(() => carregar({ silencioso: true }), 1500);
      }
    };
    return el;
  }

  function montarMidia(card, imgs, formato) {
    const trilho = $('.trilho', card), pontos = $('.pontos', card), cont = $('.ig__contador', card);
    const esq = $('.seta--esq', card), dir = $('.seta--dir', card);
    trilho.innerHTML = ''; pontos.innerHTML = '';
    trilho.style.removeProperty('--ar');
    if (formato !== 'stories' && imgs[0]?.w && imgs[0]?.h) trilho.style.setProperty('--ar', `${imgs[0].w} / ${imgs[0].h}`);
    imgs.forEach((im, i) => {
      const s = document.createElement('div');
      s.className = 'slide' + (formato === 'stories' ? ' slide--stories' : '');
      if (im.video) {
        montarVideo(s, im);
        trilho.append(s);
        if (imgs.length > 1) pontos.append(document.createElement('i'));
        return;
      }
      const img = document.createElement('img');
      img.loading = i === 0 ? 'eager' : 'lazy';
      img.decoding = 'async';
      img.alt = `${formato === 'stories' ? 'Stories' : 'Arte'} ${imgs.length > 1 ? i + 1 + ' de ' + imgs.length : ''}`.trim();
      carregarImagem(img, im);
      img.addEventListener('load', () => {
        s.classList.toggle('slide--alto', formato !== 'stories' && img.naturalHeight / img.naturalWidth > 1.26);
        // O quadro acompanha a proporção real da arte (1080×1350, 1080×1440…), sem faixa preta.
        if (i === 0 && formato !== 'stories' && img.naturalWidth) trilho.style.setProperty('--ar', `${img.naturalWidth} / ${img.naturalHeight}`);
      });
      img.onclick = () => {
        // Carrossel: a tela cheia leva todas as artes do formato, para deslizar entre elas.
        const todas = [...trilho.querySelectorAll('img')].filter(x => x.src);
        abrirViewer(todas.map(x => ({ src: x.src, alt: x.alt })), Math.max(0, todas.indexOf(img)));
      };
      s.append(img);
      trilho.append(s);
      if (imgs.length > 1) pontos.append(document.createElement('i'));
    });
    const multi = imgs.length > 1;
    pontos.hidden = cont.hidden = esq.hidden = dir.hidden = !multi;
    const marcar = () => {
      const i = Math.round(trilho.scrollLeft / (trilho.clientWidth || 1));
      cont.textContent = `${i + 1}/${imgs.length}`;
      [...pontos.children].forEach((p, k) => p.classList.toggle('ativo', k === i));
      esq.style.visibility = i === 0 ? 'hidden' : '';
      dir.style.visibility = i === imgs.length - 1 ? 'hidden' : '';
    };
    trilho.onscroll = () => requestAnimationFrame(marcar);
    esq.onclick = () => trilho.scrollBy({ left: -trilho.clientWidth, behavior: 'smooth' });
    dir.onclick = () => trilho.scrollBy({ left: trilho.clientWidth, behavior: 'smooth' });
    trilho.scrollLeft = 0;
    marcar();
  }

  // Vídeo (reels ou stories): capa com botão de play; toca aqui mesmo (até 15 MB) ou pela prévia do Drive.
  function montarVideo(s, im) {
    s.classList.add('slide--video');
    const capa = document.createElement('img');
    capa.alt = 'Capa do vídeo'; capa.decoding = 'async';
    if (im.url) capa.src = im.url;
    const play = document.createElement('button');
    play.type = 'button'; play.className = 'play'; play.setAttribute('aria-label', 'Tocar o vídeo'); play.textContent = '▶';
    play.onclick = async () => {
      play.disabled = true; play.textContent = '…';
      if (!demo && im.tamanho && im.tamanho <= 15 * 1024 * 1024) {
        try {
          const d = await api('video', { id: im.id });
          const blob = await (await fetch(`data:${d.mime};base64,${d.base64}`)).blob();
          const v = document.createElement('video');
          v.controls = true; v.autoplay = true; v.playsInline = true; v.src = URL.createObjectURL(blob);
          s.replaceChildren(v);
          return;
        } catch { /* cai na prévia do Drive */ }
      }
      const f = document.createElement('iframe');
      f.src = `https://drive.google.com/file/d/${encodeURIComponent(im.id)}/preview`;
      f.allow = 'autoplay; fullscreen'; f.title = 'Vídeo';
      const aviso = document.createElement('span'); aviso.className = 'video-aviso';
      aviso.textContent = 'Prévia do Google Drive (precisa estar logado numa conta com acesso à pasta).';
      s.replaceChildren(f, aviso);
    };
    s.append(capa, play);
  }

  function carregarImagem(img, im) {
    const fallback = async () => {
      if (img.dataset.fallback) return;
      img.dataset.fallback = '1';
      try { const d = await api('imagem', { id: im.id }); img.src = `data:${d.mime};base64,${d.base64}`; }
      catch { img.alt = 'Não consegui carregar esta imagem'; }
    };
    img.onerror = fallback;
    if (im.url) img.src = im.url; else fallback();
  }


  // ---------- Reabrir uma peça já respondida (mesmo formato do card de Pendentes) ----------
  let editorAtual = null;
  async function abrirEditor(pecaId) {
    if (!pecaId) return toast('Não achei a pasta desta peça');
    if (editorAtual) editorAtual.fechar();
    navegar(estadoNav({ editor: pecaId }));
    const ov = document.createElement('div');
    ov.className = 'editor'; ov.setAttribute('role', 'dialog'); ov.setAttribute('aria-modal', 'true');
    ov.innerHTML = `<div class="editor__barra"><strong>Editar publicação</strong><button class="icon-btn" aria-label="Fechar">✕</button></div>
      <div class="editor__corpo"><div class="esqueleto"></div></div>`;
    const fechar = () => { ov.remove(); document.body.classList.remove('sem-rolagem'); if (editorAtual?.ov === ov) editorAtual = null; };
    editorAtual = { ov, fechar };
    // Fechar pelo ✕ = voltar no histórico (assim a seta "avançar" reabre a peça).
    const sair = () => { if (history.state?.editor) history.back(); else fechar(); };
    ov.querySelector('.editor__barra button').onclick = sair;
    document.body.append(ov); document.body.classList.add('sem-rolagem');
    try {
      const p = await api('peca', { id: pecaId });
      if (editorAtual?.ov !== ov) return;
      const card = montarCard(p, { reabrir: true, aoConcluir: () => {
        if (history.state?.editor) history.replaceState(estadoNav(), '');
        fechar();
        estado.historico = null; estado.agendamentos = null;
        render(); carregar({ silencioso: true });
      } });
      ov.querySelector('.editor__corpo').replaceChildren(card);
    } catch (e) {
      ov.querySelector('.editor__corpo').innerHTML = `<div class="vazio"><h2>Não consegui abrir</h2><p>${esc(e.message)}</p></div>`;
    }
  }
  // Reduz a imagem anexada (até 2400 px no lado maior, JPEG) para o envio ficar leve.
  function prepararAnexo(f) {
    return new Promise((ok, falha) => {
      const url = URL.createObjectURL(f), img = new Image();
      img.onload = () => {
        const max = 2400, k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
        const c = document.createElement('canvas');
        c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        const dataUrl = c.toDataURL('image/jpeg', 0.92);
        URL.revokeObjectURL(url);
        ok({ nome: f.name.replace(/\.[^.]+$/, '') + '.jpg', tipo: 'image/jpeg', base64: dataUrl.split(',')[1], previa: dataUrl });
      };
      img.onerror = () => { URL.revokeObjectURL(url); falha(new Error('imagem inválida')); };
      img.src = url;
    });
  }
  function miniatura(capa, cls) {
    const img = document.createElement('img');
    img.className = cls; img.alt = ''; img.decoding = 'async';
    if (capa) carregarImagem(img, capa);
    return img;
  }

  // ---------- Programação (calendário do mês) ----------
  const ROT_ST = { AGENDADO: 'Agendado', PUBLICANDO: 'Publicando', PUBLICADO: 'Publicado', PARCIAL: 'Publicado em parte', ERRO: 'Erro', APROVADO: 'Aprovado, sem horário' };
  function chaveDia(d) { return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }

  function itensProgramacao() {
    const ags = (estado.agendamentos?.itens || []).filter(a => a.status !== 'CANCELADO').map(a => ({
      quando: a.publicarEm, titulo: a.titulo, cliente: a.cliente, status: a.status, capa: a.capa, link: a.link, pecaId: a.pecaId
    }));
    const comAg = new Set(ags.map(a => String(a.pecaId)));
    // Aprovadas sem horário marcado: última resposta da peça = APROVADO e nenhum agendamento ativo.
    const ultima = {};
    (estado.historico || []).forEach(r => { if (r.pecaId && !ultima[r.pecaId]) ultima[r.pecaId] = r; });   // histórico vem do mais novo
    const pend = new Set(estado.pecas.map(p => String(p.id)));
    const aprovadas = Object.values(ultima).filter(r => /^APROVADO/.test(r.decisao) && !comAg.has(r.pecaId) && !pend.has(r.pecaId)).map(r => {
      const dia = (String(r.pasta).match(/^(\d{4}-\d{2}-\d{2})/) || [])[1];
      return dia && { quando: dia + 'T12:00:00', semHora: true, titulo: r.titulo || r.pasta, cliente: r.cliente, status: 'APROVADO', capa: r.capa, pecaId: r.pecaId };
    }).filter(Boolean);
    return ags.concat(aprovadas).filter(x => !estado.filtro || x.cliente === estado.filtro)
      .sort((a, b) => new Date(a.quando) - new Date(b.quando));
  }

  async function renderProgramacao() {
    const lista = $('#lista');
    if (!estado.agendamentos || !estado.historico) {
      lista.innerHTML = '<div class="esqueleto"></div>';
      try {
        const [a, h] = await Promise.all([api('agendamentos', { limite: 200 }), api('historico', { limite: 200 })]);
        estado.agendamentos = a; estado.historico = h.itens;
      }
      catch (e) { lista.innerHTML = `<div class="vazio"><h2>Não consegui carregar</h2><p>${esc(e.message)}</p></div>`; return; }
    }
    if (estado.aba !== 'programacao') return;
    if (!estado.mes) { const h = new Date(); estado.mes = new Date(h.getFullYear(), h.getMonth(), 1); }
    const mes = estado.mes, itens = itensProgramacao();
    const porDia = {};
    itens.forEach(x => { const k = chaveDia(new Date(x.quando)); (porDia[k] = porDia[k] || []).push(x); });
    const noMes = itens.filter(x => { const d = new Date(x.quando); return d.getMonth() === mes.getMonth() && d.getFullYear() === mes.getFullYear(); });
    const inicio = new Date(mes); inicio.setDate(1 - mes.getDay());
    const hoje = chaveDia(new Date());
    let cels = '';
    for (let i = 0; i < 42; i++) {
      const d = new Date(inicio); d.setDate(inicio.getDate() + i);
      if (i >= 35 && d.getMonth() !== mes.getMonth()) break;
      const k = chaveDia(d), doDia = porDia[k] || [], fora = d.getMonth() !== mes.getMonth();
      const x = doDia[0], comCapa = doDia.filter(y => y.capa).slice(0, 4);
      const nM = comCapa.length >= 3 ? 4 : comCapa.length;
      const mosaico = nM ? `<span class="cal__mosaico cal__mosaico--${nM}">${comCapa.slice(0, nM).map((y, j) => `<img data-k="${k}" data-j="${doDia.indexOf(y)}" alt="">`).join('')}</span>` : '';
      cels += `<button class="cal__dia${fora ? ' cal__dia--fora' : ''}${k === hoje ? ' cal__dia--hoje' : ''}${x ? ' cal__dia--tem' : ''}" data-dia="${k}" ${x ? '' : 'tabindex="-1"'} aria-label="${d.getDate()}${doDia.length ? ', ' + doDia.length + ' publicação(ões)' : ''}">
        ${mosaico}
        <span class="cal__num">${d.getDate()}</span>
        ${doDia.length > 1 ? `<span class="cal__qtd">${doDia.length}</span>` : x ? `<span class="cal__ponto cal__ponto--${x.status.toLowerCase()}"></span>` : ''}
      </button>`;
    }
    const nomeMes = mes.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' }).replace(/^./, c => c.toUpperCase());
    lista.innerHTML = `<section class="cal">
      <div class="cal__topo">
        <button class="icon-btn" id="cal-ant" aria-label="Mês anterior">‹</button>
        <h3 class="cal__mes">${esc(nomeMes)}</h3>
        <button class="icon-btn" id="cal-prox" aria-label="Próximo mês">›</button>
      </div>
      <p class="cal__resumo">${noMes.length ? `${noMes.length} publicaç${noMes.length > 1 ? 'ões' : 'ão'} no mês` : 'Nenhuma publicação neste mês'}</p>
      <div class="cal__semana">${['D', 'S', 'T', 'Q', 'Q', 'S', 'S'].map(l => `<span>${l}</span>`).join('')}</div>
      <div class="cal__grade">${cels}</div>
      <div class="cal__legenda"><span><i class="cal__ponto cal__ponto--aprovado"></i>Aprovado, sem horário</span><span><i class="cal__ponto cal__ponto--agendado"></i>Agendado</span><span><i class="cal__ponto cal__ponto--publicado"></i>Publicado</span><span><i class="cal__ponto cal__ponto--erro"></i>Erro</span><span><i class="cal__qtd cal__qtd--leg">2</i>Mais de uma no dia</span></div>
      <div class="cal__lista" id="cal-lista"></div>
    </section>`;
    // miniaturas
    lista.querySelectorAll('.cal__mosaico img').forEach(img => carregarImagem(img, porDia[img.dataset.k][+img.dataset.j].capa));
    const mostrarDia = (k) => {
      lista.querySelectorAll('.cal__dia').forEach(b => b.classList.toggle('cal__dia--sel', b.dataset.dia === k));
      const doDia = porDia[k] || [], box = $('#cal-lista');
      const titulo = new Date(k + 'T12:00:00').toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long' });
      box.innerHTML = `<h3 class="secao">${esc(titulo)}</h3>` + (doDia.length ? doDia.map((x, n) => `
        <div class="cal__item">
          ${x.capa ? `<img class="cal__item-img" data-n="${n}" alt="">` : '<div class="cal__item-img"></div>'}
          <div class="cal__item-txt">
            <strong>${esc(x.titulo)}</strong>
            <span>${esc(x.cliente)}</span>
            <span>${x.semHora ? 'Sem horário marcado' : esc(new Date(x.quando).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }))}</span>
            <span class="estado estado--${x.status === 'APROVADO' ? 'ok' : /AGENDADO|PUBLICANDO/.test(x.status) ? 'agendado' : /PUBLICADO/.test(x.status) ? 'publicado' : 'erro'}">${esc(ROT_ST[x.status] || x.status)}</span>
            <div class="cal__item-acoes">
              ${x.pecaId ? `<button class="btn btn--small" data-abrir="${esc(x.pecaId)}">Abrir para edição</button>` : ''}
              ${x.pecaId && /^(APROVADO|AGENDADO|ERRO)$/.test(x.status) ? `<button class="btn btn--small btn--primary" data-agora="${esc(x.pecaId)}">Publicar agora</button>` : ''}
              ${x.link ? `<a href="${esc(x.link)}" target="_blank" rel="noopener">Ver no Instagram</a>` : ''}
            </div>
          </div>
        </div>`).join('') : '<p class="cal__vazio">Nada programado neste dia.</p>');
      box.querySelectorAll('img.cal__item-img').forEach(img => {
        const x = doDia[+img.dataset.n]; carregarImagem(img, x.capa);
        img.onclick = () => abrirViewer([{ src: img.src, alt: x.titulo }], 0);
      });
      box.querySelectorAll('[data-abrir]').forEach(b => b.onclick = () => abrirEditor(b.dataset.abrir));
      // Publicar agora: 1º toque pede confirmação, 2º toque publica de verdade no Instagram.
      box.querySelectorAll('[data-agora]').forEach(b => b.onclick = async () => {
        if (!b.dataset.conf) {
          b.dataset.conf = '1'; b.textContent = 'Toque de novo para publicar no Instagram';
          b.classList.add('btn--perigo');
          setTimeout(() => { if (b.isConnected && !b.disabled) { delete b.dataset.conf; b.textContent = 'Publicar agora'; b.classList.remove('btn--perigo'); } }, 6000);
          return;
        }
        b.disabled = true; b.textContent = 'Enviando…';
        try {
          const r = await apiPost({ action: 'publicar-agora', pecaId: b.dataset.agora, aprovador: demo ? 'Isaac' : cfg.nome });
          toast(r.disparado ? 'Publicando: sai no Instagram em 1 a 3 minutos ✓' : 'Horário passou para agora, mas o robô não foi chamado (falta o GH_TOKEN). Avise o Claudin.');
          estado.agendamentos = null; setTimeout(() => renderProgramacao(), 400);
        } catch (e) { toast('Não deu para publicar: ' + e.message); b.disabled = false; b.textContent = 'Publicar agora'; delete b.dataset.conf; }
      });
    };
    lista.querySelectorAll('.cal__dia--tem').forEach(b => b.onclick = () => mostrarDia(b.dataset.dia));
    $('#cal-ant').onclick = () => { estado.mes = new Date(mes.getFullYear(), mes.getMonth() - 1, 1); renderProgramacao(); };
    $('#cal-prox').onclick = () => { estado.mes = new Date(mes.getFullYear(), mes.getMonth() + 1, 1); renderProgramacao(); };
    const primeiro = noMes.find(x => new Date(x.quando) >= new Date(new Date().toDateString())) || noMes[0];
    if (primeiro) mostrarDia(chaveDia(new Date(primeiro.quando)));
  }

  // ---------- Respondidas ----------
  async function renderHistorico() {
    const lista = $('#lista');
    if (!estado.historico || !estado.agendamentos) {
      lista.innerHTML = '<div class="esqueleto" style="height:120px"></div><div class="esqueleto" style="height:120px"></div>';
      try {
        const [h, a] = await Promise.all([api('historico', { limite: 80 }), api('agendamentos', { limite: 100 })]);
        estado.historico = h.itens; estado.agendamentos = a;
      } catch (e) { lista.innerHTML = `<div class="vazio"><h2>Não consegui carregar</h2><p>${esc(e.message)}</p></div>`; return; }
    }
    if (estado.aba !== 'respondidas') return;
    const doCli = x => !estado.filtro || x.cliente === estado.filtro;
    const hist = estado.historico.filter(doCli);
    if (!hist.length) {
      lista.innerHTML = '<div class="vazio"><div class="grande">🗂️</div><h2>Nada respondido ainda</h2><p>As respostas enviadas por aqui aparecem nesta aba.</p></div>';
      return;
    }
    const ags = (estado.agendamentos.itens || []).filter(doCli);
    const ativos = ags.filter(a => /AGENDADO|PUBLICANDO|ERRO|PARCIAL/.test(a.status));
    const feitos = ags.filter(a => a.status === 'PUBLICADO').slice(0, 5);
    const agsVis = [...ativos.sort((x, y) => x.publicarEm < y.publicarEm ? -1 : 1), ...feitos];
    const comAgenda = new Set(ags.filter(a => a.status !== 'CANCELADO').map(a => a.pecaId));
    const htmlAg = (ativos.length || feitos.length) ? `<h3 class="secao">Publicações agendadas</h3>
      ${estado.agendamentos.instagramConectado ? '' : '<p class="aviso-ig">O Instagram ainda não foi conectado. As publicações ficam agendadas e só saem depois da conexão.</p>'}
      ${agsVis.map(cardAgendamento).join('')}` : '';
    lista.innerHTML = htmlAg + '<h3 class="secao">Respostas</h3>' + hist.map((r, n) => {
      const cls = /^(APROVADO|PUBLICADO)/.test(r.decisao) ? 'ok' : /ALTERA/.test(r.decisao) ? 'alt' : 'nao';
      const quando = new Date(r.quando);
      const q = isNaN(quando) ? r.quando : quando.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
      const pid = r.pecaId || pecaDoLink(r.link);
      return `<article class="resp resp--clica" data-n="${n}" tabindex="0">
        <div class="resp__thumb">${r.capa ? '' : '<span>🖼️</span>'}</div>
        <div class="resp__corpo">
        <div class="resp__topo"><span>${esc(r.cliente)} · ${esc(q)} · ${esc(r.aprovador)}</span><span class="estado estado--${cls}">${esc(r.decisao)}</span></div>
        <p class="resp__titulo">${esc(String(r.titulo || r.pasta).replace(/^#\d+\s*/, ''))}</p>
        ${r.consideracoes ? `<p class="resp__consid">“${esc(r.consideracoes)}”</p>` : ''}
        <p class="resp__claudin">${r.processado ? '✓ Claudin: ' + esc(r.processado) : '⏳ Aguardando o Claudin dar sequência'}</p>
        ${/^APROVADO/.test(r.decisao) && pecaDoLink(r.link) && !comAgenda.has(pecaDoLink(r.link))
          ? `<div class="ag__acoes"><input type="datetime-local" step="300" data-peca="${esc(pecaDoLink(r.link))}"><button class="btn btn--small" data-acao="agendar" data-peca="${esc(pecaDoLink(r.link))}">Agendar publicação</button></div>` : ''}
        ${pid ? `<div class="resp__abrir"><button class="btn btn--small" data-abrir="${esc(pid)}">Abrir para edição</button></div>` : ''}
        </div>
      </article>`;
    }).join('');
    ligarAcoesAgendamento(lista);
    ligarCardsClicaveis(lista, i => hist[i].capa, '.resp');
    ligarCardsClicaveis(lista, i => agsVis[i] && agsVis[i].capa, '.ag');
  }

  const ROT_AG = { AGENDADO: ['Agendado', 'agendado'], PUBLICANDO: ['Publicando…', 'agendado'], PUBLICADO: ['Publicado', 'publicado'],
    ERRO: ['Não publicou', 'erro'], PARCIAL: ['Publicou em parte', 'erro'] };
  function cardAgendamento(a, n) {
    const [rot, cls] = ROT_AG[a.status] || [a.status, 'agendado'];
    const editavel = /AGENDADO|ERRO/.test(a.status);
    return `<article class="ag resp--clica" data-n="${n}" tabindex="0">
      <div class="resp__thumb">${a.capa ? '' : '<span>🖼️</span>'}</div>
      <div class="resp__corpo">
      <div class="ag__topo"><span>${esc(a.cliente)} · agendado por ${esc(a.por)}</span><span class="estado estado--${cls}">${esc(rot)}</span></div>
      <p class="ag__titulo">${esc(String(a.titulo || a.pasta).replace(/^#\d+\s*/, ''))}</p>
      <p class="ag__quando">📅 ${esc(dataLonga(a.publicarEm))}</p>
      ${a.resultado ? `<p class="ag__res">${esc(a.resultado)}</p>` : ''}
      ${a.link ? `<p class="ag__res"><a href="${esc(a.link)}" target="_blank" rel="noopener">Ver no Instagram</a></p>` : ''}
      ${editavel ? `<div class="ag__acoes">
        <input type="datetime-local" step="300" value="${esc(paraInputLocal(a.publicarEm))}" data-peca="${esc(a.pecaId)}">
        <button class="btn btn--small" data-acao="agendar" data-peca="${esc(a.pecaId)}">Mudar horário</button>
        <button class="btn btn--small btn--ghost" data-acao="cancelar" data-id="${esc(a.id)}">Cancelar</button></div>` : ''}
      ${a.pecaId && a.status !== 'PUBLICANDO' ? `<div class="resp__abrir"><button class="btn btn--small" data-abrir="${esc(a.pecaId)}">Abrir para edição</button></div>` : ''}
      </div>
    </article>`;
  }
  // Card com miniatura à esquerda; tocar no card mostra o botão "Abrir para edição".
  function ligarCardsClicaveis(lista, capaDe, sel) {
    lista.querySelectorAll(sel + '.resp--clica').forEach(card => {
      const capa = capaDe(+card.dataset.n), th = card.querySelector('.resp__thumb');
      if (capa && th) th.append(miniatura(capa, 'resp__img'));
      const alternar = (e) => {
        if (e.target.closest('input, button, a, textarea, select')) return;
        card.classList.toggle('resp--aberto');
      };
      card.onclick = alternar;
      card.onkeydown = (e) => { if (e.key === 'Enter' && e.target === card) alternar(e); };
      const b = card.querySelector('[data-abrir]');
      if (b) b.onclick = () => abrirEditor(b.dataset.abrir);
    });
  }
  function ligarAcoesAgendamento(lista) {
    lista.querySelectorAll('[data-acao]').forEach(b => b.onclick = async () => {
      b.disabled = true;
      try {
        if (b.dataset.acao === 'cancelar') {
          await apiPost({ action: 'cancelar-agendamento', id: b.dataset.id, aprovador: demo ? 'Isaac' : cfg.nome });
          toast('Agendamento cancelado');
        } else {
          const v = b.parentElement.querySelector('input').value;
          if (!v) { toast('Escolha a data e a hora'); b.disabled = false; return; }
          await apiPost({ action: 'agendar', pecaId: b.dataset.peca, publicarEm: new Date(v).toISOString(), aprovador: demo ? 'Isaac' : cfg.nome });
          toast(`Agendado para ${dataCurta(new Date(v).toISOString())} ✓`);
        }
        estado.agendamentos = null; renderHistorico();
      } catch (e) { toast('Não deu: ' + e.message); b.disabled = false; }
    });
  }
  function pecaDoLink(l) { return (String(l || '').match(/folders\/([\w-]{10,})/) || [])[1] || ''; }
  function paraInputLocal(iso) {
    const d = new Date(iso); if (isNaN(d)) return '';
    const z = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}T${z(d.getHours())}:${z(d.getMinutes())}`;
  }
  function dataCurta(iso) { return new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }); }
  function dataLonga(iso) { return new Date(iso).toLocaleString('pt-BR', { weekday: 'short', day: '2-digit', month: 'long', hour: '2-digit', minute: '2-digit' }); }

  // ---------- Notificações ----------
  function podeNotificar() { return 'Notification' in window && 'serviceWorker' in navigator && 'PushManager' in window; }
  function mostrarBannerNotif() {
    const instalado = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
    $('#banner-notif').hidden = demo || !podeNotificar() || Notification.permission !== 'default' || !instalado || localStorage.getItem('aprov.banner') === 'fechado';
  }
  async function ativarNotificacoes() {
    if (!podeNotificar()) { toast('Este navegador não aceita notificações. Instale o app na tela de início.'); return; }
    const perm = await Notification.requestPermission();
    $('#banner-notif').hidden = true;
    if (perm !== 'granted') { toast('Notificações bloqueadas. Dá para liberar nas configurações do aparelho.'); return; }
    atualizarBadge(estado.pecas.length);
    if (demo) { toast('Notificações ativadas'); return; }
    try {
      const chave = (await api('ping')).vapidPublica;
      if (!chave) { toast('Badge ativado. Os avisos automáticos entram assim que o robô for ligado.'); return; }
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToU8(chave) });
      await apiPost({ action: 'inscrever', aprovador: cfg.nome, inscricao: sub.toJSON() });
      toast('Pronto! Você vai receber aviso de novas pendências.');
    } catch (e) { toast('Não consegui ativar o aviso: ' + e.message); }
  }
  function b64ToU8(s) {
    const p = '='.repeat((4 - s.length % 4) % 4);
    const raw = atob((s + p).replace(/-/g, '+').replace(/_/g, '/'));
    return Uint8Array.from([...raw].map(c => c.charCodeAt(0)));
  }

  // ---------- Utilidades ----------
  // No PC abre o arquivo editável direto no app Claude desktop (Claude Design);
  // no celular abre o canvas no navegador.
  function linkEdicao(url) {
    const m = String(url).match(/claude\.ai\/artifact\/([1-9A-HJ-NP-Za-km-z]{16,24})/);
    if (!m || /iPhone|iPad|Android/i.test(navigator.userAgent)) return url;
    const A = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
    let n = 0n;
    for (const ch of m[1]) n = n * 58n + BigInt(A.indexOf(ch));
    const h = n.toString(16).padStart(32, '0');
    if (h.length !== 32) return url;
    return `https://claude.ai/desktop/artifact/${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
  }

  function esc(s) { return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
  function iniciais(n) { return n.split(/\s+/).filter(w => w.length > 2 || /^[A-Z]/.test(w)).slice(0, 2).map(w => w[0]).join('').toUpperCase(); }
  let tt;
  function toast(msg) {
    const t = $('#toast'); t.textContent = msg; t.classList.add('mostrar');
    clearTimeout(tt); tt = setTimeout(() => t.classList.remove('mostrar'), 3200);
  }
  // Tela cheia com deslize (carrossel): trilho horizontal com scroll-snap.
  let viewerGrupo = [];
  function mostrarViewer(grupo, i = 0) {
    const tr = $('#viewer-trilho');
    if (!grupo) { $('#viewer').hidden = true; tr.innerHTML = ''; viewerGrupo = []; return; }
    viewerGrupo = grupo;
    tr.innerHTML = grupo.map((g, n) => `<div class="viewer__slide"><img src="${esc(g.src)}" alt="${esc(g.alt || '')}" data-n="${n}"></div>`).join('');
    const multi = grupo.length > 1;
    $('#viewer-ant').hidden = $('#viewer-prox').hidden = $('#viewer-cont').hidden = !multi;
    $('#viewer').hidden = false;
    irParaSlideViewer(i, false);
    $('#viewer-fechar').focus();
  }
  function slideAtualViewer() { const tr = $('#viewer-trilho'); return Math.round(tr.scrollLeft / (tr.clientWidth || 1)); }
  function irParaSlideViewer(i, suave = true) {
    const tr = $('#viewer-trilho'), n = viewerGrupo.length;
    i = Math.max(0, Math.min(n - 1, i));
    tr.scrollTo({ left: i * tr.clientWidth, behavior: suave ? 'smooth' : 'instant' });
    atualizarContViewer(i);
  }
  function atualizarContViewer(i = slideAtualViewer()) {
    const n = viewerGrupo.length;
    $('#viewer-cont').textContent = `${i + 1} / ${n}`;
    $('#viewer-ant').disabled = i <= 0; $('#viewer-prox').disabled = i >= n - 1;
  }
  function abrirViewer(grupo, i = 0) {
    if (typeof grupo === 'string') grupo = [{ src: grupo, alt: i }], i = 0;
    navegar({ ...(history.state?.app ? history.state : estadoNav()), viewer: { grupo, i } });
    mostrarViewer(grupo, i);
  }
  function fecharViewer() { if (history.state?.viewer) history.back(); else mostrarViewer(null); }

  // ---------- Eventos globais ----------
  $('#btn-atualizar').onclick = () => carregar();
  document.querySelectorAll('.aba').forEach(a => a.onclick = () => {
    if (a.dataset.aba === estado.aba) return;
    trocarAba(a.dataset.aba);
    navegar(estadoNav());
  });
  const menu = $('#menu');
  $('#btn-menu').onclick = (e) => { e.stopPropagation(); menu.hidden = !menu.hidden; $('#btn-menu').setAttribute('aria-expanded', String(!menu.hidden)); };
  document.addEventListener('click', (e) => { if (!menu.contains(e.target)) menu.hidden = true; });
  $('#menu-notif').onclick = () => { menu.hidden = true; ativarNotificacoes(); };
  $('#menu-cliente').onclick = () => { menu.hidden = true; abrirClientes(); };
  $('#menu-senha').onclick = () => { menu.hidden = true; if (demo) return toast('Na demonstração não há senha'); abrirSetup('', 'alterar', { nome: cfg.nome }); };
  $('#menu-trocar').onclick = () => { menu.hidden = true; if (demo) return; salvarCfg({ api: cfg.api, cliente: cfg.cliente }); abrirSetup(); };
  $('#menu-sair').onclick = () => { menu.hidden = true; sair(); };
  $('#btn-notif').onclick = ativarNotificacoes;
  $('#btn-fechar-banner').onclick = () => { localStorage.setItem('aprov.banner', 'fechado'); $('#banner-notif').hidden = true; };
  $('#btn-sair-demo').onclick = () => { location.search = ''; };
  $('#viewer-fechar').onclick = fecharViewer;
  $('#viewer-ant').onclick = () => irParaSlideViewer(slideAtualViewer() - 1);
  $('#viewer-prox').onclick = () => irParaSlideViewer(slideAtualViewer() + 1);
  let tViewer;
  $('#viewer-trilho').addEventListener('scroll', () => {
    clearTimeout(tViewer);
    tViewer = setTimeout(() => {
      const i = slideAtualViewer(); atualizarContViewer(i);
      // Guarda em qual arte parou (voltar/avançar reabre nela), sem criar passos novos no histórico.
      if (history.state?.viewer && history.state.viewer.i !== i) history.replaceState({ ...history.state, viewer: { ...history.state.viewer, i } }, '');
    }, 120);
  }, { passive: true });
  document.addEventListener('keydown', (e) => {
    if ($('#viewer').hidden) return;
    if (e.key === 'ArrowRight') irParaSlideViewer(slideAtualViewer() + 1);
    if (e.key === 'ArrowLeft') irParaSlideViewer(slideAtualViewer() - 1);
  });
  $('#viewer').onclick = (e) => { if (e.target.id === 'viewer') fecharViewer(); };
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { fecharViewer(); menu.hidden = true; } });
  document.addEventListener('visibilitychange', () => { if (!document.hidden && $('#tela-app').hidden === false) carregar({ silencioso: true }); });
  setInterval(() => { if (!document.hidden && $('#tela-app').hidden === false) carregar({ silencioso: true }); }, 120000);

  // ---------- Service worker ----------
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').then(async (reg) => {
      await navigator.serviceWorker.ready;
      if (cfg.api && !demo) navigator.serviceWorker.controller?.postMessage({ tipo: 'config', cfg });
      if ('periodicSync' in reg) {
        try {
          const st = await navigator.permissions.query({ name: 'periodic-background-sync' });
          if (st.state === 'granted') await reg.periodicSync.register('pendencias', { minInterval: 30 * 60 * 1000 });
        } catch { /* não suportado */ }
      }
    }).catch(() => {});
  }

  // ---------- Demonstração ----------
  const Demo = (() => {
    const arte = (txt, cor1, cor2, w = 1080, h = 1440) => 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${cor1}"/><stop offset="1" stop-color="${cor2}"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#g)"/><circle cx="${w * .72}" cy="${h * .3}" r="${w * .22}" fill="#fff" opacity=".18"/><text x="80" y="${h - 220}" font-family="Georgia,serif" font-size="92" fill="#fff">${txt}</text><text x="80" y="${h - 120}" font-family="Arial" font-size="40" fill="#fff" opacity=".8">Prévia de demonstração</text></svg>`);
    let pecas = [
      { id: 'd1', pasta: '2026-12-16_feed_advento', cliente: 'Cliente Exemplo', tipo: 'feed', titulo: '#1 Preparar o coração no Advento', agendado: '16/12/2026 (ter), 19h', sugestao: '2026-12-16T22:00:00.000Z', canvas: 'https://claude.ai/',
        legenda: 'O Advento é tempo de arrumar a casa por dentro. ✨\n\nQue tal separar 5 minutos hoje para silenciar e preparar o coração?\n\nConta pra gente nos comentários: o que você quer entregar neste Natal?\n\n#advento #natal #fé',
        atencao: ['O jovem usa o cordão com a cruz virado para as costas. Vocês aceitam ou pedem nova foto?'],
        imagens: [{ id: 'a', papel: 'feed', url: arte('Preparar o coração', '#F49234', '#7A3B12') }, { id: 'b', papel: 'stories', url: arte('Preparar o coração', '#F49234', '#7A3B12', 1080, 1920) }] },
      { id: 'd2', pasta: '2026-12-19_carrossel_momentos', cliente: 'Cliente Exemplo', tipo: 'carrossel', titulo: '#6 2026 em momentos', agendado: '19/12/2026 (sáb), 11h',
        legenda: 'Cada encontro deste ano teve um nome, um rosto e uma história. Arrasta para o lado e relembra com a gente. 🙌', atencao: [],
        imagens: [1, 2, 3, 4, 5].map(i => ({ id: 'c' + i, papel: 'feed', url: arte(`Card ${i}`, ['#2F5D50', '#3B4C7A', '#7A3B5E', '#8C6B1F', '#1F5E7A'][i - 1], '#111') })) },
      { id: 'd3', pasta: '2026-12-21_feed_natal', cliente: 'Outro Cliente', tipo: 'feed', titulo: '#3 O Natal começa quando a gente serve', agendado: '21/12/2026 (seg), 19h', anteriores: [{ quando: '15/12/2026 12:29', aprovador: 'Isaac', decisao: 'ALTERAÇÕES SOLICITADAS', consideracoes: 'Deixar a frase maior e trocar a foto.' }],
        legenda: 'Servir é o jeito mais bonito de esperar. Feliz Natal! 🎄', atencao: [],
        imagens: [{ id: 'e', papel: 'feed', url: arte('Servir', '#B23A3A', '#3A1010') }, { id: 'f', papel: 'stories', url: arte('Servir', '#B23A3A', '#3A1010', 1080, 1920) }] },
      { id: 'd4', pasta: '2026-12-23_reels_bastidores', cliente: 'Cliente Exemplo', tipo: 'reels', titulo: 'bastidores', manual: true, agendado: '',
        legenda: 'Vídeo colocado direto na pasta.', atencao: [],
        imagens: [{ id: 'v1', papel: 'feed', video: true, w: 1080, h: 1920, tamanho: 99e6, url: arte('Reels', '#3B4C7A', '#111', 1080, 1920) }] }
    ];
    const hist = [], ags = [], todas = {};
    const espera = (ms) => new Promise(r => setTimeout(r, ms));
    return {
      async api(action, params = {}) {
        await espera(350);
        if (action === 'peca') {
          const p = todas[params.id]; if (!p) throw new Error('Peça não encontrada');
          const a = ags.find(x => x.pecaId === params.id && /AGENDADO|ERRO/.test(x.status));
          const h = hist.find(x => x.pecaId === params.id);
          return { ...p, id: params.id, status: h ? h.decisao + ' por Isaac' : '', agendamento: a ? { publicarEm: a.publicarEm, comStories: false, status: a.status } : null, publicada: false };
        }
        if (action === 'pendentes') return { count: pecas.length, pecas };
        if (action === 'historico') return { itens: hist };
        if (action === 'agendamentos') return { itens: ags, instagramConectado: true, feedModo: 'recortar' };
        return { ok: true };
      },
      async post(b) {
        await espera(600);
        if (b.action === 'curtir') { const p = pecas.find(x => x.id === b.pecaId) || {}; const l = (p.curtidas || []).filter(n => n !== b.aprovador); if (b.curtiu) l.push(b.aprovador); p.curtidas = l; return { curtidas: l }; }
        if (b.action === 'publicar-agora') { const a = ags.find(x => x.pecaId === b.pecaId && x.status !== 'CANCELADO'); if (a) { a.publicarEm = new Date().toISOString(); a.status = 'PUBLICANDO'; } return { disparado: true }; }
        if (b.action === 'gerar-legenda') { await espera(900); return { legenda: 'Sugestão de teste da IA' + (b.instrucao ? ' (' + b.instrucao + ')' : '') + '.\n\nNo silêncio do Advento, Deus prepara o coração de quem espera.' }; }
        if (b.action === 'cancelar-agendamento') { ags.find(a => a.id === b.id).status = 'CANCELADO'; return { ok: true }; }
        if (b.action === 'agendar') {
          const a = ags.find(x => x.pecaId === b.pecaId && x.status !== 'CANCELADO');
          if (a) { a.publicarEm = b.publicarEm; a.status = 'AGENDADO'; }
          else { const h = hist.find(x => x.link?.includes(b.pecaId)); ags.unshift({ id: 'g' + Date.now(), pecaId: b.pecaId, cliente: h?.cliente || '', titulo: h?.titulo || '', publicarEm: b.publicarEm, status: 'AGENDADO', por: 'Isaac' }); }
          return { ok: true };
        }
        const pid = b.reabrir ? b.pecaId : b.pecaId + '0000000000';
        const p = b.reabrir ? todas[pid] : pecas.find(x => x.id === b.pecaId);
        pecas = pecas.filter(x => x.id !== b.pecaId);
        if (!b.reabrir) todas[pid] = p;
        if (b.legenda != null) p.legenda = b.legenda;
        hist.unshift({ quando: new Date().toISOString(), cliente: p.cliente, titulo: p.titulo, pasta: p.pasta, pecaId: pid, capa: p.imagens[0], decisao: b.decisao === 'PUBLICADO_FORA' ? 'PUBLICADO FORA DO APP' : ROTULO[b.decisao].toUpperCase(), consideracoes: b.consideracoes, aprovador: 'Isaac', processado: '', link: 'https://drive.google.com/drive/folders/' + pid });
        if (b.reabrir) ags.filter(a => a.pecaId === pid && /AGENDADO|ERRO/.test(a.status)).forEach(a => { a.status = 'CANCELADO'; });
        if (b.publicarEm) ags.unshift({ id: 'g' + Date.now(), pecaId: pid, cliente: p.cliente, titulo: p.titulo, publicarEm: b.publicarEm, status: 'AGENDADO', por: 'Isaac', capa: p.imagens[0] });
        return { ok: true };
      }
    };
  })();

  iniciar();
})();
