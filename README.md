# PlainTasks para Obsidian

Um plugin de lista de tarefas opinativo para o [Obsidian](https://obsidian.md), inspirado no aclamado plugin [PlainTasks](https://packagecontrol.io/packages/PlainTasks) do SublimeText.

Gerencie suas tarefas diretamente dentro das suas notas Markdown usando símbolos de texto simples, atalhos de teclado e arquivamento automático — tudo sem sair do seu vault.

---

## Funcionalidades

| Funcionalidade | Descrição |
| --- | --- |
| **Nova tarefa** | Insere uma nova tarefa pendente na linha abaixo do cursor |
| **Alternar para concluída** | Marca uma tarefa como concluída (ou desfaz para pendente) |
| **Alternar para cancelada** | Marca uma tarefa como cancelada (ou desfaz para pendente) |
| **Arquivar** | Move todas as tarefas concluídas/canceladas para um arquivo de arquivo separado |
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

---

## Atalhos de Teclado

| Ação | macOS | Windows / Linux |
| --- | --- | --- |
| Nova tarefa | `Cmd + Enter` | `Ctrl + Enter` |
| Alternar para concluída | `Cmd + D` | `Ctrl + D` |
| Alternar para cancelada | `Cmd + Alt + C` | `Ctrl + Alt + C` |
| Arquivar tarefas | `Cmd + Shift + A` | `Ctrl + Shift + A` |

> Todos os atalhos podem ser remapeados em **Settings → Hotkeys**.

---

## Arquivamento de Tarefas

Quando você executa **Archive done and cancelled tasks** (`Cmd/Ctrl + Shift + A`), o plugin:

1. Escaneia a nota atual procurando por todas as linhas com `✔` e `✘`.
2. Remove essas linhas da nota atual.
3. Adiciona-as a um arquivo de arquivo (padrão: `done.md`) localizado na **mesma pasta** da nota de origem.
4. Agrupa as tarefas arquivadas sob um cabeçalho que inclui a data de arquivamento e um link de volta para a nota de origem.

**Exemplo de entrada no arquivo de destino:**

```markdown
# Done

## Archived on 2025-03-10 (from [[Minhas Tarefas]])

✔ Ligar para o dentista @done(2025-03-10 14:30)
✘ Reservar voo para Paris @cancelled(2025-03-09 09:00)
```

Se o arquivo de destino não existir, ele será criado automaticamente.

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
