# Formato dos arquivos do PlainTasks

Referência para quem lê ou escreve notas do PlainTasks fora do Obsidian (outro editor, um script, um job que faz commit via Git). O plugin não guarda nenhum estado fora do arquivo: tudo o que ele sabe está no texto, linha a linha.

Um arquivo que segue as regras abaixo é reconhecido pelo plugin como se tivesse sido editado nele.

## Visão geral

```markdown
Site novo: @due(2026-12-31)
  ☐ Definir paleta de cores @high
  ☐ Revisar contrato @critical @due(2026-12-28)
    Conferir a cláusula 4 com o jurídico.
  ✔ Comprar domínio @done(2026-12-10 14:30)
  Backend:
    ✘ Migrar para outro banco @cancelled(2026-12-11 09:00)

☐ Tarefa solta, sem projeto @today
```

O arquivo é Markdown comum em UTF-8, com quebras de linha `\n`. Cada linha é classificada sozinha, de cima para baixo.

## Tarefas

Uma linha é uma tarefa quando, depois da indentação, começa com um dos três marcadores seguido de um espaço:

| Marcador | Código Unicode | Estado |
| --- | --- | --- |
| `☐` | U+2610 | Pendente |
| `✔` | U+2714 | Concluída |
| `✘` | U+2718 | Cancelada |

Como expressão regular: `^(\s*)(☐|✔|✘)(?:\s(.*))?$`.

- A indentação pode usar espaços ou tabs. Para comparar níveis, um tab conta como 4 colunas.
- `☐texto` (sem espaço) e `- [ ] texto` (checkbox do Markdown) **não** são tarefas.

## Tags

Uma tag é `@nome` ou `@nome(valor)`, no começo do texto ou depois de um espaço:

```
(^|\s)@([\p{L}_][\p{L}\p{N}_-]*)(?:\(([^)]*)\))?
```

- O nome começa com letra ou `_` e segue com letras, dígitos, `_` ou `-`. Acentos valem (`@revisão`).
- O valor é tudo entre os parênteses e não pode conter `)`.
- `fulano@email.com` não é tag, porque o `@` não vem depois de um espaço.
- Tags valem em linhas de tarefa, em cabeçalhos de projeto e em notas. A posição na linha não importa.

Tags com significado para o plugin:

| Tag | Significado |
| --- | --- |
| `@critical`, `@high`, `@low` | Prioridade |
| `@due(AAAA-MM-DD)` ou `@due(AAAA-MM-DD HH:mm)` | Vencimento |
| `@today` | Tarefa para hoje |
| `@replan` | Marcada para replanejar |
| `@done(data)` | Quando foi concluída |
| `@cancelled(data)` | Quando foi cancelada |
| `@project(Nome)` | Projeto de origem, gravado no arquivamento |

Qualquer outra tag é livre: o plugin destaca e preserva, mas não interpreta.

### Vencimento

Um `@due` está vencido quando a tarefa é pendente (`☐`) e a data já passou:

- só data: vence no fim do dia, ou seja, `@due(2026-12-28)` está vencido a partir de 29/12;
- data e hora: vence naquele minuto.

Um valor que não comece por `AAAA-MM-DD` é tratado como tag comum, nunca como vencido.

### `@done` e `@cancelled`

O plugin acrescenta essas tags no **fim da linha** ao concluir ou cancelar, com a data no formato configurado (padrão `YYYY-MM-DD HH:mm`), e as remove ao desfazer, **em qualquer posição** da linha. O estado da tarefa vem sempre do marcador, não da tag: uma linha `✔ tarefa` sem `@done(...)` é uma tarefa concluída válida.

Para um script concluir uma tarefa: trocar `☐` por `✔` e acrescentar ` @done(AAAA-MM-DD HH:mm)` no fim. Todas as outras tags devem ficar como estão.

## Projetos

Uma linha é um cabeçalho de projeto quando não é tarefa e, tirando as tags do fim, termina com `:`.

```markdown
Site novo:
Site novo: @due(2026-12-31)
## Site novo:
```

- O nome do projeto é o texto antes dos dois-pontos, sem os `#` de título do Markdown.
- Uma tarefa pertence ao projeto quando está **mais indentada** que o cabeçalho.
- O projeto termina na primeira linha não vazia com indentação igual ou menor que a do cabeçalho.
- Projetos podem ser aninhados; o caminho é escrito como `Pai / Filho`.

Não são cabeçalhos de projeto:

- itens de lista (`- item:`, `* item:`, `1. item:`), citações (`> texto:`) e linhas de tabela;
- linhas terminadas em `::`;
- uma linha terminada em `:` que seja nota de uma tarefa (veja abaixo).

## Notas

Uma nota é o comentário de uma tarefa: uma linha não vazia, que não é tarefa, logo abaixo de uma tarefa (ou de outra nota da mesma tarefa) e **mais indentada** que essa tarefa.

```markdown
☐ Revisar contrato @high
  Conferir a cláusula 4 com o jurídico.
  O valor da multa mudou.
☐ Próxima tarefa
```

- Uma linha em branco encerra as notas da tarefa.
- Uma linha com a mesma indentação da tarefa, ou menor, não é nota.

## Trechos ignorados

Nada é tarefa, projeto ou nota dentro de:

- **frontmatter**: quando a primeira linha do arquivo é `---`, tudo até o próximo `---`;
- **blocos de código cercados**: de uma linha iniciada por ```` ``` ```` ou `~~~` até a linha de fechamento com o mesmo caractere.

## Arquivamento

O comando de arquivamento move as tarefas `✔` e `✘` da nota para o arquivo de destino (padrão `done.md`, na mesma pasta). Para cada execução, ele acrescenta ao fim do arquivo:

```markdown

## Archived on 2026-12-23 (from [[Nome da nota]])
✔ Comprar domínio @done(2026-12-10 14:30) @project(Site novo)
  Nota da tarefa, se houver.
✘ Migrar para outro banco @cancelled(2026-12-11 09:00) @project(Site novo / Backend)
```

- Cada tarefa vai sem a indentação original, com todas as suas tags.
- `@project(Caminho)` é acrescentado no fim quando a tarefa pertencia a um projeto e ainda não tinha essa tag.
- As notas da tarefa vão logo abaixo dela, com dois espaços de indentação.
- Se o arquivo de destino não existe, é criado começando com `# Done`.
- Na nota de origem ficam as tarefas pendentes, suas notas, os cabeçalhos de projeto e o resto do texto.

## O que o plugin escreve

O plugin só altera o arquivo quando um comando é executado, e só nas linhas envolvidas:

| Comando | Alteração |
| --- | --- |
| New task | Põe `☐ ` no começo da linha (após a indentação) ou insere uma linha `☐ ` abaixo |
| Toggle done / cancelled | Troca o marcador; acrescenta ou remove `@done(...)` / `@cancelled(...)` |
| Toggle high priority / replan | Acrescenta ` @high` / ` @replan` no fim, ou remove a tag |
| Set due date | Acrescenta ` @due(AAAA-MM-DD)` no fim, troca o valor do `@due` existente, ou o remove |
| Add note to task | Insere uma linha indentada abaixo da tarefa |
| Convert bullets to tasks | Troca `- [ ]`, `- [x]`, `- [-]` (e bullets simples, na seleção) pelo marcador correspondente |
| Archive | Remove as tarefas `✔`/`✘` e suas notas; acrescenta o bloco acima ao arquivo de destino |

O destaque de cores e a visão de tarefas são só leitura: nunca alteram o arquivo.
