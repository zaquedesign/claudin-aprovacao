/**
 * Claudin · Aprovações — backend (Google Apps Script)
 * Lê as peças em HUB IA/CLIENTES/<cliente>/<AAAA-MM>/<AAAA-MM-DD_tipo_tema>/
 * (PUBLICAR.md, legenda.txt, alt-text.txt, 01.png, 01-stories.png, 02.png…)
 * e grava as respostas no PUBLICAR.md da peça + na planilha "Aprovações (app)".
 *
 * Implantar: Implantar > Nova implantação > App da Web
 *   Executar como: Eu · Quem pode acessar: Qualquer pessoa
 * Depois rode a função configurar() uma vez (Executar) e copie os links do registro.
 */

var CONFIG = {
  HUB_IA_ID: '1ZfTSQm0NBnzvz7Uut4eVmOH74xVEFYvh', // pasta "HUB IA"
  PASTA_CLIENTES: 'CLIENTES',
  IGNORAR: ['REMAKE', '_CALENDARIO', 'APROVACOES', '_APROVACOES'],
  APROVADORES: ['Isaac', 'André'],
  PLANILHA_NOME: 'Aprovações (app)',
  CACHE_SEG: 900,
  FUSO: 'America/Sao_Paulo',
  // @ do Instagram de cada cliente (para a prévia). Nome = nome da pasta do cliente.
  HANDLES: { 'Vem Pra Tenda Brasil': 'vempratendabrasil' }
};

var DECISOES = {
  APROVADO: 'APROVADO',
  NAO_APROVADO: 'NÃO APROVADO',
  ALTERACOES: 'ALTERAÇÕES SOLICITADAS'
};

// ---------- HTTP ----------
function doGet(e) {
  return responder_(function () {
    var p = e.parameter || {};
    checarToken_(p.token);
    switch (p.action) {
      case 'pendentes': return listarPendentes_();
      case 'contagem': return { count: listarPendentes_().count };
      case 'historico': return historico_(Number(p.limite) || 30);
      case 'imagem': return imagemBase64_(p.id);
      case 'push-estado': return pushEstado_();
      case 'ping': return { ok: true, aprovadores: CONFIG.APROVADORES,
        vapidPublica: PropertiesService.getScriptProperties().getProperty('VAPID_PUB') || '' };
      default: throw new Error('Ação desconhecida');
    }
  });
}

function doPost(e) {
  return responder_(function () {
    var body = JSON.parse(e.postData.contents || '{}');
    checarToken_(body.token);
    switch (body.action) {
      case 'responder': return registrarResposta_(body);
      case 'inscrever': return salvarInscricaoPush_(body);
      case 'desinscrever': return removerInscricoes_(body);
      case 'vapid-salvar': return salvarVapid_(body);
      default: throw new Error('Ação desconhecida');
    }
  });
}

function responder_(fn) {
  var out;
  try { out = { ok: true, data: fn() }; }
  catch (err) { out = { ok: false, erro: String(err.message || err) }; }
  return ContentService.createTextOutput(JSON.stringify(out))
    .setMimeType(ContentService.MimeType.JSON);
}

function checarToken_(t) {
  var certo = PropertiesService.getScriptProperties().getProperty('TOKEN');
  if (!certo) throw new Error('Backend não configurado: rode configurar()');
  if (t !== certo) throw new Error('Acesso negado');
}

// ---------- Leitura ----------
function pastaClientes_() {
  var it = DriveApp.getFolderById(CONFIG.HUB_IA_ID).getFoldersByName(CONFIG.PASTA_CLIENTES);
  if (!it.hasNext()) throw new Error('Pasta CLIENTES não encontrada em HUB IA');
  return it.next();
}

// Sobe este número quando mudar os campos das peças (invalida o cache antigo).
var FORMATO_CACHE = 4;

function listarPendentes_(forcar) {
  if (!forcar) {
    var hit = lerCache_();
    if (hit && hit.v === FORMATO_CACHE && !mudouDesde_(hit.geradoEm)) return hit;
  }
  var out = coletar_();
  out.v = FORMATO_CACHE;
  gravarCache_(out);
  return out;
}

// Leitura rápida: poucas consultas à API do Drive + download paralelo dos textos.
function coletar_() {
  var PASTA = "mimeType = 'application/vnd.google-apps.folder' and trashed = false";
  var clientes = listar_("'" + pastaClientes_().getId() + "' in parents and " + PASTA, 'id,name')
    .filter(function (c) { return CONFIG.IGNORAR.indexOf(c.name) < 0; });
  var nomeCliente = {};
  clientes.forEach(function (c) { nomeCliente[c.id] = c.name; });

  // Foto de perfil de cada cliente: arquivo "perfil.png" (ou .jpg) na pasta raiz do cliente no Drive.
  var perfis = {};
  emLotes_(clientes.map(function (c) { return c.id; }), function (q) {
    return listar_('(' + q + ") and name contains 'perfil' and mimeType contains 'image/' and trashed = false",
      'id,name,parents,thumbnailLink');
  }).forEach(function (f) {
    if (/^perfil\.(png|jpe?g|webp)$/i.test(f.name)) {
      perfis[nomeCliente[f.parents[0]]] = { id: f.id, url: f.thumbnailLink ? f.thumbnailLink.replace(/=s\d+$/, '=s200') : '' };
    }
  });

  var meses = emLotes_(clientes.map(function (c) { return c.id; }), function (q) {
    return listar_('(' + q + ') and ' + PASTA, 'id,name,parents');
  }).filter(function (m) { return /^\d{4}-\d{2}$/.test(m.name); });
  var clienteDoMes = {}, raizDoMes = {};
  meses.forEach(function (m) { clienteDoMes[m.id] = nomeCliente[m.parents[0]]; raizDoMes[m.id] = m.parents[0]; });

  var pastas = emLotes_(meses.map(function (m) { return m.id; }), function (q) {
    return listar_('(' + q + ') and ' + PASTA, 'id,name,parents,webViewLink');
  });
  var arquivos = emLotes_(pastas.map(function (p) { return p.id; }), function (q) {
    return listar_('(' + q + ") and trashed = false and mimeType != 'application/vnd.google-apps.folder'",
      'id,name,parents,mimeType,thumbnailLink,createdTime');
  });
  var porPasta = {};
  arquivos.forEach(function (f) { (porPasta[f.parents[0]] = porPasta[f.parents[0]] || []).push(f); });

  // Baixa todos os PUBLICAR.md em paralelo
  var comPublicar = pastas.filter(function (p) { return achar_(porPasta[p.id], 'PUBLICAR.md'); });
  var mds = baixarTextos_(comPublicar.map(function (p) { return achar_(porPasta[p.id], 'PUBLICAR.md').id; }));
  var pendentes = [];
  comPublicar.forEach(function (p, i) {
    if (/AGUARDANDO/i.test(campo_(mds[i], 'Status'))) pendentes.push({ pasta: p, md: mds[i] });
  });

  // Legendas e alt-text só das pendentes
  var ids = [];
  pendentes.forEach(function (x) {
    var fs = porPasta[x.pasta.id];
    ids.push((achar_(fs, 'legenda.txt') || {}).id, (achar_(fs, 'alt-text.txt') || {}).id);
  });
  var textos = baixarTextos_(ids);

  var pecas = pendentes.map(function (x, i) {
    var p = x.pasta, md = x.md, cliente = clienteDoMes[p.parents[0]] || '';
    var m = p.name.match(/^(\d{4}-\d{2}-\d{2})_([^_]+)_(.+)$/) || [];
    var imgs = semDuplicatas_((porPasta[p.id] || []).filter(function (f) { return /^image\//.test(f.mimeType); }),
      p, raizDoMes[p.parents[0]])
      .sort(function (a, b) { return a.name < b.name ? -1 : 1; });
    return {
      id: p.id, pasta: p.name, cliente: cliente, handle: CONFIG.HANDLES[cliente] || '',
      tipo: m[2] || '', dataPasta: m[1] || '', perfil: perfis[cliente] || null,
      titulo: (md.match(/^#\s*PUBLICAR\s*[—-]\s*(.+)$/m) || [])[1] || p.name,
      modelo: (campo_(md, 'Peça').match(/modelo\s+(M\d+)/i) || [])[1] || '',
      agendado: limpar_(campo_(md, 'Data/horário')),
      canvas: (campo_(md, 'Canvas editável').match(/https:\/\/claude\.ai\/\S+/) || [])[0] || '',
      status: limpar_(campo_(md, 'Status')),
      legenda: textos[2 * i] || '', altText: textos[2 * i + 1] || '',
      atencao: pontosDeAtencao_(md),
      anteriores: respostasAnteriores_(md),
      imagens: imgs.map(function (f) {
        return { id: f.id, nome: f.name, papel: /stories/i.test(f.name) ? 'stories' : 'feed',
          url: f.thumbnailLink ? f.thumbnailLink.replace(/=s\d+$/, '=s1600') : '' };
      }),
      link: p.webViewLink
    };
  });
  pecas.sort(function (a, b) { return a.pasta < b.pasta ? -1 : 1; });
  return { count: pecas.length, pecas: pecas, geradoEm: new Date().toISOString() };
}

// Arte reexportada do Claude Design chega como um arquivo NOVO com o mesmo nome (ex.: 01.png).
// Fica a mais nova; as antigas vão para <cliente>/REMAKE/<pasta>_vNN (regra REMAKE).
function semDuplicatas_(imgs, pasta, raizCliente) {
  var porNome = {};
  imgs.forEach(function (f) { (porNome[f.name] = porNome[f.name] || []).push(f); });
  var ficam = [], antigas = [];
  Object.keys(porNome).forEach(function (n) {
    var g = porNome[n].sort(function (a, b) { return a.createdTime < b.createdTime ? 1 : -1; });
    ficam.push(g[0]);
    antigas = antigas.concat(g.slice(1));
  });
  if (antigas.length && raizCliente) {
    try { arquivarNoRemake_(antigas, pasta, raizCliente); } catch (e) { Logger.log('REMAKE: ' + e); }
  }
  return ficam;
}

function arquivarNoRemake_(arquivos, pasta, raizCliente) {
  var PASTA = "mimeType = 'application/vnd.google-apps.folder' and trashed = false";
  var remake = listar_("'" + raizCliente + "' in parents and name = 'REMAKE' and " + PASTA, 'id')[0] ||
    Drive.Files.create({ name: 'REMAKE', mimeType: 'application/vnd.google-apps.folder', parents: [raizCliente] });
  var existentes = listar_("'" + remake.id + "' in parents and " + PASTA, 'name').map(function (f) { return f.name; });
  var n = 1, nome;
  do { nome = pasta.name + '_v' + ('0' + n).slice(-2); n++; } while (existentes.indexOf(nome) >= 0);
  var destino = Drive.Files.create({ name: nome, mimeType: 'application/vnd.google-apps.folder', parents: [remake.id],
    description: 'Arte anterior, substituída pela reexportação do Claude Design em ' + new Date().toISOString() });
  arquivos.forEach(function (f) {
    Drive.Files.update({}, f.id, null, { addParents: destino.id, removeParents: pasta.id });
  });
}

function listar_(q, campos) {
  var out = [], token = null;
  do {
    var r = Drive.Files.list({ q: q, pageSize: 1000, pageToken: token, fields: 'nextPageToken,files(' + campos + ')',
      supportsAllDrives: true, includeItemsFromAllDrives: true });
    out = out.concat(r.files || []);
    token = r.nextPageToken;
  } while (token);
  return out;
}

function emLotes_(ids, fn) {
  var out = [];
  for (var i = 0; i < ids.length; i += 40) {
    var q = ids.slice(i, i + 40).map(function (id) { return "'" + id + "' in parents"; }).join(' or ');
    out = out.concat(fn(q));
  }
  return out;
}

function achar_(lista, nome) {
  return (lista || []).filter(function (f) { return f.name === nome; })[0];
}

// Baixa vários arquivos de texto em paralelo (bem mais rápido que um por um).
function baixarTextos_(ids) {
  var tk = ScriptApp.getOAuthToken();
  var reqs = [], idx = [];
  ids.forEach(function (id, i) {
    if (!id) return;
    idx.push(i);
    reqs.push({ url: 'https://www.googleapis.com/drive/v3/files/' + id + '?alt=media&supportsAllDrives=true',
      headers: { Authorization: 'Bearer ' + tk }, muteHttpExceptions: true });
  });
  var out = ids.map(function () { return ''; });
  for (var i = 0; i < reqs.length; i += 50) {
    UrlFetchApp.fetchAll(reqs.slice(i, i + 50)).forEach(function (r, k) {
      if (r.getResponseCode() === 200) out[idx[i + k]] = r.getContentText('UTF-8');
    });
  }
  return out;
}

// Cache em pedaços (limite de 100 KB por chave)
function gravarCache_(obj) {
  var c = CacheService.getScriptCache(), s = JSON.stringify(obj), partes = {}, n = 0;
  for (var i = 0; i < s.length; i += 90000) partes['pend_' + (n++)] = s.slice(i, i + 90000);
  partes.pend_n = String(n);
  c.putAll(partes, CONFIG.CACHE_SEG);
}
function lerCache_() {
  var c = CacheService.getScriptCache(), n = Number(c.get('pend_n') || 0);
  if (!n) return null;
  var chaves = [];
  for (var i = 0; i < n; i++) chaves.push('pend_' + i);
  var v = c.getAll(chaves), s = '';
  for (i = 0; i < n; i++) { if (!v['pend_' + i]) return null; s += v['pend_' + i]; }
  return JSON.parse(s);
}
function limparCache_() { CacheService.getScriptCache().remove('pend_n'); }

// Opcional: acionador de tempo para manter a lista pronta (o robô do GitHub já faz isso a cada 10 min).
function aquecerCache() { listarPendentes_(true); }

function campo_(md, nome) {
  var re = new RegExp('^\\|\\s*' + nome.replace(/[\/]/g, '\\/') + '\\s*\\|\\s*(.*?)\\s*\\|\\s*$', 'mi');
  var m = md.match(re);
  return m ? m[1] : '';
}
function limpar_(s) { return String(s || '').replace(/\*\*/g, '').trim(); }

// Houve mudança nas peças desde a última leitura? (o Claudin altera o Drive por fora do app)
// Uma consulta rápida: PUBLICAR.md, legendas ou artes modificados depois do cache.
function mudouDesde_(iso) {
  if (!iso) return true;
  try {
    var t = new Date(new Date(iso).getTime() - 60000).toISOString();
    var r = Drive.Files.list({ q: "modifiedTime > '" + t + "' and trashed = false and (name = 'PUBLICAR.md' or name = 'legenda.txt' or mimeType contains 'image/')",
      pageSize: 1, fields: 'files(id)', supportsAllDrives: true, includeItemsFromAllDrives: true });
    return (r.files || []).length > 0;
  } catch (e) { return false; }
}

// Respostas anteriores registradas pelo app (para mostrar na nova versão o que foi pedido)
function respostasAnteriores_(md) {
  md = String(md || '').replace(/\r/g, '');
  var bloco = (md.split(/^##\s*Respostas de aprovação.*$/mi)[1] || '').split(/^##\s/m)[0];
  return bloco.split('\n').map(function (l) { return l.match(/^-\s*(.+?)\s·\s(.+?)\s·\s([^·"]+?)(?:\s·\s"(.*)")?\s*$/); })
    .filter(Boolean)
    .map(function (m) { return { quando: m[1], aprovador: m[2], decisao: m[3].trim(), consideracoes: m[4] || '' }; });
}

function pontosDeAtencao_(md) {
  md = String(md || '').replace(/\r/g, '');
  var bloco = (md.split(/^##\s*Pendências.*$/mi)[1] || '').split(/^##\s/m)[0];
  return bloco.split('\n')
    .map(function (l) { return l.match(/^-\s*\[\s\]\s*(.+)$/); })
    .filter(function (m) { return m && !/aprovar a arte e a legenda/i.test(m[1]); })
    .map(function (m) { return m[1].replace(/^Isaac\/André:\s*/i, ''); });
}

// Link temporário de miniatura grande (Drive API avançada). Se falhar, o app pede a imagem em base64.
function thumb_(id) {
  try {
    var f = Drive.Files.get(id, { fields: 'thumbnailLink' });
    return f.thumbnailLink ? f.thumbnailLink.replace(/=s\d+$/, '=s1600') : '';
  } catch (e) { return ''; }
}

function imagemBase64_(id) {
  var blob = DriveApp.getFileById(id).getBlob();
  return { mime: blob.getContentType(), base64: Utilities.base64Encode(blob.getBytes()) };
}

// ---------- Escrita ----------
function registrarResposta_(b) {
  if (!DECISOES[b.decisao]) throw new Error('Decisão inválida');
  if (CONFIG.APROVADORES.indexOf(b.aprovador) < 0) throw new Error('Aprovador desconhecido');
  var consid = String(b.consideracoes || '').trim().slice(0, 4000);
  if (b.decisao !== 'APROVADO' && !consid) throw new Error('Escreva as considerações');

  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var pasta = DriveApp.getFolderById(b.pecaId);
    var arq = pasta.getFilesByName('PUBLICAR.md');
    if (!arq.hasNext()) throw new Error('PUBLICAR.md não encontrado');
    var file = arq.next();
    var md = file.getBlob().getDataAsString('UTF-8');
    var statusAtual = campo_(md, 'Status');
    if (!/AGUARDANDO/i.test(statusAtual)) {
      throw new Error('Esta peça já foi respondida: ' + limpar_(statusAtual));
    }
    var quando = Utilities.formatDate(new Date(), CONFIG.FUSO, 'dd/MM/yyyy HH:mm');
    var rotulo = DECISOES[b.decisao];
    var novoStatus = '**' + rotulo + '** por ' + b.aprovador + ' em ' + quando;

    md = md.replace(/^(\|\s*Status\s*\|\s*)(.*?)(\s*\|\s*)$/mi, '$1' + novoStatus + '$3');
    if (b.decisao === 'APROVADO') {
      md = md.replace(/^-\s*\[\s\]\s*(Isaac\/André:\s*aprovar a arte e a legenda.*)$/mi, '- [x] $1');
    }
    var linha = '- ' + quando + ' · ' + b.aprovador + ' · ' + rotulo +
      (consid ? ' · "' + consid.replace(/\s*\n\s*/g, ' / ') + '"' : '');
    if (/^##\s*Respostas de aprovação/mi.test(md)) md = md.replace(/\s*$/, '\n' + linha + '\n');
    else md = md.replace(/\s*$/, '\n\n## Respostas de aprovação (app)\n' + linha + '\n');
    file.setContent(md);

    var cliente = pasta.getParents().next().getParents().next().getName();
    planilha_().appendRow([new Date(), cliente, pasta.getName(), (md.match(/^#\s*PUBLICAR\s*[—-]\s*(.+)$/m) || [])[1] || '',
      rotulo, consid, b.aprovador, pasta.getUrl(), '']);
    var c = lerCache_();
    if (c) {
      c.pecas = c.pecas.filter(function (x) { return x.id !== b.pecaId; });
      c.count = c.pecas.length;
      gravarCache_(c);
    }
    return { status: limpar_(novoStatus) };
  } finally { lock.releaseLock(); }
}

function planilha_() {
  var props = PropertiesService.getScriptProperties();
  var id = props.getProperty('PLANILHA_ID');
  if (id) { try { return SpreadsheetApp.openById(id).getSheets()[0]; } catch (e) { /* recriar */ } }
  var ss = SpreadsheetApp.create(CONFIG.PLANILHA_NOME);
  var sh = ss.getSheets()[0];
  sh.setName('Respostas');
  sh.appendRow(['Data/hora', 'Cliente', 'Pasta da peça', 'Título', 'Decisão', 'Considerações', 'Aprovador', 'Link', 'Processado pelo Claudin']);
  sh.setFrozenRows(1);
  sh.getRange('A:A').setNumberFormat('dd/MM/yyyy HH:mm');
  DriveApp.getFileById(ss.getId()).moveTo(pastaClientes_());
  props.setProperty('PLANILHA_ID', ss.getId());
  return sh;
}

function historico_(limite) {
  var sh = planilha_();
  var n = sh.getLastRow();
  if (n < 2) return { itens: [] };
  var ini = Math.max(2, n - limite + 1);
  var linhas = sh.getRange(ini, 1, n - ini + 1, 9).getValues().reverse();
  return { itens: linhas.map(function (r) {
    return { quando: r[0] instanceof Date ? r[0].toISOString() : String(r[0]), cliente: r[1], pasta: r[2], titulo: r[3],
      decisao: r[4], consideracoes: r[5], aprovador: r[6], link: r[7], processado: r[8] };
  }) };
}

// ---------- Notificações push (usadas pelo GitHub Actions) ----------
function salvarInscricaoPush_(b) {
  if (!b.inscricao || !b.inscricao.endpoint) throw new Error('Inscrição inválida');
  var props = PropertiesService.getScriptProperties();
  var lista = JSON.parse(props.getProperty('PUSH') || '[]')
    .filter(function (s) { return s.inscricao.endpoint !== b.inscricao.endpoint; });
  lista.push({ aprovador: b.aprovador || '', inscricao: b.inscricao });
  props.setProperty('PUSH', JSON.stringify(lista));
  return { total: lista.length };
}

// GET ?action=push-estado&token=…  (para o robô de notificação no GitHub Actions)
// Devolve a contagem atual, a da última checagem e as inscrições; guarda a atual.
function pushEstado_() {
  var props = PropertiesService.getScriptProperties();
  var count = listarPendentes_(true).count;
  var anterior = Number(props.getProperty('PUSH_ULTIMO') || 0);
  props.setProperty('PUSH_ULTIMO', String(count));
  return { count: count, anterior: anterior,
    inscricoes: JSON.parse(props.getProperty('PUSH') || '[]'),
    vapid: props.getProperty('VAPID_PUB') ? { pub: props.getProperty('VAPID_PUB'), priv: props.getProperty('VAPID_PRIV') } : null };
}

// O robô gera as chaves de notificação na 1ª execução e guarda aqui (só se ainda não existirem).
function salvarVapid_(b) {
  var props = PropertiesService.getScriptProperties();
  if (props.getProperty('VAPID_PUB')) return { jaExistia: true };
  if (!b.pub || !b.priv) throw new Error('Chaves inválidas');
  props.setProperties({ VAPID_PUB: b.pub, VAPID_PRIV: b.priv });
  return { salvo: true };
}

function removerInscricoes_(b) {
  var props = PropertiesService.getScriptProperties();
  var fora = b.endpoints || [];
  var lista = JSON.parse(props.getProperty('PUSH') || '[]')
    .filter(function (s) { return fora.indexOf(s.inscricao.endpoint) < 0; });
  props.setProperty('PUSH', JSON.stringify(lista));
  return { total: lista.length };
}

// ---------- Configuração ----------
function configurar() {
  var props = PropertiesService.getScriptProperties();
  var token = props.getProperty('TOKEN');
  if (!token) { token = Utilities.getUuid().replace(/-/g, ''); props.setProperty('TOKEN', token); }
  planilha_();
  var url = ScriptApp.getService().getUrl();
  Logger.log('TOKEN: ' + token);
  Logger.log('URL do backend: ' + url);
  Logger.log('Planilha: https://docs.google.com/spreadsheets/d/' + props.getProperty('PLANILHA_ID'));
  var t0 = Date.now();
  Logger.log('Teste de leitura: ' + listarPendentes_(true).count + ' peça(s) aguardando aprovação (' + (Date.now() - t0) + ' ms)');
}

// Troca o token (todos precisam do link novo depois)
function trocarToken() {
  PropertiesService.getScriptProperties().deleteProperty('TOKEN');
  configurar();
}
