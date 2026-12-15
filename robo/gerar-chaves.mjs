// Gera o par de chaves VAPID (rode uma vez: npx -y web-push generate-vapid-keys também serve)
import webpush from 'web-push';
const k = webpush.generateVAPIDKeys();
console.log('VAPID_PUBLICA =', k.publicKey);
console.log('VAPID_PRIVADA =', k.privateKey, '(segredo: só no GitHub > Settings > Secrets)');
