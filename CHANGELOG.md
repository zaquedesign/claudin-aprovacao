# Changelog
## v1.15 — Curtir (28/12/2026)
- Coração estilo Instagram embaixo da arte (Pendentes e peça reaberta). Não aprova nem publica: registra quem curtiu. Backend curtir grava "**Curtido no app por:**" no PUBLICAR.md, aba "Curtidas" na planilha e o resumo <cliente>/_curtidas-app.md para os agentes criativos. FORMATO_CACHE 8.

## v1.14 — Publicar agora (27/12/2026)
- Na aba Programação, o card do dia ganha "Publicar agora" (peças aprovadas, agendadas ou com erro). Pede um 2º toque de confirmação. Backend publicar-agora passa o horário para agora e chama o robô na hora (precisa de GH_TOKEN).

## v1.13 — Publicação no horário (27/12/2026)
- O cron do GitHub ("a cada 5 min") estava rodando só a cada 4–6 h, e a Sagrada Família (27/12 9h) atrasou. Novo gatilho do Apps Script (verificarPublicacoes, a cada 5 min) chama o robô por workflow_dispatch quando há publicação vencida. Precisa de GH_TOKEN nas propriedades; instalar com instalarGatilhoPublicar(). O cron do GitHub continua como reserva.

## v1.12.2 — Botão "PUBLICAR FORA DO APP" (24/12/2026)
- Só o texto do botão em Pendentes; etiqueta e status continuam "PUBLICADO FORA DO APP".

## v1.12.1 — Texto "PUBLICADO FORA DO APP" (24/12/2026)
- Botão e etiqueta passam a dizer "PUBLICADO FORA DO APP" (peças marcadas antes com "PUBLICADO (fora do app)" continuam reconhecidas como publicadas).

## v1.12 — Marcar peça já publicada por fora do app (24/12/2026)
- No card de Pendentes, "Já publiquei por fora do app" (com confirmação). A peça sai de Pendentes e vai para Respondidas como "PUBLICADO (fora do app)".
- Backend: decisão PUBLICADO_FORA grava esse Status no PUBLICAR.md e na planilha, cancela qualquer agendamento da peça e, por ter "PUBLICADO" no status, a peça fica só para consulta (não reabre nem agenda).

## v1.11 — Gerar legenda com IA (24/12/2026)
- Em "Editar legenda", botão "✨ Gerar com IA" (com pedido opcional, ex.: "mais curta"). A sugestão aparece à parte: "Usar esta" coloca na legenda, "Gerar outra" ou "Descartar".
- Backend: ação gerar-legenda. Lê a arte, o PUBLICAR.md e as regras do cliente (arquivo com "legenda" no nome, .md/.txt, na pasta raiz do cliente; VPT: regras-legenda.md). IA: ANTHROPIC_API_KEY (Claude, padrão claude-sonnet-5-6) ou GEMINI_API_KEY nas propriedades do script; IA_MODELO opcional. testarIA() no editor confere a chave.

## v1.10 — Anexar imagem nas alterações (24/12/2026)
- Em "Alterações", dá para anexar uma imagem para o feed e outra para os stories (ex.: a foto que deve entrar no fundo). O app reduz para até 2400 px (JPEG) e envia junto com a resposta.
- Backend: anexos vão para a subpasta anexos-app/ da peça (fora da lista de artes) e aparecem no PUBLICAR.md, abaixo da resposta, como "ANEXO (imagem nova para o feed/os stories)" com o link; a planilha também recebe o link. Com imagem anexada, o texto das considerações é opcional.

## v1.9.5 — "Manter conectado" mais resistente (23/12/2026)
- A sessão também fica num cookie de 1 ano: se o navegador do celular apagar os dados do site, o app continua conectado. O app pede ao navegador armazenamento persistente.
- Link de acesso antigo (favorito/atalho com #api=…&token=…) não derruba mais a sessão aberta com senha.
- Antes de pedir login de novo por "Acesso negado", o app confere a sessão mais uma vez.

## v1.9.4 — Deslizar o carrossel em tela cheia (23/12/2026)
- Ao abrir uma arte de carrossel em tela cheia, dá para deslizar com o dedo para a próxima e para a anterior (contador "2 / 5"; no computador, setas na tela e do teclado). Voltar/avançar reabre na arte onde parou.

## v1.9.3 — Setas voltar e avançar (23/12/2026)
- As setas do navegador (e o voltar do Android) agora funcionam dentro do app: fecham e reabrem a arte em tela cheia e a peça aberta para edição, voltam para a aba anterior e para a tela de clientes.

## v1.9.2 — Manter conectado (18/12/2026)
- Login com a opção "Manter conectado neste aparelho" (marcada por padrão): a sessão fica salva por 1 ano e o app abre direto, sem pedir senha. Desmarcada, a sessão dura até fechar o app (no máximo 12 h). No Chrome/Android, o navegador também oferece guardar a senha.
- Olhinho para mostrar/ocultar a senha.

## v1.9.1 — Senhas: provisória, alterar e esqueci a senha (18/12/2026)
- Senha digitada à mão nas Propriedades do script (SENHA_ZAQUE, SENHA_ANDRE) vale como provisória: no primeiro login o app pede uma senha nova (8+ caracteres, letras e números), que passa a ser guardada criptografada.
- Menu > "Alterar senha".
- "Primeiro acesso ou esqueci a senha": código de 6 dígitos enviado para o e-mail das propriedades EMAIL_ZAQUE / EMAIL_ANDRE (vale 15 min; 3 pedidos e 5 tentativas a cada 15 min). Precisa rodar autorizarEmail() uma vez no editor.
- O app sempre começa pelo login.

## v1.9 — Login e escolha do cliente (18/12/2026)
- Tela de login: Zaquê ou André, cada um com a própria senha (propriedades SENHA_ZAQUE e SENHA_ANDRE no Apps Script). A sessão vale 90 dias; trocar a senha derruba as sessões antigas. 5 senhas erradas seguidas bloqueiam por 15 minutos.
- Depois do login aparece a tela "Clientes", com nome e foto de perfil (perfil.png da pasta do cliente no Drive) e quantas peças aguardam. O app mostra só o conteúdo do cliente escolhido (Pendentes, Respondidas e Programação). Tocar no nome do cliente no topo volta para a escolha.
- Os clientes são as pastas de HUB IA/CLIENTES no Drive. Os links de acesso antigos continuam funcionando.

## v1.8.1 — Data/hora ao reabrir peça aprovada (17/12/2026)
- Ao abrir para edição uma peça aprovada, o card já vem em "Aprovado" com o campo de data/hora programado. Se ainda não foi publicada, a data e o horário podem ser alterados. Se já foi publicada, o campo mostra quando saiu, em cinza e desabilitado.

## v1.8 — Miniaturas, reabrir para edição e Programação só com aprovadas (17/12/2026)
- Respondidas: cada card (respostas e publicações agendadas) mostra a miniatura da arte à esquerda. Tocar no card mostra o botão "Abrir para edição", que abre a peça no mesmo formato do card de Pendentes (preview, legenda editável, decisão e agendamento). Uma nova decisão substitui a anterior; se a peça tinha horário, o agendamento antigo é cancelado e vale o novo. Peça já publicada abre só para consulta.
- Programação: mostra só publicações aprovadas (agendadas, publicadas, com erro e aprovadas ainda sem horário, na data da pasta). Cada item do dia tem "Abrir para edição".
- Dias com várias publicações: mosaico de miniaturas (2 = lado a lado; 3 ou mais = grade 2×2) com um selo laranja com a quantidade.
- Backend: ação `peca` (uma peça por id, com o agendamento ativo), `reabrir` na resposta e `pecaId`/`capa` no histórico.

## v1.7 — Stories à parte, legenda editável, peças manuais e vídeos (17/12/2026)
- Agendamento publica só o feed; os stories saem junto apenas com a opção "Publicar os stories junto, no mesmo horário" ligada (coluna "Stories junto" na aba Agendamentos). Peça só de stories continua saindo normalmente.
- "Editar legenda" no card: a legenda nova é gravada no legenda.txt da peça ao enviar a decisão (registro "LEGENDA EDITADA NO APP" no PUBLICAR.md).
- Peças colocadas à mão na pasta do mês (sem PUBLICAR.md, com artes ou vídeos) aparecem em Pendentes com a etiqueta "Adicionada na pasta"; o PUBLICAR.md é criado na primeira resposta. Nomes livres: stories = nome com "stories"/"story" ou imagem em pé 9:16; legenda = legenda.txt ou o primeiro .txt da pasta.
- Reels e stories em vídeo aparecem com capa e botão de play (toca no app até 15 MB; acima disso, prévia do Google Drive). O robô ainda não publica vídeos: marca erro com aviso para publicar pelo Instagram.

## v1.6 — Programação e preview na proporção da arte (16/12/2026)
- O quadro do preview acompanha a proporção real da arte (1080×1350 ou 1080×1440), sem faixa preta.
- Nova aba Programação: calendário do mês com miniatura de cada publicação (agendadas, publicadas, com erro e as que aguardam aprovação na data sugerida). Toque no dia para ver os detalhes.
- Backend: agendamentos trazem a miniatura (capa) da peça.

## v1.5 — Agendamento e publicação no Instagram (15/12/2026)
- Ao aprovar, quem aprova escolhe data e hora (padrão: "Data/horário" do PUBLICAR.md). Aba Respondidas mostra as publicações agendadas, com "Mudar horário" e "Cancelar".
- Backend: aba "Agendamentos" na planilha de aprovações; ações agendamentos, devidos, agendar, cancelar-agendamento, publicar, falhou.
- Robô GitHub Actions "Publicar no Instagram" (a cada 5 min): converte para JPG, hospeda temporariamente no ramo `midia` e publica feed, carrossel e stories pela API do Instagram com login do Instagram. Recorte central 4:5 só como proteção, quando a arte do feed é mais alta que 4:5 (artes em 4:5 saem inteiras; o aviso das faixas só aparece nesse caso).
- Token do Instagram só nas Propriedades do script (IG_TOKEN), renovado automaticamente toda semana. FEED_MODO=manual faz o robô publicar só os stories.

## v1.4 — Foto de perfil do cliente na prévia (15/12/2026)
- A prévia estilo Instagram usa a foto de perfil do cliente: arquivo `perfil.png` (ou .jpg) na pasta raiz do cliente no Drive (HUB IA/CLIENTES/<cliente>/). Sem esse arquivo, aparecem as iniciais.
- Exportador: arquivos enviados ao Drive por referência precisam estar em /home/user.

## v1.3 · 2026-12-15
- Peça alterada volta na hora para Pendentes: o backend detecta mudanças no Drive antes de usar o cache.
- Nova versão mostra o selo "Versão N" e o que foi pedido nas respostas anteriores.

## v1.2 · 2026-12-15
- No PC, o lápis abre o arquivo editável direto no app Claude desktop (Claude Design); no celular, o canvas no navegador.

## v1.1 · 2026-12-15
- Botão redondo (lápis) no canto da arte abre o canvas da peça no Claude Design (linha "Canvas editável" do PUBLICAR.md).

## v1 · 2026-12-15
- Primeira versão: lista de pendências, prévia Instagram (feed, carrossel, stories), decisão
  com considerações, aba Respondidas, badge no ícone, notificações push via GitHub Actions,
  backend Apps Script lendo/gravando PUBLICAR.md e planilha de respostas, modo demonstração.
