# Atualizar no app as artes editadas no Claude Design

Tarefa agendada do Claudin (sessão nova a cada execução, na nuvem). Objetivo: quando o Zaquê
edita a arte de uma peça **aguardando aprovação** no canvas do Claude Design, os PNGs da peça no
Drive são trocados pela versão nova, e o app de aprovações mostra a arte atualizada.

Regras:
- Só peças com Status AGUARDANDO no PUBLICAR.md. Nunca mexer em peça aprovada/reprovada.
- Nunca editar, mover ou apagar arquivos no Drive. Só **criar** o PNG novo com o mesmo nome na
  pasta da peça. O backend do app (Apps Script) usa o mais novo e move o antigo para
  `<cliente>/REMAKE/<pasta-da-peça>_vNN` (regra REMAKE).
- Nunca publicar nada nas redes, nunca alterar o canvas.
- Se nada mudou, terminar em silêncio (sem mensagem).

## 1. Peças aguardando, com canvas

1. Google Drive `search_files`: pastas `REMAKE` dentro da HUB IA
   (`title = 'REMAKE' and mimeType = 'application/vnd.google-apps.folder' and '1ZfTSQm0NBnzvz7Uut4eVmOH74xVEFYvh' in ancestors`).
2. `search_files`: `title = 'PUBLICAR.md' and fullText contains 'AGUARDANDO' and '1ZfTSQm0NBnzvz7Uut4eVmOH74xVEFYvh' in ancestors`
   e, para cada REMAKE, `and not '<id-do-REMAKE>' in ancestors`. Página por página.
3. Para cada PUBLICAR.md: `read_file_content`. Confirme que a linha `| Status |` diz AGUARDANDO e
   pegue o link `https://claude.ai/artifact/...` da linha `| Canvas editável |`. Sem link: pule.
4. Liste a pasta da peça (`parentId = '<pasta>'`): guarde id, título e `createdTime` dos PNGs.

## 2. O canvas foi editado desde a última checagem?

O estado fica no arquivo `_claudin-canvas-estado.json` na pasta HUB IA
(`1ZfTSQm0NBnzvz7Uut4eVmOH74xVEFYvh`), criado por esta tarefa:
`{"<slug>": {"versao": "...", "impressao": "<sha256s dos arquivos project/ + ids dos assets>", "pasta": "<id>"}}`.
Se não existir, crie com `create_file` (texto, `disableConversionToGoogleType` true). Atualize com `update_file`.

Para cada peça:
1. `mcp__claude-artifacts__get_artifact` com o link → `slug` e `version`.
2. `version` igual à do estado: nada mudou, pule.
3. Diferente (ou peça nova): `list_files` → impressão = os `sha256` dos arquivos cujo path começa com
   `project/` (em ordem de path) + `list_assets` → ids. Atenção: a versão também muda quando o
   Claude Design se atualiza; por isso compare a impressão, não só a versão.
   - Peça nova no estado: só grave versão e impressão (linha de base). **Não exporte.**
   - Impressão igual: só atualize a versão.
   - Impressão diferente: é edição de verdade → candidata.
Grave o estado no fim (também quando nada mudou de verdade).
Nenhuma candidata: encerre aqui, em silêncio.

## 3. Exportar as pranchas (só candidatas)

Siga o skill `artifact-emulator` (/mnt/skills/examples/artifact-emulator/SKILL.md):
- Passo 1 (uma vez): `emulator_caller_answers`, `bootstrap.py` (e `emulator_files` se pedir).
  Guarde a linha JSON que ele imprime.
- Passo 2, sem a ferramenta Artifact: `emulator_type_files` com o slug → `type_files.py`.
  Pasta vazia `mktemp -d -p <workDir>` = PROJECT; `list_files` + `read_file` (paths) dos arquivos
  `project/*` → `ds_files.py --all` (como o skill manda) para preencher PROJECT.
- Uploads: `uploads.py`, `list_assets`, `read_asset` (max_bytes 4194304) dos ids que faltarem.
- Baixe o script: `curl -fsSL https://raw.githubusercontent.com/zaquedesign/claudin-aprovacao/main/exportador/exportar_canvas.py -o <workDir>/exportar_canvas.py`
  (e `comparar.py` do mesmo lugar) e rode:

```
/usr/bin/python3 -I <workDir>/exportar_canvas.py --boot '<linha JSON do bootstrap>' \
  --type-files <typeFiles> --project <PROJECT> --uploads <uploads> --contract <contract> --out <workDir>/saida-<slug>
```

Ele abre cada prancha sozinha no tamanho real e grava `01.png`, `01-stories.png`, `02.png`…
(ordem do canvas.json; prancha alta = stories). Olhe os PNGs antes de seguir.

## 4. Trocar no Drive

Para cada PNG exportado **cujo nome já existe na pasta da peça** (nunca crie nomes novos):
1. `download_file_content` do PNG atual, salve e rode `comparar.py NOVO ATUAL`.
2. Se `trocar` for true: Google Drive `create_file` com `parentId` = pasta da peça, `title` = mesmo
   nome, `contentMimeType` `image/png`, `disableConversionToGoogleType` true e `base64Content`
   = `sha256:<sha256 do arquivo>:<caminho absoluto>`. O arquivo precisa estar em `/home/user/`
   (de /tmp ou /opt o envio por referência é recusado): copie antes para `/home/user/envio/`.

## 5. Avisar

Só se trocou alguma arte: uma mensagem curta (português) dizendo quais peças foram atualizadas
(título da peça e arquivos), para o Zaquê saber que o app já mostra a versão nova.
