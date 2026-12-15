// Robô de notificação: roda no GitHub Actions (ver .github/workflows/notificar.yml).
import webpush from 'web-push';

const { API_URL, API_TOKEN } = process.env;
if (!API_URL || !API_TOKEN) {
  console.log('Faltam os segredos API_URL e API_TOKEN (GitHub > Settings > Secrets and variables > Actions).');
  process.exit(0);
}

const get = await fetch(`${API_URL}?action=push-estado&token=${encodeURIComponent(API_TOKEN)}`);
const j = await get.json();
if (!j.ok) throw new Error(j.erro);
const { count, anterior, inscricoes, vapid } = j.data;

// 1ª execução: gera as chaves de notificação e guarda no backend (nunca no repositório).
if (!vapid) {
  const k = webpush.generateVAPIDKeys();
  await fetch(API_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain' },
    body: JSON.stringify({ action: 'vapid-salvar', token: API_TOKEN, pub: k.publicKey, priv: k.privateKey }) });
  console.log('Chaves de notificação criadas.');
  process.exit(0);
}
webpush.setVapidDetails('https://github.com/zaquedesign/claudin-aprovacao', vapid.pub, vapid.priv);
console.log(`Pendentes: ${count} (antes: ${anterior}); inscrições: ${inscricoes.length}`);
if (count <= anterior) process.exit(0);

const novas = count - anterior;
const payload = JSON.stringify({
  count,
  titulo: count === 1 ? '1 publicação aguardando aprovação' : `${count} publicações aguardando aprovação`,
  corpo: novas === 1 ? 'Chegou 1 peça nova. Toque para ver.' : `Chegaram ${novas} peças novas. Toque para ver.`
});
const mortas = [];
for (const s of inscricoes) {
  try { await webpush.sendNotification(s.inscricao, payload, { TTL: 3600 }); }
  catch (e) {
    console.log('Falha para', s.aprovador, e.statusCode);
    if (e.statusCode === 404 || e.statusCode === 410) mortas.push(s.inscricao.endpoint);
  }
}
if (mortas.length) {
  await fetch(API_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain' },
    body: JSON.stringify({ action: 'desinscrever', token: API_TOKEN, endpoints: mortas }) });
}
