// Robô de notificação: roda no GitHub Actions (ver .github/workflows/notificar.yml).
import webpush from 'web-push';

const { API_URL, API_TOKEN, VAPID_PUBLICA, VAPID_PRIVADA } = process.env;
if (!API_URL || !API_TOKEN || !VAPID_PUBLICA || !VAPID_PRIVADA) {
  console.log('Faltam segredos (API_URL, API_TOKEN, VAPID_PUBLICA, VAPID_PRIVADA).');
  process.exit(0);
}
webpush.setVapidDetails('https://github.com/', VAPID_PUBLICA, VAPID_PRIVADA);

const get = await fetch(`${API_URL}?action=push-estado&token=${encodeURIComponent(API_TOKEN)}`);
const j = await get.json();
if (!j.ok) throw new Error(j.erro);
const { count, anterior, inscricoes } = j.data;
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
