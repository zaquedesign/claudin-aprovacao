/* Claudin · Aprovações — app (PWA) */
(() => {
  'use strict';
  const CHAVE = 'aprov.config';
  const PADRAO_NOMES = ['Isaac', 'André'];
  const ROTULO = { APROVADO: 'Aprovado', ALTERACOES: 'Alterações', NAO_APROVADO: 'Não aprovado' };
  const TIPO = { feed: 'Post', carrossel: 'Carrossel', stories: 'Stories', reels: 'Reels' };
  const $ = (s, el = document) => el.querySelector(s);

  let cfg = carregarCfg();
  let demo = new URLSearchParams(location.search).has('demo');
  let estado = { aba: 'pendentes', filtro: '', pecas: [], historico: null, agendamentos: null, carregando: false };

  // ---------- Config ----------
  function carregarCfg() {
    try { return JSON.parse(localStorage.getItem(CHAVE)) || {}; } catch { return {}; }
  }
  function salvarCfg(c) {
    cfg = c;
    localStorage.setItem(CHAVE, JSON.stringify(c));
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
    if (!j.ok) throw new Error(j.erro || 'Erro no servidor');
    return j.data;
  }
  async function apiPost(body) {
    if (demo) return Demo.post(body);
    const r = await fetch(cfg.api, {
      method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ token: cfg.token, ...body })
    });
    const j = await r.json();
    if (!j.ok) throw new Error(j.erro || 'Erro no servidor');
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
      salvarCfg({ ...doHash, nome: doHash.nome || cfg.nome || '' });
      history.replaceState(null, '', location.pathname + location.search);
    }
    if (demo || (cfg.api && cfg.token && cfg.nome)) abrirApp();
    else abrirSetup();
  }

  function abrirSetup() {
    $('#tela-app').hidden = true;
    $('#tela-setup').hidden = false;
    const temLink = cfg.api && cfg.token;
    $('#setup-link').hidden = !!temLink;
    const box = $('#escolha-nome');
    box.innerHTML = '';
    let escolhido = cfg.nome || '';
    for (const n of PADRAO_NOMES) {
      const b = document.createElement('button');
      b.type = 'button'; b.textContent = n; b.setAttribute('aria-pressed', String(n === escolhido));
      b.onclick = () => {
        escolhido = n;
        box.querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
        validar();
      };
      box.append(b);
    }
    const campo = $('#campo-link');
    const validar = () => { $('#btn-entrar').disabled = !(escolhido && (temLink || lerLink(campo.value.trim()))); };
    campo.oninput = validar;
    validar();
    $('#btn-entrar').onclick = async () => {
      const base = temLink ? cfg : lerLink(campo.value.trim());
      if (!base) { $('#setup-erro').textContent = 'Esse link não parece o link de acesso. Peça um novo ao Zaquê.'; return; }
      salvarCfg({ ...base, nome: escolhido });
      $('#btn-entrar').disabled = true; $('#btn-entrar').textContent = 'Conectando…';
      try { await api('ping'); abrirApp(); }
      catch (e) { $('#setup-erro').textContent = 'Não consegui conectar: ' + e.message; }
      finally { $('#btn-entrar').textContent = 'Entrar'; validar(); }
    };
    $('#btn-demo').onclick = () => { location.search = '?demo'; };
  }

  function abrirApp() {
    $('#tela-setup').hidden = true;
    $('#tela-app').hidden = false;
    $('#banner-demo').hidden = !demo;
    const nome = demo ? 'Isaac' : cfg.nome;
    $('#btn-menu').textContent = (nome || '?').slice(0, 1).toUpperCase();
    $('#menu-quem').textContent = demo ? 'Demonstração' : `Você está como ${nome}`;
    mostrarBannerNotif();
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
      atualizarBadge(d.count);
      if (estado.aba === 'respondidas') { estado.historico = null; estado.agendamentos = null; }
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
    const n = estado.pecas.length;
    $('#contador-aba').textContent = n;
    $('#contador-aba').dataset.zero = String(n === 0);
    $('#resumo').textContent = n === 0 ? 'Tudo em dia' : n === 1 ? '1 publicação aguardando você' : `${n} publicações aguardando você`;
    renderFiltros();
    if (estado.aba === 'respondidas') return renderHistorico();

    const lista = $('#lista');
    lista.innerHTML = '';
    const visiveis = estado.pecas.filter(p => !estado.filtro || p.cliente === estado.filtro);
    if (!visiveis.length) {
      lista.innerHTML = '<div class="vazio"><div class="grande">🎉</div><h2>Tudo em dia</h2><p>Nenhuma publicação aguardando aprovação. Quando o Claudin entregar novas peças, elas aparecem aqui.</p></div>';
      return;
    }
    for (const p of visiveis) lista.append(montarCard(p));
  }

  function renderFiltros() {
    const clientes = [...new Set(estado.pecas.map(p => p.cliente))];
    const box = $('#filtros');
    box.hidden = clientes.length < 2 || estado.aba !== 'pendentes';
    if (box.hidden) { estado.filtro = ''; return; }
    box.innerHTML = '';
    for (const c of ['', ...clientes]) {
      const b = document.createElement('button');
      b.className = 'chip';
      const qtd = c ? estado.pecas.filter(p => p.cliente === c).length : estado.pecas.length;
      b.textContent = `${c || 'Todos'} (${qtd})`;
      b.setAttribute('aria-pressed', String(estado.filtro === c));
      b.onclick = () => { estado.filtro = c; render(); };
      box.append(b);
    }
  }

  // ---------- Card de publicação ----------
  function montarCard(p) {
    const el = $('#tpl-card').content.firstElementChild.cloneNode(true);
    el.dataset.id = p.id;
    $('.tag', el).textContent = TIPO[p.tipo] || p.tipo || 'Post';
    $('.card__cliente', el).textContent = p.cliente;
    $('.card__data', el).textContent = p.agendado ? 'Publicar em ' + p.agendado.replace(/\s*\(calend[^)]*\)\s*$/i, '') : '';
    if (!p.agendado) $('.card__data', el).hidden = true;
    $('.card__titulo', el).textContent = p.titulo.replace(/^#\d+\s*/, '');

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
        b.textContent = f === 'feed' ? (grupos.feed.length > 1 ? `Carrossel · ${grupos.feed.length}` : 'Feed') : 'Stories';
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
    const completa = p.legenda.trim() || '(sem legenda)';
    const linhas = completa.split('\n');
    let curta = linhas.slice(0, 2).join('\n');
    if (curta.length > 125) curta = curta.slice(0, 125).replace(/\s+\S*$/, '');
    if (curta.length < completa.length) {
      alvo.textContent = curta.trimEnd() + '… ';
      btnMais.hidden = false;
      alvo.after(btnMais);
      btnMais.onclick = () => { alvo.textContent = completa; btnMais.remove(); };
    } else alvo.textContent = completa;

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
    try { const r = JSON.parse(sessionStorage.getItem(rascunho)); if (r) { txt.value = r.t || ''; if (r.d) form.d.value = r.d; } } catch {}
    // Agendamento (só quando aprova)
    const agenda = $('.agenda', form), liga = form.agendar, quando = form.quando, nota = $('.agenda__nota', form);
    quando.min = paraInputLocal(new Date(Date.now() + 15 * 60000).toISOString());
    quando.value = p.sugestao && new Date(p.sugestao) > new Date(Date.now() + 15 * 60000) ? paraInputLocal(p.sugestao) : '';
    const temFeed = p.imagens.some(i => i.papel !== 'stories'), temStories = p.imagens.some(i => i.papel === 'stories');
    const notaBase = [temFeed ? 'Feed' + (p.imagens.filter(i => i.papel !== 'stories').length > 1 ? ' (carrossel)' : '') + ' com a legenda' : '',
      temStories ? 'stories' : ''].filter(Boolean).join(' + ') + ' no mesmo horário.';
    liga.onchange = () => { quando.disabled = !liga.checked; atualizar(); };

    const atualizar = () => {
      const d = form.d.value;
      agenda.hidden = d !== 'APROVADO';
      nota.textContent = notaBase + (temFeed && el.querySelector('.slide--alto') ? ' No feed, o Instagram só aceita até 4:5: as faixas escuras na arte saem cortadas.' : '');
      el.classList.toggle('recorte', d === 'APROVADO' && liga.checked);
      const exige = d && d !== 'APROVADO';
      $('.consid__rotulo', form).innerHTML = exige
        ? (d === 'ALTERACOES' ? 'O que precisa mudar? <em>(obrigatório)</em>' : 'Por que não foi aprovado? <em>(obrigatório)</em>')
        : 'Considerações <em>(opcional)</em>';
      txt.placeholder = exige ? 'Ex.: trocar a foto do card 2, a legenda está longa…' : 'Escreva aqui o que achou ou um recado para o time.';
      const semData = d === 'APROVADO' && liga.checked && !quando.value;
      const ok = d && (!exige || txt.value.trim().length > 2) && !semData;
      btn.disabled = !ok;
      btn.dataset.d = d || '';
      btn.textContent = !d ? 'Escolha uma opção' : semData ? 'Escolha a data da publicação'
        : (ok ? (d === 'APROVADO' && liga.checked ? 'Aprovar e agendar' : `Enviar: ${ROTULO[d]}`) : 'Escreva as considerações');
      sessionStorage.setItem(rascunho, JSON.stringify({ d, t: txt.value }));
    };
    form.addEventListener('change', atualizar);
    txt.addEventListener('input', atualizar);
    quando.addEventListener('input', atualizar);
    atualizar();

    form.onsubmit = async (ev) => {
      ev.preventDefault();
      if (btn.disabled) return;
      const d = form.d.value;
      btn.disabled = true; btn.textContent = 'Enviando…'; err.textContent = '';
      try {
        const publicarEm = d === 'APROVADO' && liga.checked && quando.value ? new Date(quando.value).toISOString() : '';
        await apiPost({ action: 'responder', pecaId: p.id, decisao: d, consideracoes: txt.value.trim(), aprovador: demo ? 'Isaac' : cfg.nome, publicarEm });
        estado.agendamentos = null;
        sessionStorage.removeItem(rascunho);
        estado.historico = null;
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
    imgs.forEach((im, i) => {
      const s = document.createElement('div');
      s.className = 'slide' + (formato === 'stories' ? ' slide--stories' : '');
      const img = document.createElement('img');
      img.loading = i === 0 ? 'eager' : 'lazy';
      img.decoding = 'async';
      img.alt = `${formato === 'stories' ? 'Stories' : 'Arte'} ${imgs.length > 1 ? i + 1 + ' de ' + imgs.length : ''}`.trim();
      carregarImagem(img, im);
      img.addEventListener('load', () => s.classList.toggle('slide--alto', formato !== 'stories' && img.naturalHeight / img.naturalWidth > 1.26));
      img.onclick = () => abrirViewer(img.src, img.alt);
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

  // ---------- Respondidas ----------
  async function renderHistorico() {
    const lista = $('#lista');
    if (!estado.historico || !estado.agendamentos) {
      lista.innerHTML = '<div class="esqueleto" style="height:120px"></div><div class="esqueleto" style="height:120px"></div>';
      try {
        const [h, a] = await Promise.all([api('historico', { limite: 40 }), api('agendamentos', { limite: 60 })]);
        estado.historico = h.itens; estado.agendamentos = a;
      } catch (e) { lista.innerHTML = `<div class="vazio"><h2>Não consegui carregar</h2><p>${esc(e.message)}</p></div>`; return; }
    }
    if (estado.aba !== 'respondidas') return;
    if (!estado.historico.length) {
      lista.innerHTML = '<div class="vazio"><div class="grande">🗂️</div><h2>Nada respondido ainda</h2><p>As respostas enviadas por aqui aparecem nesta aba.</p></div>';
      return;
    }
    const ags = estado.agendamentos.itens || [];
    const ativos = ags.filter(a => /AGENDADO|PUBLICANDO|ERRO|PARCIAL/.test(a.status));
    const feitos = ags.filter(a => a.status === 'PUBLICADO').slice(0, 5);
    const comAgenda = new Set(ags.filter(a => a.status !== 'CANCELADO').map(a => a.pecaId));
    const htmlAg = (ativos.length || feitos.length) ? `<h3 class="secao">Publicações agendadas</h3>
      ${estado.agendamentos.instagramConectado ? '' : '<p class="aviso-ig">O Instagram ainda não foi conectado. As publicações ficam agendadas e só saem depois da conexão.</p>'}
      ${[...ativos.sort((x, y) => x.publicarEm < y.publicarEm ? -1 : 1), ...feitos].map(cardAgendamento).join('')}` : '';
    lista.innerHTML = htmlAg + '<h3 class="secao">Respostas</h3>' + estado.historico.map(r => {
      const cls = /^APROVADO/.test(r.decisao) ? 'ok' : /ALTERA/.test(r.decisao) ? 'alt' : 'nao';
      const quando = new Date(r.quando);
      const q = isNaN(quando) ? r.quando : quando.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
      return `<article class="resp">
        <div class="resp__topo"><span>${esc(r.cliente)} · ${esc(q)} · ${esc(r.aprovador)}</span><span class="estado estado--${cls}">${esc(r.decisao)}</span></div>
        <p class="resp__titulo">${esc(String(r.titulo || r.pasta).replace(/^#\d+\s*/, ''))}</p>
        ${r.consideracoes ? `<p class="resp__consid">“${esc(r.consideracoes)}”</p>` : ''}
        <p class="resp__claudin">${r.processado ? '✓ Claudin: ' + esc(r.processado) : '⏳ Aguardando o Claudin dar sequência'}</p>
        ${/^APROVADO/.test(r.decisao) && pecaDoLink(r.link) && !comAgenda.has(pecaDoLink(r.link))
          ? `<div class="ag__acoes"><input type="datetime-local" step="300" data-peca="${esc(pecaDoLink(r.link))}"><button class="btn btn--small" data-acao="agendar" data-peca="${esc(pecaDoLink(r.link))}">Agendar publicação</button></div>` : ''}
      </article>`;
    }).join('');
    ligarAcoesAgendamento(lista);
  }

  const ROT_AG = { AGENDADO: ['Agendado', 'agendado'], PUBLICANDO: ['Publicando…', 'agendado'], PUBLICADO: ['Publicado', 'publicado'],
    ERRO: ['Não publicou', 'erro'], PARCIAL: ['Publicou em parte', 'erro'] };
  function cardAgendamento(a) {
    const [rot, cls] = ROT_AG[a.status] || [a.status, 'agendado'];
    const editavel = /AGENDADO|ERRO/.test(a.status);
    return `<article class="ag">
      <div class="ag__topo"><span>${esc(a.cliente)} · agendado por ${esc(a.por)}</span><span class="estado estado--${cls}">${esc(rot)}</span></div>
      <p class="ag__titulo">${esc(String(a.titulo || a.pasta).replace(/^#\d+\s*/, ''))}</p>
      <p class="ag__quando">📅 ${esc(dataLonga(a.publicarEm))}</p>
      ${a.resultado ? `<p class="ag__res">${esc(a.resultado)}</p>` : ''}
      ${a.link ? `<p class="ag__res"><a href="${esc(a.link)}" target="_blank" rel="noopener">Ver no Instagram</a></p>` : ''}
      ${editavel ? `<div class="ag__acoes">
        <input type="datetime-local" step="300" value="${esc(paraInputLocal(a.publicarEm))}" data-peca="${esc(a.pecaId)}">
        <button class="btn btn--small" data-acao="agendar" data-peca="${esc(a.pecaId)}">Mudar horário</button>
        <button class="btn btn--small btn--ghost" data-acao="cancelar" data-id="${esc(a.id)}">Cancelar</button></div>` : ''}
    </article>`;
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
  function abrirViewer(src, alt) {
    $('#viewer-img').src = src; $('#viewer-img').alt = alt; $('#viewer').hidden = false; $('#viewer-fechar').focus();
  }
  function fecharViewer() { $('#viewer').hidden = true; $('#viewer-img').src = ''; }

  // ---------- Eventos globais ----------
  $('#btn-atualizar').onclick = () => carregar();
  document.querySelectorAll('.aba').forEach(a => a.onclick = () => {
    estado.aba = a.dataset.aba;
    document.querySelectorAll('.aba').forEach(x => x.setAttribute('aria-selected', String(x === a)));
    if (estado.aba === 'respondidas') estado.historico = null;
    render();
  });
  const menu = $('#menu');
  $('#btn-menu').onclick = (e) => { e.stopPropagation(); menu.hidden = !menu.hidden; $('#btn-menu').setAttribute('aria-expanded', String(!menu.hidden)); };
  document.addEventListener('click', (e) => { if (!menu.contains(e.target)) menu.hidden = true; });
  $('#menu-notif').onclick = () => { menu.hidden = true; ativarNotificacoes(); };
  $('#menu-trocar').onclick = () => { menu.hidden = true; if (demo) return; salvarCfg({ ...cfg, nome: '' }); abrirSetup(); };
  $('#menu-sair').onclick = () => { menu.hidden = true; if (demo) { location.search = ''; return; } localStorage.removeItem(CHAVE); cfg = {}; atualizarBadge(0); abrirSetup(); };
  $('#btn-notif').onclick = ativarNotificacoes;
  $('#btn-fechar-banner').onclick = () => { localStorage.setItem('aprov.banner', 'fechado'); $('#banner-notif').hidden = true; };
  $('#btn-sair-demo').onclick = () => { location.search = ''; };
  $('#viewer-fechar').onclick = fecharViewer;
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
        imagens: [{ id: 'e', papel: 'feed', url: arte('Servir', '#B23A3A', '#3A1010') }, { id: 'f', papel: 'stories', url: arte('Servir', '#B23A3A', '#3A1010', 1080, 1920) }] }
    ];
    const hist = [], ags = [];
    const espera = (ms) => new Promise(r => setTimeout(r, ms));
    return {
      async api(action) {
        await espera(350);
        if (action === 'pendentes') return { count: pecas.length, pecas };
        if (action === 'historico') return { itens: hist };
        if (action === 'agendamentos') return { itens: ags, instagramConectado: true, feedModo: 'recortar' };
        return { ok: true };
      },
      async post(b) {
        await espera(600);
        if (b.action === 'cancelar-agendamento') { ags.find(a => a.id === b.id).status = 'CANCELADO'; return { ok: true }; }
        if (b.action === 'agendar') {
          const a = ags.find(x => x.pecaId === b.pecaId && x.status !== 'CANCELADO');
          if (a) { a.publicarEm = b.publicarEm; a.status = 'AGENDADO'; }
          else { const h = hist.find(x => x.link?.includes(b.pecaId)); ags.unshift({ id: 'g' + Date.now(), pecaId: b.pecaId, cliente: h?.cliente || '', titulo: h?.titulo || '', publicarEm: b.publicarEm, status: 'AGENDADO', por: 'Isaac' }); }
          return { ok: true };
        }
        const p = pecas.find(x => x.id === b.pecaId);
        pecas = pecas.filter(x => x.id !== b.pecaId);
        hist.unshift({ quando: new Date().toISOString(), cliente: p.cliente, titulo: p.titulo, decisao: ROTULO[b.decisao].toUpperCase(), consideracoes: b.consideracoes, aprovador: 'Isaac', processado: '', link: 'https://drive.google.com/drive/folders/' + p.id + '0000000000' });
        if (b.publicarEm) ags.unshift({ id: 'g' + Date.now(), pecaId: p.id + '0000000000', cliente: p.cliente, titulo: p.titulo, publicarEm: b.publicarEm, status: 'AGENDADO', por: 'Isaac' });
        return { ok: true };
      }
    };
  })();

  iniciar();
})();
