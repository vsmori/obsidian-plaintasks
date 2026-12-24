# Publicação na lista de plugins da comunidade do Obsidian

Situação: **não submetido**. Este documento registra o que falta para submeter, levantado em 2026-12-24 sobre a versão 1.2.0. Nada do que está aqui foi aplicado ao código.

As regras abaixo vêm do que se conhecia do processo naquela data e podem ter mudado. Antes de submeter, releia as *Developer policies* e as *Plugin guidelines* na documentação do Obsidian (https://docs.obsidian.md).

## Como é o processo

1. Abrir um pull request em [`obsidianmd/obsidian-releases`](https://github.com/obsidianmd/obsidian-releases) acrescentando o plugin ao fim de `community-plugins.json`.
2. Um bot valida o manifest, a release e o repositório automaticamente.
3. A equipe do Obsidian revisa o código à mão e pede ajustes. Essa etapa costumava levar de semanas a alguns meses, com uma ou duas rodadas de correção.

## O que já está pronto

- Release no GitHub com `main.js`, `styles.css` e `manifest.json` anexados.
- Tag igual à versão, sem o prefixo "v" (`1.2.0`).
- `LICENSE` e `README.md` na raiz.
- O nome está livre: em 2026-12-24 a lista tinha 12.132 plugins e nenhum com "PlainTasks" no id, no nome ou na descrição.

## O que falta ajustar

| Ponto | Situação atual | O que fazer |
| --- | --- | --- |
| Id do plugin | `obsidian-plaintasks` | Trocar para `plaintasks`: a validação rejeita ids novos que contêm "obsidian". Muda o nome da pasta de instalação e o `PLUGIN_ID` do `install.sh`. |
| Descrição no `manifest.json` | Cita "Obsidian" e "plugin" | Reescrever sem essas palavras, terminando com ponto final. |
| Autor | `author` vazio; `authorUrl` e `fundingUrl` vazios | Preencher `author` e remover os campos vazios. |
| `minAppVersion` | `0.15.0` | Subir para a versão real: o código usa `vault.getFileByPath`, que só existe em versões bem mais novas do Obsidian. Atualizar também o `versions.json`. |
| Atalhos padrão | Seis comandos com tecla padrão; `Mod+D` e `Mod+Enter` colidem com comandos nativos | As diretrizes pedem para não definir teclas padrão. É o ponto mais provável de objeção. Ver a decisão abaixo. |
| Idioma | README e avisos (`Notice`) em português; configurações em inglês | Para a lista pública o esperado é inglês, pelo menos no README e na interface. |
| Tela de configurações | Cabeçalho "PlainTasks — Configurações" criado com `createEl("h2")` | Remover: a diretriz é não repetir o nome do plugin como cabeçalho. |
| README | A seção de instalação trata a lista da comunidade como disponível | Ajustar quando o plugin for aceito. |

## Decisão em aberto: atalhos padrão

Sem teclas padrão, quem instalar pela lista da comunidade terá de atribuir os atalhos à mão em **Settings → Hotkeys**, e o plugin perde a experiência de "instalou e funciona".

Um caminho intermediário é remover as teclas padrão do código e manter o `install.sh` configurando o `hotkeys.json` para quem instala localmente. Hoje o script só libera as duas teclas em conflito; ele passaria a também atribuir as teclas do plugin.

## Esforço estimado

Os ajustes da tabela são algumas horas de trabalho. A espera pela revisão é a parte longa.
