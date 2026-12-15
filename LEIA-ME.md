# Aprovações · Claudin

App instalável (PWA) para Isaac e André aprovarem as publicações dos clientes.
Mostra cada peça como ficará no Instagram (arte, carrossel, stories e legenda), com
**Aprovado / Alterações / Não aprovado**, campo de **considerações** e badge vermelho com o
número de pendências no ícone.

Feito pelo agente `desenvolvedor-ux-ui` do time Claudin.

## Como funciona

```
Google Drive (HUB IA/CLIENTES/<cliente>/<AAAA-MM>/<peça>/PUBLICAR.md + artes + legenda.txt)
        │  lê peças com Status "AGUARDANDO APROVAÇÃO"
        ▼
Backend Google Apps Script (roda como zaquedesign80)  ◄──── App (GitHub Pages) no celular/PC
        │  grava a resposta                                      ▲ badge + push
        ▼                                                         │
PUBLICAR.md da peça (Status + "Respostas de aprovação")   Robô GitHub Actions (a cada 10 min)
Planilha "Aprovações (app)" em HUB IA/CLIENTES  ──► Claudin lê e dá sequência (REMAKE, nova versão)
```

- Peça pendente = `PUBLICAR.md` com `| Status | **AGUARDANDO APROVAÇÃO** … |`.
- Ao responder, o Status vira `**APROVADO** por Isaac em 15/12/2026 14:30` (ou `NÃO APROVADO` /
  `ALTERAÇÕES SOLICITADAS`), as considerações entram no fim do PUBLICAR.md e uma linha vai para a
  planilha **Aprovações (app)** com a coluna "Processado pelo Claudin" vazia.
- Basta um aprovador (Isaac **ou** André). Depois da resposta, a peça some para os dois.
- Para a peça voltar ao app (nova versão), o Claudin põe o Status de novo em `AGUARDANDO APROVAÇÃO`.

## Arquivos
| Caminho | O que é |
| --- | --- |
| `index.html`, `app.css`, `app.js` | o app |
| `sw.js`, `manifest.webmanifest`, `icons/` | instalação, badge, notificações, offline |
| `apps-script/Code.gs`, `apps-script/appsscript.json` | backend (copiar para o Google Apps Script) |
| `robo/` + `.github/workflows/notificar.yml` | robô que manda o push quando chegam peças novas |
| `ux.md` | decisões de UX/UI |

Nada secreto fica neste repositório: o link do backend e o token ficam só no aparelho de quem usa
e nos *Secrets* do GitHub (`API_URL`, `API_TOKEN`). As chaves de notificação são geradas pelo robô
na 1ª execução e guardadas nas propriedades do Apps Script.

## Demonstração
Abra `…/?demo` (dados de exemplo, nada é enviado).

## Testado (2026-12-15)
Fluxo completo em modo demo em 390 px (celular) e 1280 px (PC): carregar, trocar feed/stories,
passar carrossel, "mais" da legenda, escolher decisão, considerações obrigatórias em
Alterações/Não aprovado, enviar, card sai, contador e badge atualizam, aba Respondidas, tela vazia.
Sem erros no console. Backend validado por sintaxe; precisa do teste real após a implantação.
