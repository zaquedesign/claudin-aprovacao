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
  CACHE_SEG: 120,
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
      case 'ping': return { ok: true, aprovadores: CONFIG.APROVADORES };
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

function listarPendentes_() {
  var cache = CacheService.getScriptCache();
  var hit = cache.get('pendentes');
  if (hit) return JSON.parse(hit);

  var pecas = [];
  var clientes = pastaClientes_().getFolders();
  while (clientes.hasNext()) {
    var cli = clientes.next();
    if (CONFIG.IGNORAR.indexOf(cli.getName()) >= 0) continue;
    var meses = cli.getFolders();
    while (meses.hasNext()) {
      var mes = meses.next();
      if (!/^\d{4}-\d{2}$/.test(mes.getName())) continue;
      var pastas = mes.getFolders();
      while (pastas.hasNext()) {
        var peca = lerPeca_(pastas.next(), cli.getName());
        if (peca && peca.pendente) pecas.push(peca);
      }
    }
  }
  pecas.sort(function (a, b) { return a.pasta < b.pasta ? -1 : 1; });
  var out = { count: pecas.length, pecas: pecas, geradoEm: new Date().toISOString() };
  try { cache.put('pendentes', JSON.stringify(out), CONFIG.CACHE_SEG); } catch (e) { /* >100KB */ }
  return out;
}

function lerPeca_(pasta, cliente) {
  var arquivos = {}, imagens = [];
  var it = pasta.getFiles();
  while (it.hasNext()) {
    var f = it.next();
    var nome = f.getName();
    arquivos[nome] = f;
    if (/\.(png|jpe?g|webp)$/i.test(nome)) imagens.push(f);
  }
  if (!arquivos['PUBLICAR.md']) return null;
  var md = arquivos['PUBLICAR.md'].getBlob().getDataAsString('UTF-8');
  var status = campo_(md, 'Status');
  var m = pasta.getName().match(/^(\d{4}-\d{2}-\d{2})_([^_]+)_(.+)$/) || [];
  imagens.sort(function (a, b) { return a.getName() < b.getName() ? -1 : 1; });

  return {
    id: pasta.getId(),
    pasta: pasta.getName(),
    cliente: cliente,
    handle: CONFIG.HANDLES[cliente] || '',
    tipo: m[2] || '',
    dataPasta: m[1] || '',
    titulo: (md.match(/^#\s*PUBLICAR\s*[—-]\s*(.+)$/m) || [])[1] || pasta.getName(),
    modelo: (campo_(md, 'Peça').match(/modelo\s+(M\d+)/i) || [])[1] || '',
    agendado: limpar_(campo_(md, 'Data/horário')),
    status: limpar_(status),
    pendente: /AGUARDANDO/i.test(status),
    legenda: arquivos['legenda.txt'] ? arquivos['legenda.txt'].getBlob().getDataAsString('UTF-8') : '',
    altText: arquivos['alt-text.txt'] ? arquivos['alt-text.txt'].getBlob().getDataAsString('UTF-8') : '',
    atencao: pontosDeAtencao_(md),
    imagens: imagens.map(function (f) {
      var n = f.getName();
      return { id: f.getId(), nome: n, papel: /stories/i.test(n) ? 'stories' : 'feed', url: thumb_(f.getId()) };
    }),
    link: pasta.getUrl()
  };
}

function campo_(md, nome) {
  var re = new RegExp('^\\|\\s*' + nome.replace(/[\/]/g, '\\/') + '\\s*\\|\\s*(.*?)\\s*\\|\\s*$', 'mi');
  var m = md.match(re);
  return m ? m[1] : '';
}
function limpar_(s) { return String(s || '').replace(/\*\*/g, '').trim(); }

function pontosDeAtencao_(md) {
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
    CacheService.getScriptCache().remove('pendentes');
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
  CacheService.getScriptCache().remove('pendentes');
  var props = PropertiesService.getScriptProperties();
  var count = listarPendentes_().count;
  var anterior = Number(props.getProperty('PUSH_ULTIMO') || 0);
  props.setProperty('PUSH_ULTIMO', String(count));
  return { count: count, anterior: anterior,
    inscricoes: JSON.parse(props.getProperty('PUSH') || '[]') };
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
  Logger.log('Teste de leitura: ' + listarPendentes_().count + ' peça(s) aguardando aprovação');
}

// Troca o token (todos precisam do link novo depois)
function trocarToken() {
  PropertiesService.getScriptProperties().deleteProperty('TOKEN');
  configurar();
}
