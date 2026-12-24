# PlainTasks para Obsidian

Um plugin de lista de tarefas opinativo para o [Obsidian](https://obsidian.md), inspirado no aclamado plugin [PlainTasks](https://packagecontrol.io/packages/PlainTasks) do SublimeText.

Gerencie suas tarefas diretamente dentro das suas notas Markdown usando símbolos de texto simples, atalhos de teclado e arquivamento automático — tudo sem sair do seu vault.

---

## Funcionalidades

| Funcionalidade | Descrição |
| --- | --- |
| **Nova tarefa** | Transforma a linha atual em tarefa pendente, ou cria uma nova tarefa abaixo se a linha já for uma tarefa |
| **Converter listas** | Converte checkboxes e bullets do Markdown (`- [ ]`, `- item`) em tarefas do PlainTasks |
| **Alternar para concluída** | Marca uma tarefa como concluída (ou desfaz para pendente) |
| **Alternar para cancelada** | Marca uma tarefa como cancelada (ou desfaz para pendente) |
| **Arquivar** | Move todas as tarefas concluídas/canceladas para um arquivo de arquivo separado |
| **Tags** | Destaca `@critical`, `@high`, `@low`, `@due(…)`, `@today` e qualquer `@tag` livre, no editor e no modo leitura |
| **Projetos** | Uma linha terminada em `:` vira cabeçalho de projeto; o arquivamento registra `@project(…)` em cada tarefa |
| **Prioridade alta** | Põe ou tira `@high` da tarefa com um atalho |
| **Notas** | Linhas indentadas abaixo de uma tarefa são comentários dela, e acompanham a tarefa no arquivamento |
| **Replanejar** | Põe ou tira `@replan` da tarefa com um atalho, para marcar o que precisa ser replanejado |
| **Timestamps** | Adiciona automaticamente `@done(…)` ou `@cancelled(…)` com data e hora |
| **Configurações** | Nome do arquivo de destino, formato de data e ativação de timestamp configuráveis |

---

## Formato das Tarefas

O PlainTasks usa três símbolos Unicode para representar os estados das tarefas:

| Símbolo | Significado |
| --- | --- |
| `☐` | Tarefa pendente |
| `✔` | Tarefa concluída |
| `✘` | Tarefa cancelada |

**Exemplo de nota:**

```markdown
☐ Comprar mantimentos
☐ Escrever relatório semanal
✔ Ligar para o dentista @done(2025-03-10 14:30)
✘ Reservar voo para Paris @cancelled(2025-03-09 09:00)
```

Tudo é texto puro: o plugin não guarda nenhum estado fora do arquivo. Uma nota editada fora do Obsidian (em outro editor, ou por um script via Git) continua funcionando, desde que siga o mesmo formato.

---

## Tags

Tags são palavras iniciadas por `@`, com um valor opcional entre parênteses, em qualquer posição de uma linha de tarefa ou de um cabeçalho de projeto. Elas são destacadas no editor e no modo leitura.

| Tag | Significado | Destaque |
| --- | --- | --- |
| `@critical` | Prioridade crítica | Vermelho |
| `@high` | Prioridade alta | Laranja |
| `@low` | Prioridade baixa | Cinza |
| `@due(AAAA-MM-DD)` | Data de vencimento (aceita também `AAAA-MM-DD HH:mm`) | Ciano; **vermelho** quando a data já passou e a tarefa ainda está pendente |
| `@today` | Tarefa para hoje | Amarelo |
| `@replan` | Tarefa marcada para replanejar | Roxo |
| `@done(…)` / `@cancelled(…)` | Inseridas pelo plugin ao concluir/cancelar | Verde / vermelho |
| `@project(…)` | Inserida pelo plugin ao arquivar | Cor de destaque do tema |
| `@qualquer` ou `@qualquer(valor)` | Tag livre | Discreto (texto esmaecido) |

```markdown
☐ Corrigir bug no login @critical @due(2025-03-12)
☐ Revisar PR da Ana @high @today
☐ Organizar bookmarks @low @casa
☐ Enviar proposta @cliente(Acme) @due(2025-03-20 18:00)
```

Regras:

- A tag precisa estar no início do texto ou depois de um espaço, então `fulano@email.com` não vira tag.
- Um `@due` sem hora vence no fim do dia: `@due(2025-03-12)` só fica vermelho a partir do dia 13.
- Ao concluir ou cancelar uma tarefa, todas as tags são preservadas; o plugin só acrescenta `@done(…)` ou `@cancelled(…)` no fim da linha. Ao desfazer, só essas duas são removidas, onde quer que estejam na linha.
- Linhas dentro do frontmatter ou de blocos de código cercados (```` ``` ````) não são destacadas.

---

## Notas (comentários de uma tarefa)

Qualquer linha que venha logo abaixo de uma tarefa, esteja **mais indentada** que ela e não seja outra tarefa é uma nota dessa tarefa. Use para deixar um comentário para quem vai executar ou avaliar a tarefa.

```markdown
☐ Revisar contrato @high
  Conferir a cláusula 4 com o jurídico.
  O valor da multa mudou em relação à versão anterior.
☐ Enviar proposta
```

- O comando **Add note to task** (`Cmd/Ctrl + Shift + Enter`) abre a linha de nota já indentada abaixo da tarefa do cursor. Com o cursor em uma nota, ele continua a mesma nota.
- Uma nota pode ter várias linhas. Uma linha em branco encerra a nota.
- As notas aparecem em itálico e esmaecidas, no editor e no modo leitura. Tags dentro delas também são destacadas.
- No arquivamento, as notas de uma tarefa concluída ou cancelada vão com ela para o arquivo de destino.

Para um comentário curto, uma tag com valor na própria linha também funciona: `☐ Revisar contrato @nota(falar com o jurídico)`.

---

## Projetos

Uma linha que termina com `:` e não é uma tarefa vira um cabeçalho de projeto. As tarefas **indentadas** abaixo dele pertencem ao projeto, até aparecer uma linha com indentação igual ou menor que a do cabeçalho. Projetos podem ser aninhados.

```markdown
Site novo:
  ☐ Definir paleta de cores @high
  ✔ Comprar domínio @done(2025-03-10 14:30)
  Backend:
    ☐ Modelar banco de dados
    ✔ Escolher framework @done(2025-03-11 09:15)

Casa:
  ☐ Trocar lâmpada da cozinha @low
```

O cabeçalho pode ter tags depois dos dois-pontos (`Site novo: @due(2025-04-01)`). Linhas de lista (`- item:`), citações (`> texto:`) e campos `chave::` não são tratados como projeto.

> **Dica:** indente com espaços ou tab logo abaixo do cabeçalho, sem linha em branco entre eles. Depois de uma linha em branco, o Markdown trata linhas com tab ou 4+ espaços como bloco de código (o plugin ainda destaca as tarefas, mas em fonte monoespaçada no modo leitura).

---

## Atalhos de Teclado

| Ação | macOS | Windows / Linux |
| --- | --- | --- |
| Nova tarefa | `Cmd + Enter` | `Ctrl + Enter` |
| Alternar para concluída | `Cmd + D` | `Ctrl + D` |
| Alternar para cancelada | `Cmd + Alt + C` | `Ctrl + Alt + C` |
| Arquivar tarefas | `Cmd + Shift + A` | `Ctrl + Shift + A` |
| Alternar prioridade alta (`@high`) | `Cmd + Shift + H` | `Ctrl + Shift + H` |
| Adicionar nota à tarefa | `Cmd + Shift + Enter` | `Ctrl + Shift + Enter` |
| Alternar replanejar (`@replan`) | `Cmd + Shift + L` | `Ctrl + Shift + L` |

> Todos os atalhos podem ser remapeados em **Settings → Hotkeys**.

O que **Nova tarefa** faz depende da linha onde está o cursor:

| Linha atual | Resultado |
| --- | --- |
| Texto comum, linha vazia ou item de lista | A própria linha vira tarefa (`comprar pão` → `☐ comprar pão`) |
| Tarefa (`☐`, `✔`, `✘`) | Nova tarefa na linha de baixo, com a mesma indentação |
| Cabeçalho de projeto (`Nome:`) | Nova tarefa indentada na linha de baixo |

---

## Converter listas do Markdown

O comando **Convert bullets to tasks** (pela paleta de comandos, `Cmd/Ctrl + P`) migra listas comuns do Markdown para o formato do plugin. Ele não tem atalho padrão; se quiser um, atribua em **Settings → Hotkeys**.

| Markdown | PlainTasks |
| --- | --- |
| `- [ ] texto` | `☐ texto` |
| `- [x] texto` | `✔ texto` |
| `- [-] texto` | `✘ texto` |
| `- texto` (bullet simples) | `☐ texto` — só nas linhas selecionadas |

- **Sem seleção:** converte os checkboxes da nota inteira. Bullets simples ficam como estão, porque nem toda lista é de tarefas.
- **Com seleção:** converte checkboxes e bullets simples das linhas selecionadas.
- Valem os marcadores `-`, `*` e `+`. A indentação e as tags são preservadas.
- Listas numeradas, frontmatter e blocos de código não são alterados.
- Um `- [x]` vira `✔` sem `@done(…)`, pois a data de conclusão não está no texto.
- A conversão inteira é desfeita com um único `Cmd/Ctrl + Z`.

### Conflito com atalhos nativos do Obsidian

Dois atalhos do plugin já são usados pelo Obsidian por padrão, e nesse caso o comando nativo vence:

| Tecla | Comando nativo do Obsidian |
| --- | --- |
| `Cmd/Ctrl + D` | Delete paragraph |
| `Cmd/Ctrl + Enter` | Open link under cursor in new tab |

O `install.sh` resolve isso sozinho, liberando as duas teclas no `.obsidian/hotkeys.json` do vault. Se o vault já tiver um `hotkeys.json` com atalhos seus, o script pergunta se você quer sobrescrever (com backup), ver o trecho para mesclar manualmente, ou pular.

Em uma instalação manual, remova o atalho desses dois comandos em **Settings → Hotkeys**, ou adicione ao `.obsidian/hotkeys.json`:

```json
{
  "editor:delete-paragraph": [],
  "editor:open-link-in-new-leaf": []
}
```

Depois de alterar o `hotkeys.json` por fora, recarregue o Obsidian.

---

## Arquivamento de Tarefas

Quando você executa **Archive done and cancelled tasks** (`Cmd/Ctrl + Shift + A`), o plugin:

1. Escaneia a nota atual procurando por todas as linhas com `✔` e `✘`.
2. Remove essas linhas da nota atual.
3. Adiciona-as a um arquivo de arquivo (padrão: `done.md`) localizado na **mesma pasta** da nota de origem, sem a indentação e com todas as tags preservadas.
4. Acrescenta `@project(Nome)` no fim de cada tarefa que pertencia a um projeto, como no PlainTasks do Sublime. Para projetos aninhados, o formato é `@project(Pai / Filho)`.
5. Agrupa as tarefas arquivadas sob um cabeçalho que inclui a data de arquivamento e um link de volta para a nota de origem.

**Exemplo de entrada no arquivo de destino:**

```markdown
# Done

## Archived on 2025-03-10 (from [[Minhas Tarefas]])

✔ Ligar para o dentista @done(2025-03-10 14:30)
✘ Reservar voo para Paris @cancelled(2025-03-09 09:00)
✔ Comprar domínio @done(2025-03-10 14:30) @project(Site novo)
✔ Escolher framework @done(2025-03-11 09:15) @project(Site novo / Backend)
  Nota da tarefa, se houver, vai junto.
```

Os cabeçalhos de projeto permanecem na nota de origem. Se o arquivo de destino não existir, ele será criado automaticamente.

---

## Configurações

Abra **Settings → PlainTasks** para configurar:

| Configuração | Padrão | Descrição |
| --- | --- | --- |
| Archive file name | `done` | Nome do arquivo de destino (a extensão `.md` é adicionada automaticamente) |
| Append date when completing | `true` | Adiciona o timestamp `@done(…)` / `@cancelled(…)` ao alternar o estado |
| Date format | `YYYY-MM-DD HH:mm` | Formato [Moment.js](https://momentjs.com/docs/#/displaying/format/) para os timestamps |

---

## Instalação

### Pela lista de Plugins da Comunidade (Recomendado)

1. Abra o Obsidian em **Settings → Community plugins**.
2. Desative o **Safe mode** se for solicitado.
3. Clique em **Browse** e pesquise por **PlainTasks**.
4. Clique em **Install**, e depois em **Enable**.

### Instalação local com o script

```bash
npm install && npm run build
./install.sh <caminho-do-vault>
```

O script copia o plugin para o vault e configura os atalhos (veja [Conflito com atalhos nativos do Obsidian](#conflito-com-atalhos-nativos-do-obsidian)).

### Instalação Manual

1. Baixe `main.js`, `styles.css` e `manifest.json` do [último release](../../releases/latest).
2. Copie-os para `<seu vault>/.obsidian/plugins/obsidian-plaintasks/`.
3. Recarregue o Obsidian e ative o plugin em **Settings → Community plugins**.

---

## Desenvolvimento

```bash
# Clone o repositório
git clone https://github.com/vsmori/obsidian-plaintasks.git
cd obsidian-plaintasks

# Instale as dependências
npm install

# Build (produção)
npm run build

# Modo watch (desenvolvimento)
npm run dev
```

Copie os arquivos compilados (`main.js`, `styles.css`, `manifest.json`) para a pasta de plugins do seu vault para testar.

---

## Licença

[MIT](LICENSE)

---

## Agradecimentos

Este plugin é inspirado no [PlainTasks](https://github.com/aziz/PlainTasks) criado por [aziz](https://github.com/aziz) para o SublimeText. Todo o crédito pelo conceito original vai para os contribuidores do PlainTasks.
