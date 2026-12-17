// Robô de publicação: roda no GitHub Actions a cada 5 min (ver .github/workflows/publicar.yml).
// 1) pergunta ao backend o que já passou da hora (devidos)
// 2) baixa as artes, converte para JPG (o Instagram só aceita JPG) e, só se a arte do feed for mais alta que 4:5, recorta pelo centro (proteção)
// 3) hospeda os JPG por alguns minutos no branch "midia" deste repositório (URL pública direta)
// 4) pede ao backend para publicar (o token do Instagram fica só no Apps Script)
// 5) apaga os JPG do branch
import sharp from 'sharp';

const { API_URL, API_TOKEN, GITHUB_TOKEN, GITHUB_REPOSITORY } = process.env;
if (!API_URL || !API_TOKEN) { console.log('Faltam os segredos API_URL e API_TOKEN.'); process.exit(0); }
const RAMO = 'midia';
const gh = (caminho, opts = {}) => fetch(`https://api.github.com/repos/${GITHUB_REPOSITORY}${caminho}`, {
  ...opts, headers: { Authorization: `Bearer ${GITHUB_TOKEN}`, Accept: 'application/vnd.github+json', ...(opts.headers || {}) }
});
const api = async (action, extra = {}) => {
  const r = await fetch(`${API_URL}?action=${action}&token=${encodeURIComponent(API_TOKEN)}` +
    Object.entries(extra).map(([k, v]) => `&${k}=${encodeURIComponent(v)}`).join(''));
  const j = await r.json(); if (!j.ok) throw new Error(j.erro); return j.data;
};
const post = async (action, body) => {
  const r = await fetch(API_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain' },
    body: JSON.stringify({ action, token: API_TOKEN, ...body }) });
  const j = await r.json(); if (!j.ok) throw new Error(j.erro); return j.data;
};

const { itens, aviso } = await api('devidos');
if (aviso) console.log(aviso);
console.log(`Publicações vencidas: ${itens.length}`);
if (!itens.length) process.exit(0);

// garante o branch "midia" (criado a partir do main na 1ª vez)
if ((await gh(`/git/ref/heads/${RAMO}`)).status === 404) {
  const main = await (await gh('/git/ref/heads/main')).json();
  await gh('/git/refs', { method: 'POST', body: JSON.stringify({ ref: `refs/heads/${RAMO}`, sha: main.object.sha }) });
}

async function paraJpg(arte, recortar45) {
  const { base64 } = await api('imagem', { id: arte.id });
  let img = sharp(Buffer.from(base64, 'base64')).flatten({ background: '#ffffff' });
  const { width, height } = await img.metadata();
  if (recortar45 && height / width > 1.25 + 1e-3) {           // mais alto que 4:5 -> corta igual em cima e embaixo
    const h = Math.round(width * 1.25), top = Math.round((height - h) / 2);
    img = img.extract({ left: 0, top, width, height: h });
  }
  return img.jpeg({ quality: 92, chromaSubsampling: '4:4:4' }).toBuffer();
}

async function hospedar(caminho, buf) {
  const r = await gh(`/contents/${caminho}`, { method: 'PUT', body: JSON.stringify({
    message: `mídia temporária ${caminho}`, branch: RAMO, content: buf.toString('base64') }) });
  const j = await r.json();
  if (!r.ok) throw new Error(`GitHub: ${j.message}`);
  const url = `https://raw.githubusercontent.com/${GITHUB_REPOSITORY}/${j.commit.sha}/${caminho}`;
  for (let i = 0; i < 20; i++) {                               // espera a URL responder
    const h = await fetch(url, { method: 'HEAD' });
    if (h.ok) return { url, sha: j.content.sha };
    await new Promise(s => setTimeout(s, 3000));
  }
  throw new Error('A imagem temporária não ficou disponível');
}

for (const it of itens) {
  const hospedados = [];
  try {
    const feed = [], stories = [];
    for (const [i, a] of it.feed.entries()) {
      const h = await hospedar(`tmp/${it.id}/${String(i + 1).padStart(2, '0')}.jpg`, await paraJpg(a, true));
      hospedados.push(h); feed.push(h.url);
    }
    for (const [i, a] of it.stories.entries()) {
      const h = await hospedar(`tmp/${it.id}/${String(i + 1).padStart(2, '0')}-stories.jpg`, await paraJpg(a, false));
      hospedados.push(h); stories.push(h.url);
    }
    const r = await post('publicar', { id: it.id, legenda: it.legenda, feed, stories });
    console.log(`${it.titulo}: ${r.status}`, r.erros.join(' | '));
  } catch (e) {
    console.log(`${it.titulo}: ERRO ${e.message}`);
    await post('falhou', { id: it.id, erro: e.message }).catch(() => {});
  } finally {
    for (const h of hospedados) {                              // apaga as imagens temporárias
      const caminho = h.url.split(`/${GITHUB_REPOSITORY}/`)[1].split('/').slice(1).join('/');
      await gh(`/contents/${caminho}`, { method: 'DELETE', body: JSON.stringify({
        message: `remove ${caminho}`, branch: RAMO, sha: h.sha }) }).catch(() => {});
    }
  }
}
