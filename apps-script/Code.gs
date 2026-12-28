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
  APROVADORES: ['Isaac', 'André', 'Zaquê'],
  // Login no app: cada pessoa tem a senha na propriedade SENHA_<NOME> (ex.: SENHA_ZAQUE, SENHA_ANDRE).
  USUARIOS: ['Zaquê', 'André'],
  PLANILHA_NOME: 'Aprovações (app)',
  CACHE_SEG: 900,
  FUSO: 'America/Sao_Paulo',
  // @ do Instagram de cada cliente (para a prévia). Nome = nome da pasta do cliente.
  HANDLES: { 'Vem Pra Tenda Brasil': 'vempratendabrasil' }
};

var DECISOES = {
  APROVADO: 'APROVADO',
  NAO_APROVADO: 'NÃO APROVADO',
  ALTERACOES: 'ALTERAÇÕES SOLICITADAS',
  PUBLICADO_FORA: 'PUBLICADO FORA DO APP'   // postada à mão: sai de Pendentes e o robô não publica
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
      case 'peca': return pecaPorId_(p.id);
      case 'video': return videoBase64_(p.id);
      case 'push-estado': return pushEstado_();
      case 'agendamentos': return listarAgendamentos_(Number(p.limite) || 60);
      case 'devidos': return devidos_();
      case 'ping': return { ok: true, aprovadores: CONFIG.APROVADORES,
        vapidPublica: PropertiesService.getScriptProperties().getProperty('VAPID_PUB') || '' };
      default: throw new Error('Ação desconhecida');
    }
  });
}

function doPost(e) {
  return responder_(function () {
    var body = JSON.parse(e.postData.contents || '{}');
    if (body.action === 'login') return login_(body);
    if (body.action === 'pedir-codigo') return pedirCodigo_(body);
    if (body.action === 'redefinir-senha') return redefinirSenha_(body);
    var sessao = checarToken_(body.token);
    if (body.action === 'trocar-senha') return trocarSenha_(body, sessao);
    if (sessao && body.aprovador !== undefined) body.aprovador = sessao.nome;   // quem entrou com senha responde com o próprio nome
    switch (body.action) {
      case 'responder': return registrarResposta_(body);
      case 'inscrever': return salvarInscricaoPush_(body);
      case 'desinscrever': return removerInscricoes_(body);
      case 'vapid-salvar': return salvarVapid_(body);
      case 'agendar': return agendar_(body);
      case 'cancelar-agendamento': return cancelarAgendamento_(body);
      case 'publicar': return publicar_(body);
      case 'falhou': return registrarFalha_(body);
      case 'gerar-legenda': return gerarLegenda_(body);
      case 'publicar-agora': return publicarAgora_(body);
      case 'curtir': return curtir_(body);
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

// Aceita o TOKEN mestre (robôs e links antigos) ou uma sessão aberta com senha (devolve { nome }).
function checarToken_(t) {
  var certo = PropertiesService.getScriptProperties().getProperty('TOKEN');
  if (!certo) throw new Error('Backend não configurado: rode configurar()');
  if (t === certo) return null;
  var s = lerSessao_(t, certo);
  if (!s) throw new Error('Acesso negado');
  return s;
}

// ---------- Login ----------
function chaveSenha_(nome) {
  return 'SENHA_' + String(nome).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}
function hmac_(texto, segredo) {
  return Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature(texto, segredo)).replace(/=+$/, '');
}
// Senha guardada como "h:<sal>:<hash>". Uma senha digitada à mão nas Propriedades (texto puro) vale como
// senha PROVISÓRIA: entra, mas o app pede uma senha nova na hora.
function hashSenha_(senha, sal) {
  var v = sal + '|' + senha;
  for (var i = 0; i < 1000; i++) {
    v = Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, v, Utilities.Charset.UTF_8));
  }
  return v;
}
function conferirSenha_(guardada, digitada) {
  var m = String(guardada || '').match(/^h:([^:]+):(.+)$/);
  if (m) return hashSenha_(String(digitada || ''), m[1]) === m[2];
  return !!guardada && String(digitada || '') === guardada;
}
function gravarSenha_(nome, nova) {
  nova = String(nova || '');
  if (nova.length < 8) throw new Error('A senha nova precisa ter pelo menos 8 caracteres.');
  if (!/[A-Za-z]/.test(nova) || !/\d/.test(nova)) throw new Error('Use letras e números na senha nova.');
  var sal = Utilities.getUuid().replace(/-/g, '').slice(0, 16);
  PropertiesService.getScriptProperties().setProperty(chaveSenha_(nome), 'h:' + sal + ':' + hashSenha_(nova, sal));
}
function usuario_(nome) {
  var u = CONFIG.USUARIOS.filter(function (x) { return x === nome; })[0];
  if (!u) throw new Error('Usuário desconhecido');
  return u;
}
function limite_(chave, max, msg) {
  var cache = CacheService.getScriptCache(), n = Number(cache.get(chave) || 0);
  if (n >= max) throw new Error(msg);
  return function () { cache.put(chave, String(n + 1), 900); };
}
// lembrar = "manter conectado neste aparelho": sessão de 1 ano; sem isso, 12 horas.
function abrirSessao_(nome, lembrar) {
  var props = PropertiesService.getScriptProperties();
  var validade = Date.now() + (lembrar === false ? 12 * 3600 * 1000 : 365 * 24 * 3600 * 1000);
  var corpo = Utilities.base64EncodeWebSafe(JSON.stringify({ n: nome, v: validade }), Utilities.Charset.UTF_8).replace(/=+$/, '');
  // A assinatura muda se a senha mudar: trocar a senha derruba as sessões antigas.
  var assinatura = hmac_(corpo, props.getProperty('TOKEN') + '|' + props.getProperty(chaveSenha_(nome)));
  return { token: 's.' + corpo + '.' + assinatura, nome: nome, validade: new Date(validade).toISOString() };
}
function login_(b) {
  var nome = usuario_(b.nome);
  var errou = limite_('login-erros-' + chaveSenha_(nome), 5, 'Muitas tentativas erradas. Espere 15 minutos ou use "Esqueci a senha".');
  var senha = PropertiesService.getScriptProperties().getProperty(chaveSenha_(nome));
  if (!senha) throw new Error('A senha de ' + nome + ' ainda não foi cadastrada. Use "Primeiro acesso / esqueci a senha".');
  Utilities.sleep(400);
  if (!conferirSenha_(senha, b.senha)) { errou(); throw new Error('Senha incorreta'); }
  CacheService.getScriptCache().remove('login-erros-' + chaveSenha_(nome));
  var out = abrirSessao_(nome, b.lembrar);
  out.trocarSenha = !/^h:/.test(senha);   // senha provisória: pedir uma nova
  return out;
}
// Alterar senha (já logado): confere a atual e grava a nova.
function trocarSenha_(b, sessao) {
  var nome = sessao ? sessao.nome : usuario_(b.nome);
  var errou = limite_('login-erros-' + chaveSenha_(nome), 5, 'Muitas tentativas erradas. Espere 15 minutos.');
  if (!conferirSenha_(PropertiesService.getScriptProperties().getProperty(chaveSenha_(nome)), b.senhaAtual)) {
    errou(); throw new Error('A senha atual está incorreta');
  }
  if (b.novaSenha === b.senhaAtual) throw new Error('A senha nova precisa ser diferente da atual.');
  gravarSenha_(nome, b.novaSenha);
  return abrirSessao_(nome, b.lembrar);
}
// Esqueci a senha / primeiro acesso: código de 6 dígitos para o e-mail da propriedade EMAIL_<NOME>.
function pedirCodigo_(b) {
  var nome = usuario_(b.nome), kE = chaveSenha_(nome).replace(/^SENHA_/, 'EMAIL_');
  var conta = limite_('codigo-pedidos-' + kE, 3, 'Já mandamos códigos demais. Espere 15 minutos.');
  var email = PropertiesService.getScriptProperties().getProperty(kE);
  if (!email) throw new Error('Não há e-mail cadastrado para ' + nome + ' (propriedade ' + kE + '). Peça ao Zaquê.');
  conta();
  var codigo = String(Math.floor(100000 + Math.random() * 900000));
  var cache = CacheService.getScriptCache();
  cache.put('codigo-' + kE, hashSenha_(codigo, kE), 900);
  cache.remove('codigo-erros-' + kE);
  MailApp.sendEmail({ to: email, subject: 'Código para criar uma nova senha · Aprovações Claudin',
    body: 'Olá, ' + nome + '!\n\nSeu código é: ' + codigo + '\n\nEle vale por 15 minutos. Digite no app de aprovações para criar a nova senha.\n' +
      'Se não foi você que pediu, ignore este e-mail: sua senha continua a mesma.' });
  var p = email.split('@');
  return { enviadoPara: p[0].slice(0, 2) + '•••@' + p[1] };
}
function redefinirSenha_(b) {
  var nome = usuario_(b.nome), kE = chaveSenha_(nome).replace(/^SENHA_/, 'EMAIL_');
  var cache = CacheService.getScriptCache(), certo = cache.get('codigo-' + kE);
  var errou = limite_('codigo-erros-' + kE, 5, 'Código errado muitas vezes. Peça um código novo.');
  if (!certo) throw new Error('O código expirou. Peça um novo.');
  if (hashSenha_(String(b.codigo || '').trim(), kE) !== certo) { errou(); throw new Error('Código incorreto'); }
  gravarSenha_(nome, b.novaSenha);
  cache.remove('codigo-' + kE); cache.remove('login-erros-' + chaveSenha_(nome));
  return abrirSessao_(nome, b.lembrar);
}
// Rode uma vez no editor para autorizar o envio de e-mail (código de recuperação).
function autorizarEmail() {
  Logger.log('E-mails restantes hoje: ' + MailApp.getRemainingDailyQuota());
}

function lerSessao_(t, certo) {
  var m = String(t || '').match(/^s\.([\w-]+)\.([\w-]+)$/);
  if (!m) return null;
  try {
    var pad = m[1] + '==='.slice((m[1].length + 3) % 4);
    var d = JSON.parse(Utilities.newBlob(Utilities.base64DecodeWebSafe(pad)).getDataAsString('UTF-8'));
    if (CONFIG.USUARIOS.indexOf(d.n) < 0 || Date.now() > d.v) return null;
    var senha = PropertiesService.getScriptProperties().getProperty(chaveSenha_(d.n));
    if (!senha || hmac_(m[1], certo + '|' + senha) !== m[2]) return null;
    return { nome: d.n };
  } catch (e) { return null; }
}

// ---------- Leitura ----------
function pastaClientes_() {
  var it = DriveApp.getFolderById(CONFIG.HUB_IA_ID).getFoldersByName(CONFIG.PASTA_CLIENTES);
  if (!it.hasNext()) throw new Error('Pasta CLIENTES não encontrada em HUB IA');
  return it.next();
}

// Sobe este número quando mudar os campos das peças (invalida o cache antigo).
var FORMATO_CACHE = 8;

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
      'id,name,parents,mimeType,thumbnailLink,createdTime,size,imageMediaMetadata(width,height),videoMediaMetadata(width,height,durationMillis)');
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
  // Peças colocadas manualmente na pasta: sem PUBLICAR.md, mas com arte ou vídeo.
  pastas.forEach(function (p) {
    if (achar_(porPasta[p.id], 'PUBLICAR.md')) return;
    if ((porPasta[p.id] || []).some(ehMidia_)) pendentes.push({ pasta: p, md: '', manual: true });
  });

  // Legendas e alt-text só das pendentes
  var ids = [];
  pendentes.forEach(function (x) {
    var fs = porPasta[x.pasta.id];
    ids.push((acharLegenda_(fs) || {}).id, (achar_(fs, 'alt-text.txt') || {}).id);
  });
  var textos = baixarTextos_(ids);

  var pecas = pendentes.map(function (x, i) {
    var cliente = clienteDoMes[x.pasta.parents[0]] || '';
    return montarPeca_(x.pasta, x.md, porPasta[x.pasta.id], textos[2 * i] || '', textos[2 * i + 1] || '',
      cliente, perfis[cliente] || null, raizDoMes[x.pasta.parents[0]], !!x.manual);
  });
  pecas.sort(function (a, b) { return a.pasta < b.pasta ? -1 : 1; });
  var listaClientes = clientes.map(function (c) { return { nome: c.name, perfil: perfis[c.name] || null }; })
    .sort(function (a, b) { return a.nome.localeCompare(b.nome); });
  return { count: pecas.length, pecas: pecas, clientes: listaClientes, geradoEm: new Date().toISOString() };
}

// Monta o objeto da peça como o app espera (usado em Pendentes e ao reabrir uma peça).
function montarPeca_(p, md, arquivos, legenda, altText, cliente, perfil, raizCliente, manual) {
  var m = p.name.match(/^(\d{4}-\d{2}-\d{2})_([^_]+)_(.+)$/) || [];
  var imgs = semDuplicatas_((arquivos || []).filter(ehMidia_), p, raizCliente)
    .sort(function (a, b) { return a.name < b.name ? -1 : 1; });
  return {
    id: p.id, pasta: p.name, cliente: cliente, handle: CONFIG.HANDLES[cliente] || '',
    tipo: m[2] || tipoManual_(imgs), dataPasta: m[1] || '', perfil: perfil, manual: !!manual,
    titulo: (md.match(/^#\s*PUBLICAR\s*[—-]\s*(.+)$/m) || [])[1] || (m[3] ? m[3].replace(/[-_]+/g, ' ') : p.name),
    modelo: (campo_(md, 'Peça').match(/modelo\s+(M\d+)/i) || [])[1] || '',
    agendado: limpar_(campo_(md, 'Data/horário')),
    sugestao: dataSugerida_(campo_(md, 'Data/horário')) || (m[1] ? dataSugerida_(m[1].split('-').reverse().join('/') + ', 19h') : ''),
    canvas: (campo_(md, 'Canvas editável').match(/https:\/\/claude\.ai\/\S+/) || [])[0] || '',
    status: limpar_(campo_(md, 'Status')),
    legenda: legenda, altText: altText,
    atencao: pontosDeAtencao_(md),
    anteriores: respostasAnteriores_(md),
    curtidas: curtidasDoMd_(md),
    imagens: imgs.map(function (f) {
      var md2 = f.videoMediaMetadata || f.imageMediaMetadata || {};
      return { id: f.id, nome: f.name, papel: papel_(f), video: /^video\//.test(f.mimeType),
        w: md2.width || 0, h: md2.height || 0, tamanho: Number(f.size || 0),
        url: f.thumbnailLink ? f.thumbnailLink.replace(/=s\d+$/, '=s1600') : '' };
    }),
    link: p.webViewLink
  };
}

// Uma peça qualquer (já respondida ou agendada), para reabrir no app.
function pecaPorId_(id) {
  var p = Drive.Files.get(id, { fields: 'id,name,parents,webViewLink', supportsAllDrives: true });
  var arquivos = listar_("'" + id + "' in parents and trashed = false and mimeType != 'application/vnd.google-apps.folder'",
    'id,name,parents,mimeType,thumbnailLink,createdTime,size,imageMediaMetadata(width,height),videoMediaMetadata(width,height,durationMillis)');
  var mdF = achar_(arquivos, 'PUBLICAR.md');
  var t = baixarTextos_([mdF && mdF.id, (acharLegenda_(arquivos) || {}).id, (achar_(arquivos, 'alt-text.txt') || {}).id]);
  var mes = Drive.Files.get(p.parents[0], { fields: 'id,parents', supportsAllDrives: true });
  var cli = Drive.Files.get(mes.parents[0], { fields: 'id,name', supportsAllDrives: true });
  var perfilF = listar_("'" + cli.id + "' in parents and name contains 'perfil' and mimeType contains 'image/' and trashed = false", 'id,name,thumbnailLink')
    .filter(function (f) { return /^perfil\.(png|jpe?g|webp)$/i.test(f.name); })[0];
  var peca = montarPeca_(p, t[0] || '', arquivos, t[1] || '', t[2] || '', cli.name,
    perfilF ? { id: perfilF.id, url: perfilF.thumbnailLink ? perfilF.thumbnailLink.replace(/=s\d+$/, '=s200') : '' } : null, cli.id, !mdF);
  var linhas = linhasAg_().filter(function (a) { return a.pecaId === id; });
  var ag = linhas.filter(function (a) { return /AGENDADO|ERRO|PUBLICANDO/.test(a.status); })[0];
  var pub = linhas.filter(function (a) { return /PUBLICADO|PARCIAL/.test(a.status); }).pop();
  peca.agendamento = ag ? { publicarEm: ag.publicarEm, comStories: ag.comStories, status: ag.status } : null;
  peca.publicada = /PUBLICADO/i.test(peca.status) || !!pub;
  peca.publicadoEm = pub ? String(pub.publicarEm) : '';   // horário programado em que saiu
  if (pub) peca.publicadoComStories = !!pub.comStories;
  return peca;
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

// Arte ou vídeo da peça (não conta a foto de perfil).
function ehMidia_(f) { return /^(image|video)\//.test(f.mimeType) && !/^perfil\./i.test(f.name); }

// Stories: nome com "stories"/"story" ou formato em pé 9:16 (bem mais alto que o feed).
function papel_(f) {
  if (/stor(y|ies)/i.test(f.name)) return 'stories';
  var m = f.videoMediaMetadata || f.imageMediaMetadata || {};
  return m.width && m.height / m.width > 1.6 && !/^video\//.test(f.mimeType) ? 'stories' : 'feed';
}

function tipoManual_(midias) {
  var feed = midias.filter(function (f) { return papel_(f) === 'feed'; });
  if (feed.some(function (f) { return /^video\//.test(f.mimeType); })) return 'reels';
  if (feed.length > 1) return 'carrossel';
  return feed.length ? 'feed' : 'stories';
}

// legenda.txt; se não houver, o primeiro .txt da pasta (menos alt-text e PUBLICAR).
function acharLegenda_(lista) {
  return achar_(lista, 'legenda.txt') || (lista || []).filter(function (f) {
    return /\.txt$/i.test(f.name) && !/alt-text|publicar|primeiro-comentario/i.test(f.name);
  }).sort(function (a, b) { return a.name < b.name ? -1 : 1; })[0];
}

// Vídeo para a prévia do app (até 15 MB; acima disso o app abre a prévia do Drive).
function videoBase64_(id) {
  var f = DriveApp.getFileById(id);
  if (f.getSize() > 15 * 1024 * 1024) throw new Error('Vídeo grande demais para a prévia');
  var blob = f.getBlob();
  return { mime: blob.getContentType(), base64: Utilities.base64Encode(blob.getBytes()) };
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
    var r = Drive.Files.list({ q: "modifiedTime > '" + t + "' and trashed = false and (name = 'PUBLICAR.md' or mimeType = 'text/plain' or mimeType contains 'image/' or mimeType contains 'video/')",
      pageSize: 1, fields: 'files(id)', supportsAllDrives: true, includeItemsFromAllDrives: true });
    return (r.files || []).length > 0;
  } catch (e) { return false; }
}

// Respostas anteriores registradas pelo app (para mostrar na nova versão o que foi pedido)
function respostasAnteriores_(md) {
  md = String(md || '').replace(/\r/g, '');
  var bloco = (md.split(/^##\s*Respostas de aprovação.*$/mi)[1] || '').split(/^##\s/m)[0];
  return bloco.split('\n').map(function (l) { return l.match(/^-\s*(.+?)\s·\s(.+?)\s·\s([^·"]+?)(?:\s·\s"(.*)")?\s*$/); })
    .filter(function (m) { return m && !/LEGENDA EDITADA/i.test(m[3]); })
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
  if (b.decisao === 'ALTERACOES' && !consid && b.anexos && b.anexos.length) consid = 'Usar a imagem anexada.';
  if (b.decisao === 'PUBLICADO_FORA' && b.reabrir) throw new Error('Use esta opção só em peças pendentes');
  if (b.decisao !== 'APROVADO' && b.decisao !== 'PUBLICADO_FORA' && !consid) throw new Error('Escreva as considerações');
  var publicarEm = null;
  if (b.decisao === 'APROVADO' && b.publicarEm) publicarEm = validarData_(b.publicarEm);

  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var pasta = DriveApp.getFolderById(b.pecaId);
    var arq = pasta.getFilesByName('PUBLICAR.md');
    var file = arq.hasNext() ? arq.next() : criarPublicarManual_(pasta);
    var md = file.getBlob().getDataAsString('UTF-8');
    var statusAtual = campo_(md, 'Status');
    if (b.reabrir && /PUBLICADO/i.test(statusAtual)) throw new Error('Esta peça já foi publicada no Instagram');
    if (b.reabrir && /PUBLICANDO/.test(linhasAg_().filter(function (a) { return a.pecaId === b.pecaId; }).map(function (a) { return a.status; }).join(' '))) {
      throw new Error('Esta peça está sendo publicada agora');
    }
    if (!b.reabrir && !/AGUARDANDO/i.test(statusAtual)) {
      throw new Error('Esta peça já foi respondida: ' + limpar_(statusAtual));
    }
    var quando = Utilities.formatDate(new Date(), CONFIG.FUSO, 'dd/MM/yyyy HH:mm');
    var rotulo = DECISOES[b.decisao];
    var novoStatus = '**' + rotulo + '** por ' + b.aprovador + ' em ' + quando;

    md = md.replace(/^(\|\s*Status\s*\|\s*)(.*?)(\s*\|\s*)$/mi, '$1' + novoStatus + '$3');
    if (b.decisao === 'APROVADO') {
      md = md.replace(/^-\s*\[\s\]\s*(Isaac\/André:\s*aprovar a arte e a legenda.*)$/mi, '- [x] $1');
    }
    if (typeof b.legenda === 'string') {
      salvarLegenda_(pasta, b.legenda);
      var nota = '- ' + quando + ' · ' + b.aprovador + ' · LEGENDA EDITADA NO APP';
      if (/^##\s*Respostas de aprovação/mi.test(md)) md = md.replace(/\s*$/, '\n' + nota + '\n');
      else md = md.replace(/\s*$/, '\n\n## Respostas de aprovação (app)\n' + nota + '\n');
    }
    var linha = '- ' + quando + ' · ' + b.aprovador + ' · ' + rotulo +
      (consid ? ' · "' + consid.replace(/\s*\n\s*/g, ' / ') + '"' : '');
    var salvos = b.decisao === 'ALTERACOES' ? salvarAnexos_(pasta, b.anexos, b.aprovador) : [];
    salvos.forEach(function (a) {
      linha += '\n  - ANEXO (imagem nova para ' + (a.papel === 'stories' ? 'os stories' : 'o feed') + ', enviada pelo app): ' +
        'anexos-app/' + a.nome + ' — ' + a.url;
    });
    if (salvos.length) consid += salvos.map(function (a) { return '\n[anexo ' + a.papel + ': ' + a.url + ']'; }).join('');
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
    var ag = publicarEm ? gravarAgendamento_(b.pecaId, publicarEm, b.aprovador, !!b.comStories) : null;
    // Reaberta e não aprovada (ou aprovada sem horário), ou já publicada por fora: cancela o agendamento que existia.
    if ((b.reabrir && !publicarEm) || b.decisao === 'PUBLICADO_FORA') {
      linhasAg_().forEach(function (a) {
        if (a.pecaId === b.pecaId && /AGENDADO|ERRO/.test(a.status)) atualizarAg_(a.linha, { status: 'CANCELADO',
          resultado: 'Peça reaberta por ' + b.aprovador + ' em ' + quando + ' (' + rotulo + ')' });
      });
    }
    return { status: limpar_(novoStatus), agendamento: ag };
  } finally { lock.releaseLock(); }
}

// Imagens anexadas em "Alterações" (feed e/ou stories): vão para a subpasta anexos-app/ da peça,
// fora da lista de artes (o app só lê arquivos soltos na pasta da peça).
function salvarAnexos_(pasta, anexos, quem) {
  if (!anexos || !anexos.length) return [];
  var it = pasta.getFoldersByName('anexos-app');
  var dest = it.hasNext() ? it.next() : pasta.createFolder('anexos-app');
  var carimbo = Utilities.formatDate(new Date(), CONFIG.FUSO, 'yyyy-MM-dd_HHmm');
  return anexos.slice(0, 2).map(function (a) {
    var papel = a.papel === 'stories' ? 'stories' : 'feed';
    var bytes = Utilities.base64Decode(String(a.base64 || ''));
    if (!bytes.length || bytes.length > 15 * 1024 * 1024) throw new Error('Imagem anexada inválida ou grande demais (máx. 15 MB)');
    var nome = carimbo + '_' + papel + '_' + String(quem || '').normalize('NFD').replace(/[^\w]/g, '').toLowerCase() + '.jpg';
    var f = dest.createFile(Utilities.newBlob(bytes, 'image/jpeg', nome));
    return { papel: papel, nome: nome, url: f.getUrl() };
  });
}

// Peça colocada à mão na pasta: cria o PUBLICAR.md na primeira resposta.
function criarPublicarManual_(pasta) {
  var m = pasta.getName().match(/^(\d{4}-\d{2}-\d{2})_([^_]+)_(.+)$/) || [];
  var md = '# PUBLICAR — ' + (m[3] ? m[3].replace(/[-_]+/g, ' ') : pasta.getName()) + '\n\n' +
    '| Campo | Valor |\n|---|---|\n' +
    '| Status | AGUARDANDO APROVAÇÃO |\n' +
    '| Peça | Adicionada manualmente na pasta (reconhecida pelo app) |\n' +
    (m[1] ? '| Data/horário | ' + m[1].split('-').reverse().join('/') + ' |\n' : '');
  return pasta.createFile('PUBLICAR.md', md, 'text/markdown');
}

function salvarLegenda_(pasta, texto) {
  texto = String(texto).replace(/\r/g, '').trim().slice(0, 2200);   // limite do Instagram
  var it = pasta.getFilesByName('legenda.txt');
  if (it.hasNext()) it.next().setContent(texto);
  else pasta.createFile('legenda.txt', texto, 'text/plain');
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
  var itens = linhas.map(function (r) {
    return { quando: r[0] instanceof Date ? r[0].toISOString() : String(r[0]), cliente: r[1], pasta: r[2], titulo: r[3],
      decisao: r[4], consideracoes: r[5], aprovador: r[6], link: r[7], processado: r[8],
      pecaId: (String(r[7]).match(/folders\/([\w-]{10,})/) || [])[1] || '' };
  });
  var capas = {};
  try { capas = capasDasPecas_(itens.map(function (x) { return x.pecaId; })); } catch (e) { /* sem miniaturas */ }
  itens.forEach(function (x) { x.capa = capas[x.pecaId] || null; });
  return { itens: itens };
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


// ---------- Agendamento e publicação no Instagram ----------
// Quem aprova escolhe data/hora no app. O robô "Publicar agendados" (GitHub Actions, a cada 5 min)
// pergunta o que venceu (devidos), converte as artes em JPG, hospeda por alguns minutos e chama
// "publicar". A publicação no Instagram é feita AQUI, com o token guardado nas Propriedades do script
// (IG_TOKEN), via "API do Instagram com login do Instagram" (graph.instagram.com).
var IG = { API: 'https://graph.instagram.com/v23.0', API_FB: 'https://graph.facebook.com/v23.0', MIDIA_OK: 'https://raw.githubusercontent.com/zaquedesign/claudin-aprovacao/' };
var AG_COLS = ['ID', 'Peça (id da pasta)', 'Cliente', 'Pasta', 'Título', 'Publicar em', 'Status', 'Agendado por',
  'Agendado em', 'Resultado', 'Link no Instagram', 'Stories junto'];

// "16/12/2026 (ter), 19h" -> ISO no fuso de Brasília; '' se não entender.
function dataSugerida_(texto) {
  var m = String(texto || '').match(/(\d{1,2})\/(\d{1,2})\/(\d{4})[^\d]*?(\d{1,2})\s*h\s*(\d{2})?/i) ||
    String(texto || '').match(/(\d{1,2})\/(\d{1,2})\/(\d{4})[^\d]*?(\d{1,2}):(\d{2})/);
  if (!m) return '';
  var d = Utilities.parseDate(m[3] + '-' + m[2] + '-' + m[1] + ' ' + m[4] + ':' + (m[5] || '00'), CONFIG.FUSO, 'yyyy-M-d H:mm');
  return d.toISOString();
}

function validarData_(iso) {
  var d = new Date(iso);
  if (isNaN(d.getTime())) throw new Error('Data/hora inválida');
  if (d.getTime() < Date.now() + 10 * 60000) throw new Error('Escolha um horário pelo menos 10 minutos à frente');
  if (d.getTime() > Date.now() + 75 * 86400000) throw new Error('Escolha uma data nos próximos 75 dias');
  return d;
}

function abaAgendamentos_() {
  var ss = planilha_().getParent();
  var sh = ss.getSheetByName('Agendamentos');
  if (sh) return sh;
  sh = ss.insertSheet('Agendamentos');
  sh.appendRow(AG_COLS);
  sh.setFrozenRows(1);
  sh.getRange('F:F').setNumberFormat('dd/MM/yyyy HH:mm');
  sh.getRange('I:I').setNumberFormat('dd/MM/yyyy HH:mm');
  return sh;
}
// Planilhas criadas antes da coluna "Stories junto".
function garantirColunaStories_(sh) {
  if (sh.getRange(1, 12).getValue() !== 'Stories junto') sh.getRange(1, 12).setValue('Stories junto');
}

function linhasAg_() {
  var sh = abaAgendamentos_(), n = sh.getLastRow();
  if (n < 2) return [];
  return sh.getRange(2, 1, n - 1, AG_COLS.length).getValues().map(function (r, i) {
    return { linha: i + 2, id: String(r[0]), pecaId: r[1], cliente: r[2], pasta: r[3], titulo: r[4],
      publicarEm: r[5] instanceof Date ? r[5].toISOString() : String(r[5]), status: r[6], por: r[7],
      em: r[8] instanceof Date ? r[8].toISOString() : String(r[8]), resultado: r[9], link: r[10],
      comStories: String(r[11]).toUpperCase() === 'SIM' };
  });
}

function atualizarAg_(linha, campos) {
  var sh = abaAgendamentos_();
  Object.keys(campos).forEach(function (k) {
    var col = { publicarEm: 6, status: 7, por: 8, em: 9, resultado: 10, link: 11, comStories: 12 }[k];
    sh.getRange(linha, col).setValue(campos[k]);
  });
}

function infoPeca_(pecaId) {
  var pasta = DriveApp.getFolderById(pecaId);
  var arq = pasta.getFilesByName('PUBLICAR.md');
  if (!arq.hasNext()) throw new Error('PUBLICAR.md não encontrado');
  var file = arq.next(), md = file.getBlob().getDataAsString('UTF-8');
  return { pasta: pasta, file: file, md: md, status: limpar_(campo_(md, 'Status')),
    titulo: (md.match(/^#\s*PUBLICAR\s*[—-]\s*(.+)$/m) || [])[1] || pasta.getName(),
    cliente: pasta.getParents().next().getParents().next().getName() };
}

// Cria ou muda o agendamento de uma peça (só se estiver APROVADA e ainda não publicada).
function gravarAgendamento_(pecaId, data, por, comStories) {
  var info = infoPeca_(pecaId);
  if (!/^APROVADO/i.test(info.status)) throw new Error('Só dá para agendar peça aprovada (status: ' + info.status + ')');
  var ativo = linhasAg_().filter(function (a) { return a.pecaId === pecaId && /AGENDADO|PUBLICANDO|ERRO/.test(a.status); })[0];
  if (ativo && ativo.status === 'PUBLICANDO') throw new Error('Esta peça está sendo publicada agora');
  if (ativo) {
    var campos = { publicarEm: data, status: 'AGENDADO', por: por, em: new Date(), resultado: '' };
    if (typeof comStories === 'boolean') campos.comStories = comStories ? 'SIM' : 'NÃO';
    atualizarAg_(ativo.linha, campos);
    return { id: ativo.id, publicarEm: data.toISOString() };
  }
  var id = Utilities.getUuid().slice(0, 8);
  var sh = abaAgendamentos_(); garantirColunaStories_(sh);
  sh.appendRow([id, pecaId, info.cliente, info.pasta.getName(), info.titulo, data, 'AGENDADO', por, new Date(), '', '',
    comStories ? 'SIM' : 'NÃO']);
  return { id: id, publicarEm: data.toISOString() };
}

function agendar_(b) {
  if (CONFIG.APROVADORES.indexOf(b.aprovador) < 0 && b.aprovador !== 'Zaquê') throw new Error('Quem está agendando?');
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  try { return gravarAgendamento_(b.pecaId, validarData_(b.publicarEm), b.aprovador,
    typeof b.comStories === 'boolean' ? b.comStories : undefined); }
  finally { lock.releaseLock(); }
}

function cancelarAgendamento_(b) {
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    var a = linhasAg_().filter(function (x) { return x.id === String(b.id); })[0];
    if (!a) throw new Error('Agendamento não encontrado');
    if (!/AGENDADO|ERRO/.test(a.status)) throw new Error('Não dá para cancelar (status: ' + a.status + ')');
    atualizarAg_(a.linha, { status: 'CANCELADO', resultado: 'Cancelado por ' + (b.aprovador || '?') + ' em ' +
      Utilities.formatDate(new Date(), CONFIG.FUSO, 'dd/MM/yyyy HH:mm') });
    return { ok: true };
  } finally { lock.releaseLock(); }
}

function listarAgendamentos_(limite) {
  var props = PropertiesService.getScriptProperties();
  var lista = linhasAg_().reverse().slice(0, limite).map(function (a) { delete a.linha; return a; });
  var capas = capasDasPecas_(lista.map(function (a) { return a.pecaId; }));
  lista.forEach(function (a) { a.capa = capas[a.pecaId] || null; });
  return { itens: lista, instagramConectado: !!props.getProperty('IG_TOKEN'),
    feedModo: props.getProperty('FEED_MODO') || 'recortar' };
}

// Miniatura (1ª arte do feed, ou do stories) de cada peça, para o calendário da Programação.
function capasDasPecas_(ids) {
  var unicos = ids.filter(function (id, i) { return id && ids.indexOf(id) === i; }), out = {}, porPeca = {};
  for (var i = 0; i < unicos.length; i += 30) {
    var q = '(' + unicos.slice(i, i + 30).map(function (id) { return "'" + id + "' in parents"; }).join(' or ') + ') and trashed = false';
    listar_(q, 'id,name,parents,mimeType,thumbnailLink,createdTime').forEach(function (f) {
      if (!/^image\//.test(f.mimeType || '') || /^perfil\./i.test(f.name)) return;
      var k = f.parents[0], atual = porPeca[k];
      var peso = function (x) { return (/-stories/i.test(x.name) ? '1' : '0') + x.name; };
      if (!atual || peso(f) < peso(atual) || (peso(f) === peso(atual) && f.createdTime > atual.createdTime)) porPeca[k] = f;
    });
  }
  Object.keys(porPeca).forEach(function (k) {
    var f = porPeca[k];
    out[k] = { id: f.id, papel: /-stories/i.test(f.name) ? 'stories' : 'feed',
      url: f.thumbnailLink ? f.thumbnailLink.replace(/=s\d+$/, '=s400') : '' };
  });
  return out;
}

// Artes da peça para publicar (feed/carrossel e stories), por ordem de nome. Aceita nomes livres
// (peças colocadas à mão); stories = nome com "stories" ou formato em pé 9:16.
function artesDaPeca_(pasta) {
  var fs = listar_("'" + pasta.getId() + "' in parents and trashed = false and (mimeType contains 'image/' or mimeType contains 'video/')",
    'id,name,mimeType,createdTime,imageMediaMetadata(width,height),videoMediaMetadata(width,height)').filter(ehMidia_);
  var porNome = {}, videos = 0;
  fs.forEach(function (f) {
    if (/^video\//.test(f.mimeType)) { videos++; return; }
    if (!porNome[f.name] || f.createdTime > porNome[f.name].createdTime) porNome[f.name] = f;   // mais nova ganha
  });
  var feed = [], stories = [];
  Object.keys(porNome).sort().forEach(function (n) {
    (papel_(porNome[n]) === 'stories' ? stories : feed).push({ id: porNome[n].id, nome: n });
  });
  return { feed: feed.slice(0, 10), stories: stories, videos: videos };
}

// Robô: o que já venceu? Marca como PUBLICANDO para não sair duas vezes.
function devidos_() {
  var props = PropertiesService.getScriptProperties();
  if (!props.getProperty('IG_TOKEN')) return { itens: [], aviso: 'Instagram não conectado (IG_TOKEN)' };
  renovarTokenSePreciso_();
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    var agora = Date.now(), out = [];
    linhasAg_().forEach(function (a) {
      if (a.status === 'PUBLICANDO' && agora - new Date(a.em).getTime() > 30 * 60000) {
        atualizarAg_(a.linha, { status: 'ERRO', resultado: 'O robô não terminou em 30 min. Confira no Instagram antes de reagendar.' });
      }
      if (a.status !== 'AGENDADO' || new Date(a.publicarEm).getTime() > agora) return;
      if (agora - new Date(a.publicarEm).getTime() > 2 * 3600000) {   // nunca publica com mais de 2 h de atraso
        atualizarAg_(a.linha, { status: 'ERRO', resultado: 'Passou do horário sem publicar (robô ou Instagram fora do ar). Escolha um novo horário.' });
        return;
      }
      var info;
      try { info = infoPeca_(a.pecaId); } catch (e) { atualizarAg_(a.linha, { status: 'ERRO', resultado: String(e.message) }); return; }
      if (!/^APROVADO/i.test(info.status)) {
        atualizarAg_(a.linha, { status: 'CANCELADO', resultado: 'A peça não está mais aprovada (' + info.status + ')' });
        return;
      }
      var artes = artesDaPeca_(info.pasta);
      var feed = (props.getProperty('FEED_MODO') || 'recortar') === 'manual' ? [] : artes.feed;
      // Stories só saem junto com o feed quando quem aprovou ligou essa opção (ou a peça é só stories).
      var stories = (a.comStories || !artes.feed.length) ? artes.stories : [];
      if (!feed.length && !stories.length) {
        atualizarAg_(a.linha, { status: 'ERRO', resultado: artes.videos
          ? 'Peça em vídeo: o robô ainda não publica vídeos. Publique pelo Instagram.' : 'Nenhuma arte para publicar na pasta.' });
        return;
      }
      var legF = acharLegenda_(listar_("'" + a.pecaId + "' in parents and trashed = false and mimeType = 'text/plain'", 'id,name'));
      atualizarAg_(a.linha, { status: 'PUBLICANDO', em: new Date() });
      out.push({ id: a.id, titulo: a.titulo, legenda: legF ? DriveApp.getFileById(legF.id).getBlob().getDataAsString('UTF-8').trim() : '',
        feed: feed, stories: stories, recorteFeed: '4:5' });
    });
    return { itens: out };
  } finally { lock.releaseLock(); }
}

// Dois tipos de token: "IG..." (login do Instagram, graph.instagram.com) ou "EA..." (login unificado /
// Facebook Login for Business, graph.facebook.com). No segundo, "/me/..." vira "/<id da conta do IG>/...".
function tokenFacebook_(token) { return !/^IG/.test(token || ''); }

function igRaw_(metodo, url, params) {
  var opts = { method: metodo, muteHttpExceptions: true };
  if (metodo === 'get') url += '?' + Object.keys(params).map(function (k) { return k + '=' + encodeURIComponent(params[k]); }).join('&');
  else opts.payload = params;
  var r = UrlFetchApp.fetch(url, opts), j = JSON.parse(r.getContentText() || '{}');
  if (r.getResponseCode() >= 400 || j.error) {
    throw new Error('Instagram: ' + ((j.error && (j.error.error_user_msg || j.error.message)) || r.getResponseCode()));
  }
  return j;
}

// Descobre (e guarda) o id da conta do Instagram quando o token é do tipo Facebook.
function igUserId_() {
  var props = PropertiesService.getScriptProperties(), id = props.getProperty('IG_USER_ID');
  if (id) return id;
  var token = props.getProperty('IG_TOKEN'), base = IG.API_FB, achado = null;
  var tentativas = [
    function () { var j = igRaw_('get', base + '/me', { fields: 'id,username', access_token: token }); return j.username ? j.id : null; },
    function () { var j = igRaw_('get', base + '/me/accounts', { fields: 'instagram_business_account{id,username}', access_token: token });
      var c = (j.data || []).filter(function (x) { return x.instagram_business_account; })[0]; return c && c.instagram_business_account.id; },
    function () { var j = igRaw_('get', base + '/me/assigned_instagram_accounts', { fields: 'id,username', access_token: token });
      return (j.data || [])[0] && j.data[0].id; }
  ];
  for (var i = 0; i < tentativas.length && !achado; i++) { try { achado = tentativas[i](); } catch (e) { /* tenta a próxima */ } }
  if (!achado) throw new Error('Não achei a conta do Instagram com este token. Cadastre IG_USER_ID nas Propriedades do script.');
  props.setProperty('IG_USER_ID', String(achado));
  return String(achado);
}

function ig_(metodo, caminho, params) {
  var token = PropertiesService.getScriptProperties().getProperty('IG_TOKEN');
  params = params || {};
  params.access_token = token;
  var base = IG.API;
  if (tokenFacebook_(token)) {
    base = IG.API_FB;
    if (/^\/me(\/|$)/.test(caminho)) caminho = caminho.replace(/^\/me/, '/' + igUserId_());
  }
  return igRaw_(metodo, base + caminho, params);
}

function esperarContainer_(id) {
  for (var i = 0; i < 30; i++) {
    var s = ig_('get', '/' + id, { fields: 'status_code' }).status_code;
    if (s === 'FINISHED') return;
    if (s === 'ERROR' || s === 'EXPIRED') throw new Error('Instagram recusou a imagem (' + s + ')');
    Utilities.sleep(3000);
  }
  throw new Error('Instagram demorou demais para processar a imagem');
}

function publicarContainer_(criacao) {
  esperarContainer_(criacao);
  var m = ig_('post', '/me/media_publish', { creation_id: criacao });
  var link = '';
  try { link = ig_('get', '/' + m.id, { fields: 'permalink' }).permalink || ''; } catch (e) { /* sem link */ }
  return { id: m.id, link: link };
}

// Robô: imagens já em JPG numa URL pública temporária -> publica no Instagram.
function publicar_(b) {
  var a = linhasAg_().filter(function (x) { return x.id === String(b.id); })[0];
  if (!a || a.status !== 'PUBLICANDO') throw new Error('Agendamento não está em publicação');
  var urls = (b.feed || []).concat(b.stories || []);
  urls.forEach(function (u) { if (String(u).indexOf(IG.MIDIA_OK) !== 0) throw new Error('URL de imagem não permitida'); });
  if (!urls.length) throw new Error('Nada para publicar');
  var feitos = [], erros = [];
  try {
    if ((b.feed || []).length === 1) {
      var c = ig_('post', '/me/media', { image_url: b.feed[0], caption: b.legenda || '' }).id;
      feitos.push(publicarContainer_(c));
    } else if ((b.feed || []).length > 1) {
      var filhos = b.feed.slice(0, 10).map(function (u) {
        var id = ig_('post', '/me/media', { image_url: u, is_carousel_item: 'true' }).id;
        esperarContainer_(id);
        return id;
      });
      var car = ig_('post', '/me/media', { media_type: 'CAROUSEL', children: filhos.join(','), caption: b.legenda || '' }).id;
      feitos.push(publicarContainer_(car));
    }
  } catch (e) { erros.push('Feed: ' + e.message); }
  (b.stories || []).forEach(function (u, i) {
    try {
      var s = ig_('post', '/me/media', { image_url: u, media_type: 'STORIES' }).id;
      feitos.push(publicarContainer_(s));
    } catch (e) { erros.push('Stories ' + (i + 1) + ': ' + e.message); }
  });
  var quando = Utilities.formatDate(new Date(), CONFIG.FUSO, 'dd/MM/yyyy HH:mm');
  var link = (feitos[0] || {}).link || '';
  var status = erros.length ? (feitos.length ? 'PARCIAL' : 'ERRO') : 'PUBLICADO';
  atualizarAg_(a.linha, { status: status, resultado: erros.length ? erros.join(' | ') : 'Publicado em ' + quando, link: link });
  if (feitos.length) marcarPublicado_(a.pecaId, quando, feitos, erros);
  return { status: status, publicados: feitos, erros: erros };
}

function registrarFalha_(b) {
  var a = linhasAg_().filter(function (x) { return x.id === String(b.id); })[0];
  if (!a) throw new Error('Agendamento não encontrado');
  atualizarAg_(a.linha, { status: 'ERRO', resultado: String(b.erro || 'Falha no robô').slice(0, 500) });
  return { ok: true };
}

function marcarPublicado_(pecaId, quando, feitos, erros) {
  var info = infoPeca_(pecaId), md = info.md;
  var novo = '**PUBLICADO** em ' + quando + ' (app)';
  md = md.replace(/^(\|\s*Status\s*\|\s*)(.*?)(\s*\|\s*)$/mi, '$1' + novo + '$3');
  var linhas = feitos.map(function (f) { return '- ' + quando + ' · publicado · ' + (f.link || f.id); })
    .concat(erros.map(function (e) { return '- ' + quando + ' · ERRO · ' + e; }));
  if (/^##\s*Publicação \(app\)/mi.test(md)) md = md.replace(/\s*$/, '\n' + linhas.join('\n') + '\n');
  else md = md.replace(/\s*$/, '\n\n## Publicação (app)\n' + linhas.join('\n') + '\n');
  info.file.setContent(md);
}

// Token do Instagram vale 60 dias; renova uma vez por semana (chamado pelo robô).
function renovarTokenSePreciso_() {
  var props = PropertiesService.getScriptProperties();
  var ult = Number(props.getProperty('IG_TOKEN_RENOVADO') || 0);
  if (tokenFacebook_(props.getProperty('IG_TOKEN'))) return;   // token do login unificado não precisa renovar
  if (Date.now() - ult < 7 * 86400000) return;
  try {
    var r = UrlFetchApp.fetch('https://graph.instagram.com/refresh_access_token?grant_type=ig_refresh_token&access_token=' +
      encodeURIComponent(props.getProperty('IG_TOKEN')), { muteHttpExceptions: true });
    var j = JSON.parse(r.getContentText() || '{}');
    if (j.access_token) props.setProperties({ IG_TOKEN: j.access_token, IG_TOKEN_RENOVADO: String(Date.now()) });
  } catch (e) { Logger.log('Renovar token: ' + e); }
}

// Rode no editor depois de colar o IG_TOKEN nas Propriedades do script: confere a conta conectada.
function testarInstagram() {
  var props = PropertiesService.getScriptProperties();
  if (tokenFacebook_(props.getProperty('IG_TOKEN'))) props.deleteProperty('IG_USER_ID');
  var j = ig_('get', '/me', { fields: 'id,username' });
  Logger.log('Instagram conectado: @' + j.username + ' (id ' + j.id + ')');
  PropertiesService.getScriptProperties().setProperty('IG_TOKEN_RENOVADO', '0');
  renovarTokenSePreciso_();
  Logger.log('Token renovado e guardado. Pronto para publicar.');
}

// ---------- Gerar legenda com IA (v1.11) ----------
// Chave SÓ nas Script Properties (o repositório é público): ANTHROPIC_API_KEY (Claude) ou GEMINI_API_KEY (Gemini).
// IA_MODELO opcional (padrão: claude-sonnet-5-6 ou gemini-3.6-flash).
// Regras do cliente: arquivo na pasta raiz do cliente cujo nome contém "legenda" (.md ou .txt), ex.: regras-legenda.md.
function gerarLegenda_(b) {
  var props = PropertiesService.getScriptProperties();
  var chaveClaude = props.getProperty('ANTHROPIC_API_KEY'), chaveGemini = props.getProperty('GEMINI_API_KEY');
  if (!chaveClaude && !chaveGemini) throw new Error('IA não configurada no servidor');
  var peca = pecaPorId_(String(b.pecaId || ''));
  var pastaPeca = Drive.Files.get(peca.id || b.pecaId, { fields: 'id,parents', supportsAllDrives: true });
  var mes = Drive.Files.get(pastaPeca.parents[0], { fields: 'parents', supportsAllDrives: true });
  var raiz = mes.parents[0];
  var regrasF = listar_("'" + raiz + "' in parents and trashed = false and name contains 'legenda'", 'id,name')
    .filter(function (f) { return /\.(md|txt)$/i.test(f.name); })[0];
  var mdF = listar_("'" + (peca.id || b.pecaId) + "' in parents and trashed = false and name = 'PUBLICAR.md'", 'id')[0];
  var t = baixarTextos_([regrasF && regrasF.id, mdF && mdF.id]);
  var regras = (t[0] || '').slice(0, 15000);
  var md = (t[1] || '').replace(/## Respostas de aprovação[\s\S]*$/, '').slice(0, 5000);
  var imgs = (peca.imagens || []).filter(function (i) { return !i.video && i.papel !== 'stories'; });
  if (!imgs.length) imgs = (peca.imagens || []).filter(function (i) { return !i.video; });
  var imagem = null;
  try {
    if (imgs[0]) {
      var blob = DriveApp.getFileById(imgs[0].id).getBlob();
      if (blob.getBytes().length < 4500000 && /image\/(png|jpeg|webp|gif)/.test(blob.getContentType()))
        imagem = { tipo: blob.getContentType(), base64: Utilities.base64Encode(blob.getBytes()) };
    }
  } catch (e) { Logger.log('imagem p/ IA: ' + e); }
  var formato = imgs.length > 1 ? 'carrossel (' + imgs.length + ' cards)' : (imgs[0] && imgs[0].papel === 'stories' ? 'stories' : 'feed');
  var sistema = 'Você escreve legendas de Instagram em português do Brasil para o cliente "' + peca.cliente + '". ' +
    'Responda SOMENTE com o texto final da legenda, pronto para colar, sem título, sem aspas, sem comentários e sem opções alternativas.' +
    (regras ? '\n\nSiga à risca as regras e o tom de voz deste cliente:\n\n' + regras
            : '\n\nTom acolhedor e natural, sem hashtags, no máximo 2 emojis, primeira linha forte com o assunto principal.');
  var pedido = 'Escreva uma nova legenda para esta peça (' + formato + ').' +
    (imagem ? ' A arte está anexada: leia a frase e o contexto dela.' : '') +
    '\n\nTítulo da peça: ' + (peca.titulo || '') +
    (md ? '\n\nInformações da peça (PUBLICAR.md):\n' + md : '') +
    (b.atual ? '\n\nLegenda atual (referência; a nova deve ser diferente e melhor):\n' + String(b.atual).slice(0, 2200) : '') +
    (b.instrucao ? '\n\nPedido de quem está aprovando: ' + String(b.instrucao).slice(0, 300) : '');
  var texto = chaveClaude ? iaClaude_(chaveClaude, props.getProperty('IA_MODELO') || 'claude-sonnet-5-6', sistema, pedido, imagem)
                          : iaGemini_(chaveGemini, props.getProperty('IA_MODELO') || 'gemini-3.6-flash', sistema, pedido, imagem);
  texto = String(texto || '').trim().replace(/^["“]|["”]$/g, '').slice(0, 2200);
  if (!texto) throw new Error('A IA não devolveu texto');
  return { legenda: texto, regras: regrasF ? regrasF.name : '' };
}

function iaClaude_(chave, modelo, sistema, pedido, imagem) {
  var conteudo = [];
  if (imagem) conteudo.push({ type: 'image', source: { type: 'base64', media_type: imagem.tipo, data: imagem.base64 } });
  conteudo.push({ type: 'text', text: pedido });
  var r = UrlFetchApp.fetch('https://api.anthropic.com/v1/messages', {
    method: 'post', contentType: 'application/json', muteHttpExceptions: true,
    headers: { 'x-api-key': chave, 'anthropic-version': '2023-06-01' },
    payload: JSON.stringify({ model: modelo, max_tokens: 1500, system: sistema, messages: [{ role: 'user', content: conteudo }] })
  });
  var j = JSON.parse(r.getContentText() || '{}');
  if (r.getResponseCode() >= 300) throw new Error('Claude: ' + ((j.error && j.error.message) || r.getResponseCode()));
  return (j.content || []).filter(function (c) { return c.type === 'text'; }).map(function (c) { return c.text; }).join('\n');
}

function iaGemini_(chave, modelo, sistema, pedido, imagem) {
  var partes = [];
  if (imagem) partes.push({ inline_data: { mime_type: imagem.tipo, data: imagem.base64 } });
  partes.push({ text: pedido });
  var r = UrlFetchApp.fetch('https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(modelo) + ':generateContent', {
    method: 'post', contentType: 'application/json', muteHttpExceptions: true,
    headers: { 'x-goog-api-key': chave },
    payload: JSON.stringify({ systemInstruction: { parts: [{ text: sistema }] }, contents: [{ role: 'user', parts: partes }] })
  });
  var j = JSON.parse(r.getContentText() || '{}');
  if (r.getResponseCode() >= 300) throw new Error('Gemini: ' + ((j.error && j.error.message) || r.getResponseCode()));
  var c = (j.candidates || [])[0];
  return c && c.content ? (c.content.parts || []).map(function (x) { return x.text || ''; }).join('') : '';
}

// Rode no editor depois de cadastrar a chave: mostra no registro uma legenda de teste (não grava nada).
function testarIA() {
  var props = PropertiesService.getScriptProperties();
  var k = props.getProperty('ANTHROPIC_API_KEY'), g = props.getProperty('GEMINI_API_KEY');
  if (!k && !g) { Logger.log('Nenhuma chave: cadastre ANTHROPIC_API_KEY ou GEMINI_API_KEY nas propriedades do script.'); return; }
  var s = 'Responda só com uma frase curta.', p = 'Diga "IA ligada no app de aprovações" em português.';
  Logger.log(k ? iaClaude_(k, props.getProperty('IA_MODELO') || 'claude-sonnet-5-6', s, p, null)
               : iaGemini_(g, props.getProperty('IA_MODELO') || 'gemini-3.6-flash', s, p, null));
}

// ---------- Gatilho confiável para o robô de publicação (v1.13) ----------
// O agendamento do GitHub ("a cada 5 min") atrasa horas na prática. Este gatilho do Apps Script roda
// de 5 em 5 minutos e, quando há publicação vencida, chama o robô na hora (workflow_dispatch).
// Precisa da propriedade GH_TOKEN (token do GitHub com permissão "Actions: Read and write" só neste repositório).
// Instalar: rode instalarGatilhoPublicar() uma vez no editor.
var GH_REPO = 'zaquedesign/claudin-aprovacao';

function verificarPublicacoes() {
  var props = PropertiesService.getScriptProperties();
  var tok = props.getProperty('GH_TOKEN');
  if (!tok) { Logger.log('Sem GH_TOKEN: não dá para chamar o robô.'); return; }
  var agora = Date.now();
  var vencidas = linhasAg_().filter(function (a) {
    var t = new Date(a.publicarEm).getTime();
    return a.status === 'AGENDADO' && t <= agora && agora - t < 2 * 3600000;
  });
  if (!vencidas.length) return;
  var ult = Number(props.getProperty('GH_DISPARO') || 0);
  if (agora - ult < 4 * 60000) return;   // já chamou há pouco; o robô está rodando
  dispararRobo_(vencidas.length + ' vencida(s)');
}

// Chama o robô de publicação no GitHub agora. Devolve true se o GitHub aceitou.
function dispararRobo_(motivo) {
  var props = PropertiesService.getScriptProperties();
  var tok = props.getProperty('GH_TOKEN'), agora = Date.now();
  if (!tok) return false;
  var r = UrlFetchApp.fetch('https://api.github.com/repos/' + GH_REPO + '/actions/workflows/publicar.yml/dispatches', {
    method: 'post', contentType: 'application/json', muteHttpExceptions: true,
    headers: { Authorization: 'Bearer ' + tok, Accept: 'application/vnd.github+json' },
    payload: JSON.stringify({ ref: 'main' })
  });
  props.setProperty('GH_DISPARO', String(agora));
  Logger.log('Robô chamado (' + motivo + '): HTTP ' + r.getResponseCode() +
    (r.getResponseCode() >= 300 ? ' ' + r.getContentText().slice(0, 200) : ''));
  return r.getResponseCode() < 300;
}

// "Publicar agora" (aba Programação): passa o horário da peça para agora e chama o robô na hora.
function publicarAgora_(b) {
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  var ag;
  try { ag = gravarAgendamento_(String(b.pecaId || ''), new Date(), b.aprovador || '?'); }
  finally { lock.releaseLock(); }
  return { id: ag.id, disparado: dispararRobo_('publicar agora por ' + (b.aprovador || '?')) };
}

function instalarGatilhoPublicar() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'verificarPublicacoes') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('verificarPublicacoes').timeBased().everyMinutes(5).create();
  Logger.log('Gatilho instalado: verificarPublicacoes a cada 5 minutos.' +
    (PropertiesService.getScriptProperties().getProperty('GH_TOKEN') ? '' : ' Falta cadastrar GH_TOKEN.'));
}

// ---------- Curtidas (v1.15) ----------
// O coração no app NÃO aprova nem publica: só registra o que Zaquê/André gostaram, para os agentes criativos.
// Grava em 3 lugares: linha "**Curtido no app por:**" no PUBLICAR.md, aba "Curtidas" na planilha e
// o resumo <cliente>/_curtidas-app.md (lista das peças curtidas, lida pelos agentes antes de criar).
function curtidasDoMd_(md) {
  var m = String(md || '').match(/^\*\*Curtido no app por:\*\*\s*(.*)$/m);
  return m ? m[1].split(',').map(function (x) { return x.trim(); }).filter(String) : [];
}

function curtir_(b) {
  var quem = String(b.aprovador || '');
  if (CONFIG.APROVADORES.indexOf(quem) < 0) throw new Error('Quem está curtindo?');
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    var pasta = DriveApp.getFolderById(String(b.pecaId || ''));
    var arq = pasta.getFilesByName('PUBLICAR.md');
    var file = arq.hasNext() ? arq.next() : criarPublicarManual_(pasta);
    var md = file.getBlob().getDataAsString('UTF-8');
    var lista = curtidasDoMd_(md).filter(function (x) { return x !== quem; });
    if (b.curtiu) lista.push(quem);
    var linha = '**Curtido no app por:** ' + lista.join(', ');
    if (/^\*\*Curtido no app por:\*\*.*$/m.test(md)) md = md.replace(/^\*\*Curtido no app por:\*\*.*$/m, lista.length ? linha : '');
    else if (lista.length) {
      if (/^##\s*Respostas de aprovação/mi.test(md)) md = md.replace(/^(##\s*Respostas de aprovação)/mi, linha + '\n\n$1');
      else md = md.replace(/\s*$/, '\n\n' + linha + '\n');
    }
    file.setContent(md.replace(/\n{3,}/g, '\n\n'));
    var raiz = pasta.getParents().next().getParents().next();
    var titulo = (md.match(/^#\s*PUBLICAR\s*[—-]\s*(.+)$/m) || [])[1] || pasta.getName();
    var sh = abaCurtidas_();
    sh.appendRow([new Date(), raiz.getName(), pasta.getName(), titulo, quem, b.curtiu ? 'CURTIU' : 'DESCURTIU', pasta.getUrl(), pasta.getId()]);
    atualizarResumoCurtidas_(raiz, sh);
    var c = lerCache_();
    if (c) { c.pecas.forEach(function (x) { if (x.id === pasta.getId()) x.curtidas = lista; }); gravarCache_(c); }
    return { curtidas: lista };
  } finally { lock.releaseLock(); }
}

function abaCurtidas_() {
  var ss = planilha_().getParent();
  var sh = ss.getSheetByName('Curtidas');
  if (sh) return sh;
  sh = ss.insertSheet('Curtidas');
  sh.appendRow(['Data/hora', 'Cliente', 'Pasta da peça', 'Título', 'Quem', 'Ação', 'Link', 'ID da peça']);
  sh.setFrozenRows(1);
  sh.getRange('A:A').setNumberFormat('dd/MM/yyyy HH:mm');
  return sh;
}

function atualizarResumoCurtidas_(raiz, sh) {
  var cli = raiz.getName(), por = {};
  sh.getDataRange().getValues().slice(1).forEach(function (r) {
    if (r[1] !== cli) return;
    var k = r[7]; por[k] = por[k] || { pasta: r[2], titulo: r[3], link: r[6], quem: {} };
    por[k].quem[r[4]] = r[5] === 'CURTIU';
  });
  var linhas = Object.keys(por).map(function (k) { var x = por[k];
    var q = Object.keys(x.quem).filter(function (n) { return x.quem[n]; });
    return q.length ? '- ' + x.pasta + ' — ' + x.titulo + ' — curtido por ' + q.join(', ') + ' — ' + x.link : null;
  }).filter(Boolean).sort().reverse();
  var txt = '# Curtidas no app de aprovação — ' + cli + '\n\n' +
    'Peças que Zaquê/André marcaram com o coração. Curtir não é aprovar: mostra o que mais agradou.\n' +
    'Agentes criativos (redator, diretor de arte, gerador de imagem): antes de criar, olhe estas peças (arte, legenda, modelo M#) e puxe o que elas têm em comum.\n\n' +
    (linhas.length ? linhas.join('\n') : '_Nenhuma curtida ainda._') +
    '\n\n_Atualizado automaticamente pelo app em ' + Utilities.formatDate(new Date(), CONFIG.FUSO, 'dd/MM/yyyy HH:mm') + '._\n';
  var it = raiz.getFilesByName('_curtidas-app.md');
  if (it.hasNext()) it.next().setContent(txt); else raiz.createFile('_curtidas-app.md', txt, 'text/markdown');
}


// Confere se o GH_TOKEN funciona: chama o robô agora (ele só publica o que já venceu, então não publica nada antes da hora).
function testarRobo() {
  Logger.log(dispararRobo_('teste manual') ? 'OK: o GitHub aceitou o GH_TOKEN e o robô foi chamado.' : 'FALHOU: confira o GH_TOKEN (permissão Actions: Read and write no claudin-aprovacao).');
}
