import {
	App,
	Editor,
	ItemView,
	MarkdownPostProcessorContext,
	MarkdownView,
	Modal,
	Notice,
	Plugin,
	PluginSettingTab,
	Setting,
	TAbstractFile,
	TFile,
	WorkspaceLeaf,
	moment,
} from "obsidian";
import { RangeSetBuilder, StateEffect } from "@codemirror/state";
import {
	Decoration,
	DecorationSet,
	EditorView,
	ViewPlugin,
	ViewUpdate,
} from "@codemirror/view";

// ─── Constantes de formato ────────────────────────────────────────────────────

const TASK_PENDING   = "☐";
const TASK_DONE      = "✔";
const TASK_CANCELLED = "✘";

// Regex para detectar qualquer linha de tarefa (pendente, concluída ou cancelada)
const TASK_LINE_RE = /^(\s*)(☐|✔|✘)(?:\s(.*))?$/;

// Regex para tags: @palavra ou @palavra(valor), no início da linha ou depois
// de um espaço (assim "fulano@email.com" não vira tag). O espaço é capturado
// em vez de usar lookbehind, que não existe em versões antigas do iOS.
const TAG_RE = /(^|\s)@([\p{L}_][\p{L}\p{N}_-]*)(?:\(([^)]*)\))?/gu;

const TAG_DONE      = "done";
const TAG_CANCELLED = "cancelled";
const TAG_PROJECT   = "project";
const TAG_HIGH      = "high";
const TAG_REPLAN    = "replan";
const TAG_DUE       = "due";

// Linhas que terminam com ":" mas são outra coisa em Markdown (listas,
// citações, tabelas) não viram cabeçalho de projeto.
const NOT_PROJECT_RE = /^\s*(?:[-*+>|]\s|\d+[.)]\s)/;

const NOW_FORMAT = "YYYY-MM-DD HH:mm";

// ─── Funções puras (texto → texto), sem depender do Obsidian ─────────────────

export type TaskStatus = "pending" | "done" | "cancelled";

export interface ParsedTask {
	indent: string;
	marker: string;
	status: TaskStatus;
	rest: string;
}

export interface TagMatch {
	/** Posição do "@" no texto */
	from: number;
	/** Posição logo depois da tag (incluindo o "(valor)", se houver) */
	to: number;
	name: string;
	value: string | null;
}

export function parseTask(line: string): ParsedTask | null {
	const match = TASK_LINE_RE.exec(line);
	if (!match) return null;
	const marker = match[2];
	const status: TaskStatus =
		marker === TASK_DONE ? "done" :
		marker === TASK_CANCELLED ? "cancelled" : "pending";
	return { indent: match[1], marker, status, rest: match[3] ?? "" };
}

export function findTags(text: string): TagMatch[] {
	const tags: TagMatch[] = [];
	TAG_RE.lastIndex = 0;
	let match: RegExpExecArray | null;
	while ((match = TAG_RE.exec(text)) !== null) {
		tags.push({
			from: match.index + match[1].length,
			to: match.index + match[0].length,
			name: match[2],
			value: match[3] ?? null,
		});
	}
	return tags;
}

/**
 * Remove do texto todas as ocorrências das tags indicadas, em qualquer
 * posição, junto com o espaço que as separava do resto.
 */
export function removeTags(text: string, names: string[]): string {
	let result = text;
	const tags = findTags(text).filter((tag) => names.includes(tag.name));
	for (let i = tags.length - 1; i >= 0; i--) {
		let { from, to } = tags[i];
		while (from > 0 && /\s/.test(result[from - 1])) from--;
		if (from === 0) {
			while (to < result.length && /\s/.test(result[to])) to++;
		}
		result = result.slice(0, from) + result.slice(to);
	}
	return result;
}

/** Acrescenta uma tag (já formatada, ex.: "@done(...)") no fim do texto. */
export function appendTag(text: string, tag: string): string {
	const base = text.trimEnd();
	return base ? `${base} ${tag}` : tag;
}

/**
 * Um @due está atrasado quando a tarefa ainda está pendente e a data já
 * passou. Aceita AAAA-MM-DD (vence no fim do dia) e AAAA-MM-DD HH:mm.
 * `now` vem no formato "AAAA-MM-DD HH:mm".
 */
export function isOverdue(value: string | null, status: TaskStatus | null, now: string): boolean {
	if (status !== "pending" || !value) return false;
	const match = /^(\d{4}-\d{2}-\d{2})(?:[ T](\d{2}:\d{2}))?/.exec(value.trim());
	if (!match) return false;
	return match[2]
		? `${match[1]} ${match[2]}` < now
		: match[1] < now.slice(0, 10);
}

/** Tipo visual da tag; vira o sufixo da classe CSS. */
export function tagKind(tag: TagMatch, status: TaskStatus | null, now: string): string {
	switch (tag.name) {
		case "critical":
		case "high":
		case "low":
		case "today":
		case "replan":
		case "done":
		case "cancelled":
		case "project":
			return tag.name;
		case "due":
			return isOverdue(tag.value, status, now) ? "overdue" : "due";
		default:
			return "generic";
	}
}

/**
 * Uma linha que termina com ":" (tags depois dos dois-pontos são aceitas)
 * e não é tarefa é um cabeçalho de projeto.
 */
export function parseProjectHeader(line: string): { indent: string; name: string } | null {
	if (TASK_LINE_RE.test(line) || NOT_PROJECT_RE.test(line)) return null;

	let text = line.trimEnd();
	const tags = findTags(text);
	for (let i = tags.length - 1; i >= 0 && tags[i].to === text.length; i--) {
		text = text.slice(0, tags[i].from).trimEnd();
	}
	if (!text.endsWith(":") || text.endsWith("::")) return null;

	const name = text.slice(0, -1).trim().replace(/^#{1,6}\s+/, "").trim();
	if (!name) return null;
	return { indent: /^\s*/.exec(line)![0], name };
}

/** Largura da indentação, contando tab como 4 colunas. */
export function indentWidth(indent: string): number {
	let width = 0;
	for (const ch of indent) width += ch === "\t" ? 4 : 1;
	return width;
}

/**
 * Acompanha, linha a linha, se estamos dentro do frontmatter ou de um bloco
 * de código cercado (``` ou ~~~). Nesses trechos nada é tarefa nem projeto.
 */
export class BlockTracker {
	private index = 0;
	private inFrontmatter = false;
	private fence: { char: string; length: number } | null = null;

	/** Devolve true se a linha deve ser ignorada. Chame uma vez por linha, em ordem. */
	skip(line: string): boolean {
		const isFirst = this.index++ === 0;
		if (isFirst && line.trimEnd() === "---") {
			this.inFrontmatter = true;
			return true;
		}
		if (this.inFrontmatter) {
			if (line.trimEnd() === "---") this.inFrontmatter = false;
			return true;
		}
		const match = /^\s*(`{3,}|~{3,})(.*)$/.exec(line);
		if (this.fence) {
			if (
				match &&
				match[1][0] === this.fence.char &&
				match[1].length >= this.fence.length &&
				match[2].trim() === ""
			) {
				this.fence = null;
			}
			return true;
		}
		if (match) {
			this.fence = { char: match[1][0], length: match[1].length };
			return true;
		}
		return false;
	}
}

export type LineInfo =
	| { kind: "skip" | "blank" | "text" | "note" }
	| { kind: "task"; task: ParsedTask }
	| { kind: "project"; project: { indent: string; name: string } };

/**
 * Classifica as linhas de um arquivo, uma a uma e em ordem:
 *  - "task":    linha de tarefa (☐ ✔ ✘)
 *  - "note":    comentário de uma tarefa — linha que não é tarefa, vem logo
 *               abaixo dela (ou de outra nota dela) e está mais indentada
 *  - "project": cabeçalho de projeto ("Nome:")
 *  - "skip":    frontmatter ou bloco de código
 * Uma linha em branco encerra as notas da tarefa.
 *
 * `lenient` serve para o modo leitura, onde o HTML já perdeu a indentação:
 * qualquer linha comum logo abaixo de uma tarefa conta como nota.
 */
export class LineClassifier {
	private tracker = new BlockTracker();
	private taskWidth: number | null = null;

	constructor(private lenient = false) {}

	classify(line: string): LineInfo {
		if (this.tracker.skip(line)) {
			this.taskWidth = null;
			return { kind: "skip" };
		}
		if (line.trim() === "") {
			this.taskWidth = null;
			return { kind: "blank" };
		}
		const task = parseTask(line);
		if (task) {
			this.taskWidth = indentWidth(task.indent);
			return { kind: "task", task };
		}
		if (this.taskWidth !== null) {
			const width = indentWidth(/^\s*/.exec(line)![0]);
			if (this.lenient || width > this.taskWidth) return { kind: "note" };
		}
		this.taskWidth = null;
		const project = parseProjectHeader(line);
		return project ? { kind: "project", project } : { kind: "text" };
	}
}

/**
 * Acompanha em que projeto cada linha está. Alimente com todas as linhas,
 * em ordem; `path` devolve o projeto atual ("Pai / Filho", ou "").
 */
export class ProjectStack {
	private stack: { width: number; name: string }[] = [];

	feed(line: string, info: LineInfo): void {
		if (info.kind === "skip" || info.kind === "blank" || info.kind === "note") return;
		const width = indentWidth(/^\s*/.exec(line)![0]);
		while (this.stack.length > 0 && this.stack[this.stack.length - 1].width >= width) {
			this.stack.pop();
		}
		if (info.kind === "project") {
			this.stack.push({ width, name: info.project.name });
		}
	}

	get path(): string {
		return this.stack.map((project) => project.name).join(" / ");
	}
}

/**
 * Separa as linhas de uma nota entre as que ficam e as que vão para o
 * arquivo. Cada tarefa arquivada perde a indentação e ganha @project(Nome)
 * com o projeto ao qual pertencia (projetos aninhados: "Pai / Filho"). As
 * notas da tarefa vão junto, indentadas abaixo dela. `count` é o número de
 * tarefas arquivadas.
 */
export function splitForArchive(lines: string[]): { toArchive: string[]; toKeep: string[]; count: number } {
	const toArchive: string[] = [];
	const toKeep: string[] = [];
	const classifier = new LineClassifier();
	const projects = new ProjectStack();
	let count = 0;
	let archivingNotes = false;

	for (const line of lines) {
		const info = classifier.classify(line);

		if (info.kind === "note") {
			if (archivingNotes) toArchive.push(`  ${line.trim()}`);
			else toKeep.push(line);
			continue;
		}
		archivingNotes = false;

		const skipped = info.kind === "skip";
		projects.feed(line, info);

		// parseTask direto: tarefas dentro de bloco de código também são
		// arquivadas, como sempre foram (só não ganham projeto nem notas).
		const task = parseTask(line);
		if (!task || task.status === "pending") {
			toKeep.push(line);
			continue;
		}

		let archived = `${task.marker} ${task.rest.trim()}`.trimEnd();
		const alreadyTagged = findTags(task.rest).some((tag) => tag.name === TAG_PROJECT);
		if (!skipped && projects.path && !alreadyTagged) {
			archived = appendTag(archived, `@${TAG_PROJECT}(${projects.path})`);
		}
		toArchive.push(archived);
		count++;
		archivingNotes = !skipped;
	}

	return { toArchive, toKeep, count };
}

// Item de lista com checkbox do Markdown: "- [ ] texto", "* [x] texto"...
const CHECKBOX_RE = /^(\s*)[-*+]\s+\[(.)\](?:\s+(.*))?$/;
// Item de lista simples: "- texto", "* texto", "+ texto"
const BULLET_RE = /^(\s*)[-*+](?:\s+(.*))?$/;
// Linha horizontal ("---", "* * *"): parece bullet, mas não é
const HORIZONTAL_RULE_RE = /^\s*([-*_])(?:\s*\1){2,}\s*$/;

/**
 * Converte um item de lista do Markdown em tarefa do PlainTasks, mantendo a
 * indentação: "- [ ]" → ☐, "- [x]" → ✔, "- [-]" → ✘. Com `includeBullets`,
 * um bullet simples ("- texto") vira tarefa pendente. Devolve null se a
 * linha não é um item de lista conversível.
 */
export function convertListItem(line: string, includeBullets: boolean): string | null {
	const checkbox = CHECKBOX_RE.exec(line);
	if (checkbox) {
		const state = checkbox[2];
		const marker =
			state === "x" || state === "X" ? TASK_DONE :
			state === "-" ? TASK_CANCELLED : TASK_PENDING;
		return `${checkbox[1]}${marker} ${checkbox[3] ?? ""}`;
	}
	if (!includeBullets || HORIZONTAL_RULE_RE.test(line)) return null;
	const bullet = BULLET_RE.exec(line);
	if (bullet) return `${bullet[1]}${TASK_PENDING} ${bullet[2] ?? ""}`;
	return null;
}

/**
 * Converte os itens de lista entre `fromLine` e `toLine` (inclusive). As
 * linhas anteriores são lidas só para saber se o trecho está em frontmatter
 * ou em bloco de código, que ficam intocados.
 */
export function convertListItems(
	lines: string[],
	fromLine: number,
	toLine: number,
	includeBullets: boolean
): { line: number; text: string }[] {
	const changes: { line: number; text: string }[] = [];
	const tracker = new BlockTracker();
	for (let i = 0; i <= toLine && i < lines.length; i++) {
		if (tracker.skip(lines[i]) || i < fromLine) continue;
		const converted = convertListItem(lines[i], includeBullets);
		if (converted !== null && converted !== lines[i]) {
			changes.push({ line: i, text: converted });
		}
	}
	return changes;
}

/**
 * O que o comando "New task" faz com a linha atual, como no PlainTasks do
 * Sublime: uma linha comum vira tarefa ali mesmo; numa tarefa ou num
 * cabeçalho de projeto, a nova tarefa vai para a linha de baixo.
 */
export function newTaskAction(line: string):
	| { kind: "convert"; text: string }
	| { kind: "below"; text: string } {
	const task = parseTask(line);
	if (task) return { kind: "below", text: `${task.indent}${TASK_PENDING} ` };

	const header = parseProjectHeader(line);
	if (header) return { kind: "below", text: `${header.indent}  ${TASK_PENDING} ` };

	const listItem = convertListItem(line, true);
	if (listItem !== null) return { kind: "convert", text: listItem };

	const indent = /^\s*/.exec(line)![0];
	return { kind: "convert", text: `${indent}${TASK_PENDING} ${line.slice(indent.length)}` };
}

// ─── Edição de várias linhas de uma vez ───────────────────────────────────────
//
// As funções abaixo recebem as linhas selecionadas e devolvem, para cada
// uma, o novo texto ou null (linha que não é tarefa ou que não muda).

/** Reescreve uma tarefa em outro estado. `stamp` é a data já formatada, ou null para não datar. */
export function setTaskStatus(task: ParsedTask, status: TaskStatus, stamp: string | null): string {
	const rest = removeTags(task.rest, [TAG_DONE, TAG_CANCELLED]).trimEnd();
	if (status === "pending") return `${task.indent}${TASK_PENDING} ${rest}`;
	const marker = status === "done" ? TASK_DONE : TASK_CANCELLED;
	const tagName = status === "done" ? TAG_DONE : TAG_CANCELLED;
	const stamped = stamp !== null ? appendTag(rest, `@${tagName}(${stamp})`) : rest;
	return `${task.indent}${marker} ${stamped}`;
}

/**
 * Concluir/cancelar em lote: se todas as tarefas já estão no estado alvo,
 * todas voltam a pendente; senão, as que faltam vão para o estado alvo e as
 * que já estavam nele ficam como estão (mantendo a data original).
 */
export function toggleStatusLines(
	lines: string[],
	target: "done" | "cancelled",
	stamp: string | null
): (string | null)[] {
	const tasks = lines.map(parseTask);
	const present = tasks.filter((task): task is ParsedTask => task !== null);
	const undo = present.length > 0 && present.every((task) => task.status === target);
	return tasks.map((task, i) => {
		if (!task) return null;
		if (!undo && task.status === target) return null;
		const next = setTaskStatus(task, undo ? "pending" : target, stamp);
		return next === lines[i] ? null : next;
	});
}

/** Põe a tag nas tarefas que não têm; se todas já têm, tira de todas. */
export function toggleTagLines(lines: string[], tagName: string): (string | null)[] {
	const tasks = lines.map(parseTask);
	const hasTag = (task: ParsedTask) => findTags(task.rest).some((tag) => tag.name === tagName);
	const present = tasks.filter((task): task is ParsedTask => task !== null);
	const remove = present.length > 0 && present.every(hasTag);
	return tasks.map((task) => {
		if (!task) return null;
		if (!remove && hasTag(task)) return null;
		const rest = remove
			? removeTags(task.rest, [tagName]).trimEnd()
			: appendTag(task.rest, `@${tagName}`);
		return `${task.indent}${task.marker} ${rest}`;
	});
}

/** Define @due(date) nas tarefas (trocando o que já existir), ou remove se `date` for null. */
export function setDueLines(lines: string[], date: string | null): (string | null)[] {
	return lines.map((line) => {
		const task = parseTask(line);
		if (!task) return null;
		let rest: string;
		const current = findTags(task.rest).find((tag) => tag.name === TAG_DUE);
		if (date === null) {
			rest = removeTags(task.rest, [TAG_DUE]).trimEnd();
		} else if (current) {
			// Troca no lugar a primeira e descarta eventuais repetidas
			const tail = removeTags(task.rest.slice(current.to), [TAG_DUE]);
			rest = `${task.rest.slice(0, current.from)}@${TAG_DUE}(${date})${tail}`.trimEnd();
		} else {
			rest = appendTag(task.rest, `@${TAG_DUE}(${date})`);
		}
		const next = `${task.indent}${task.marker} ${rest}`;
		return next === line ? null : next;
	});
}

/** Menor trecho que transforma `oldText` em `newText` (para o cursor não sair do lugar). */
export function lineChange(oldText: string, newText: string): { from: number; to: number; text: string } | null {
	if (oldText === newText) return null;
	let start = 0;
	const maxStart = Math.min(oldText.length, newText.length);
	while (start < maxStart && oldText[start] === newText[start]) start++;
	let oldEnd = oldText.length;
	let newEnd = newText.length;
	while (oldEnd > start && newEnd > start && oldText[oldEnd - 1] === newText[newEnd - 1]) {
		oldEnd--;
		newEnd--;
	}
	return { from: start, to: oldEnd, text: newText.slice(start, newEnd) };
}

// ─── Datas ────────────────────────────────────────────────────────────────────

function formatDate(year: number, month: number, day: number): string | null {
	const date = new Date(Date.UTC(year, month - 1, day));
	if (
		date.getUTCFullYear() !== year ||
		date.getUTCMonth() !== month - 1 ||
		date.getUTCDate() !== day
	) {
		return null;
	}
	const pad = (n: number, size: number) => String(n).padStart(size, "0");
	return `${pad(year, 4)}-${pad(month, 2)}-${pad(day, 2)}`;
}

/** Soma dias a uma data "AAAA-MM-DD". */
export function addDays(date: string, days: number): string {
	const [year, month, day] = date.split("-").map(Number);
	const result = new Date(Date.UTC(year, month - 1, day + days));
	return formatDate(result.getUTCFullYear(), result.getUTCMonth() + 1, result.getUTCDate())!;
}

/** Soma meses, ficando no último dia do mês quando o dia não existe (31/01 + 1 mês = 28/02). */
export function addMonths(date: string, months: number): string {
	const [year, month, day] = date.split("-").map(Number);
	const first = new Date(Date.UTC(year, month - 1 + months, 1));
	const targetYear = first.getUTCFullYear();
	const targetMonth = first.getUTCMonth() + 1;
	const lastDay = new Date(Date.UTC(targetYear, targetMonth, 0)).getUTCDate();
	return formatDate(targetYear, targetMonth, Math.min(day, lastDay))!;
}

/**
 * Interpreta o que a pessoa digitou no comando "Set due date". `today` vem
 * como "AAAA-MM-DD". Devolve:
 *  - { date: "AAAA-MM-DD" } para uma data reconhecida;
 *  - { date: null } para entrada vazia (remover o @due);
 *  - null se não entendeu.
 *
 * Aceita: hoje, amanhã, +3 ou +3d (dias), +2s ou +2w (semanas), +1m (meses),
 * DD/MM, DD/MM/AAAA e AAAA-MM-DD.
 */
export function resolveDueInput(input: string, today: string): { date: string | null } | null {
	const text = input.trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
	if (text === "") return { date: null };
	if (text === "hoje" || text === "today") return { date: today };
	if (text === "amanha" || text === "tomorrow") return { date: addDays(today, 1) };

	const relative = /^\+\s*(\d{1,4})\s*([dswm]?)$/.exec(text);
	if (relative) {
		const amount = Number(relative[1]);
		const unit = relative[2] || "d";
		if (unit === "m") return { date: addMonths(today, amount) };
		return { date: addDays(today, unit === "d" ? amount : amount * 7) };
	}

	const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(text);
	if (iso) {
		const date = formatDate(Number(iso[1]), Number(iso[2]), Number(iso[3]));
		return date ? { date } : null;
	}

	const local = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?$/.exec(text);
	if (local) {
		const day = Number(local[1]);
		const month = Number(local[2]);
		if (local[3]) {
			const date = formatDate(Number(local[3]), month, day);
			return date ? { date } : null;
		}
		// Sem ano: a próxima ocorrência dessa data
		const year = Number(today.slice(0, 4));
		const thisYear = formatDate(year, month, day);
		if (thisYear && thisYear >= today) return { date: thisYear };
		const nextYear = formatDate(year + 1, month, day);
		return nextYear ? { date: nextYear } : null;
	}

	return null;
}

// ─── Visão de tarefas (o que importa agora) ───────────────────────────────────

export type AgendaSection = "overdue" | "today" | "critical" | "high" | "upcoming" | "replan";

export const AGENDA_SECTIONS: { id: AgendaSection; title: string }[] = [
	{ id: "overdue",  title: "Vencidas" },
	{ id: "today",    title: "Hoje" },
	{ id: "critical", title: "Críticas" },
	{ id: "high",     title: "Alta prioridade" },
	{ id: "upcoming", title: "Próximos 7 dias" },
	{ id: "replan",   title: "Replanejar" },
];

const AGENDA_TAGS = ["due", "today", "critical", "high", "replan"];

export interface AgendaTask {
	/** Número da linha no arquivo (começando em 0) */
	line: number;
	/** Texto da tarefa, sem o marcador */
	text: string;
	/** Projeto ao qual pertence ("" se nenhum) */
	project: string;
}

/** Tarefas pendentes de um arquivo que têm alguma tag de data ou prioridade. */
export function collectAgendaTasks(lines: string[]): AgendaTask[] {
	const tasks: AgendaTask[] = [];
	const classifier = new LineClassifier();
	const projects = new ProjectStack();
	lines.forEach((line, i) => {
		const info = classifier.classify(line);
		projects.feed(line, info);
		if (info.kind !== "task" || info.task.status !== "pending") return;
		const relevant = findTags(info.task.rest).some((tag) => AGENDA_TAGS.includes(tag.name));
		if (relevant) tasks.push({ line: i, text: info.task.rest.trim(), project: projects.path });
	});
	return tasks;
}

/** Data ("AAAA-MM-DD") do primeiro @due válido do texto, ou null. */
export function dueDateOf(text: string): string | null {
	for (const tag of findTags(text)) {
		if (tag.name !== TAG_DUE || !tag.value) continue;
		const match = /^\d{4}-\d{2}-\d{2}/.exec(tag.value.trim());
		if (match) return match[0];
	}
	return null;
}

/**
 * Em qual seção da visão uma tarefa pendente aparece (a primeira que
 * servir, na ordem de urgência), ou null se não entra em nenhuma. `now` vem
 * como "AAAA-MM-DD HH:mm".
 */
export function agendaSection(text: string, now: string): AgendaSection | null {
	const tags = findTags(text);
	const has = (name: string) => tags.some((tag) => tag.name === name);
	const today = now.slice(0, 10);
	const due = dueDateOf(text);

	if (tags.some((tag) => tag.name === TAG_DUE && isOverdue(tag.value, "pending", now))) return "overdue";
	if (has("today") || due === today) return "today";
	if (has("critical")) return "critical";
	if (has("high")) return "high";
	if (due !== null && due > today && due <= addDays(today, 7)) return "upcoming";
	if (has("replan")) return "replan";
	return null;
}

// ─── Destaque no editor (CodeMirror 6) ────────────────────────────────────────

const decorationCache = new Map<string, Decoration>();

function lineDecoration(cls: string): Decoration {
	const key = `line:${cls}`;
	let deco = decorationCache.get(key);
	if (!deco) {
		deco = Decoration.line({ class: cls });
		decorationCache.set(key, deco);
	}
	return deco;
}

function markDecoration(cls: string): Decoration {
	const key = `mark:${cls}`;
	let deco = decorationCache.get(key);
	if (!deco) {
		deco = Decoration.mark({ class: cls });
		decorationCache.set(key, deco);
	}
	return deco;
}

function buildDecorations(view: EditorView): DecorationSet {
	const builder = new RangeSetBuilder<Decoration>();
	const ranges = view.visibleRanges;
	if (ranges.length === 0) return builder.finish();

	const doc = view.state.doc;
	const firstLine = doc.lineAt(ranges[0].from).number;
	const lastLine = doc.lineAt(ranges[ranges.length - 1].to).number;
	const now = moment().format(NOW_FORMAT);
	const classifier = new LineClassifier();

	// Percorre desde o topo porque o tipo de cada linha depende das
	// anteriores (bloco de código, nota de tarefa), mas só decora o visível.
	let lineNumber = 0;
	let from = 0;
	for (const text of doc.iterLines(1, lastLine + 1)) {
		lineNumber++;
		const lineFrom = from;
		from += text.length + 1;
		const info = classifier.classify(text);
		if (lineNumber < firstLine) continue;

		let status: TaskStatus | null = null;
		if (info.kind === "task") {
			const task = info.task;
			status = task.status;
			builder.add(lineFrom, lineFrom, lineDecoration(`cm-plaintasks-line cm-plaintasks-line-${status}`));
			const markerFrom = lineFrom + task.indent.length;
			builder.add(markerFrom, markerFrom + task.marker.length, markDecoration(`cm-plaintasks-${status}`));
		} else if (info.kind === "project") {
			builder.add(lineFrom, lineFrom, lineDecoration("cm-plaintasks-project"));
		} else if (info.kind === "note") {
			builder.add(lineFrom, lineFrom, lineDecoration("cm-plaintasks-note"));
		} else {
			continue;
		}

		for (const tag of findTags(text)) {
			const kind = tagKind(tag, status, now);
			builder.add(
				lineFrom + tag.from,
				lineFrom + tag.to,
				markDecoration(`cm-plaintasks-tag cm-plaintasks-tag-${kind}`)
			);
		}
	}

	return builder.finish();
}

/** Pede para refazer o destaque sem que o texto tenha mudado (o relógio andou). */
const refreshDecorations = StateEffect.define<null>();

const plainTasksEditorExtension = ViewPlugin.fromClass(
	class {
		decorations: DecorationSet;

		constructor(view: EditorView) {
			this.decorations = buildDecorations(view);
		}

		update(update: ViewUpdate) {
			const refresh = update.transactions.some((tr) =>
				tr.effects.some((effect) => effect.is(refreshDecorations))
			);
			if (update.docChanged || update.viewportChanged || refresh) {
				this.decorations = buildDecorations(update.view);
			}
		}
	},
	{ decorations: (plugin) => plugin.decorations }
);

// ─── Destaque no modo leitura ─────────────────────────────────────────────────

function processRenderedSection(el: HTMLElement, ctx: MarkdownPostProcessorContext): void {
	const now = moment().format(NOW_FORMAT);
	const info = ctx.getSectionInfo(el);
	const sourceLines = info
		? info.text.split("\n").slice(info.lineStart, info.lineEnd + 1)
		: null;

	el.querySelectorAll("p").forEach((p) => {
		// Num parágrafo simples, cada linha renderizada corresponde a uma
		// linha do arquivo, o que permite recuperar a indentação original.
		const source = p.parentElement === el ? sourceLines : null;
		processRenderedBlock(p, now, true, source);
	});

	// Tarefas indentadas com tab (ou 4 espaços) depois de uma linha em branco
	// são renderizadas pelo Markdown como bloco de código indentado. Blocos
	// cercados por ``` continuam intocados.
	el.querySelectorAll("pre > code").forEach((code) => {
		if (!sourceLines) return;
		if (/^\s*(?:>\s*)*(`{3,}|~{3,})/.test(sourceLines[0] ?? "")) return;
		processRenderedBlock(code as HTMLElement, now, false, null);
	});
}

/**
 * Agrupa os nós de um bloco em linhas (separadas por <br> ou "\n") e decora
 * cada uma. Em parágrafos (`isParagraph`) a indentação some do HTML; se as
 * linhas do arquivo (`sourceLines`) baterem com as renderizadas, são elas
 * que decidem o tipo de cada linha.
 */
function processRenderedBlock(
	block: HTMLElement,
	now: string,
	isParagraph: boolean,
	sourceLines: string[] | null
): void {
	// Isola cada "\n" em um nó de texto próprio
	for (const node of Array.from(block.childNodes)) {
		if (node.nodeType !== Node.TEXT_NODE) continue;
		let text = node as Text;
		let index: number;
		while ((index = text.data.indexOf("\n")) !== -1) {
			if (index > 0) text = text.splitText(index);
			if (text.data.length <= 1) break;
			text = text.splitText(1);
		}
	}

	let lines: Node[][] = [[]];
	for (const node of Array.from(block.childNodes)) {
		const isBreak =
			node.nodeName === "BR" ||
			(node.nodeType === Node.TEXT_NODE && (node as Text).data === "\n");
		if (isBreak) lines.push([]);
		else lines[lines.length - 1].push(node);
	}

	const textOf = (nodes: Node[]) => nodes.map((node) => node.textContent ?? "").join("");

	let texts: string[];
	let lenient = false;
	if (isParagraph) {
		// Um <br> seguido de "\n" gera uma linha vazia entre duas linhas reais
		lines = lines.filter((nodes) => textOf(nodes).trim() !== "");
		texts = lines.map(textOf);
		const source = sourceLines?.filter((line) => line.trim() !== "");
		if (source && source.length === texts.length) texts = source;
		else lenient = true;
	} else {
		texts = lines.map(textOf);
	}

	const classifier = new LineClassifier(lenient);
	lines.forEach((nodes, i) => decorateRenderedLine(nodes, classifier.classify(texts[i]), now));
}

function decorateRenderedLine(nodes: Node[], info: LineInfo, now: string): void {
	if (nodes.length === 0) return;
	const task = info.kind === "task" ? info.task : null;
	if (!task && info.kind !== "project" && info.kind !== "note") return;

	const doc = nodes[0].ownerDocument!;
	const wrapper = doc.createElement("span");
	wrapper.className = task
		? `plaintasks-line plaintasks-line-${task.status}`
		: `plaintasks-${info.kind}`;
	nodes[0].parentNode!.insertBefore(wrapper, nodes[0]);
	for (const node of nodes) wrapper.appendChild(node);

	// Nós de texto da linha, fora de código inline
	const textNodes: Text[] = [];
	const walker = doc.createTreeWalker(wrapper, NodeFilter.SHOW_TEXT);
	while (walker.nextNode()) {
		const text = walker.currentNode as Text;
		const code = text.parentElement?.closest("code");
		if (code && wrapper.contains(code)) continue;
		textNodes.push(text);
	}

	let markerPending = task !== null;
	for (const text of textNodes) {
		const data = text.data;
		const segments: { from: number; to: number; cls: string }[] = [];

		if (markerPending && task && data.trim() !== "") {
			markerPending = false;
			const markerFrom = data.search(/\S/);
			if (data.startsWith(task.marker, markerFrom)) {
				segments.push({
					from: markerFrom,
					to: markerFrom + task.marker.length,
					cls: `plaintasks-marker plaintasks-${task.status}`,
				});
			}
		}

		for (const tag of findTags(data)) {
			const kind = tagKind(tag, task ? task.status : null, now);
			segments.push({ from: tag.from, to: tag.to, cls: `plaintasks-tag plaintasks-tag-${kind}` });
		}
		if (segments.length === 0) continue;

		const fragment = doc.createDocumentFragment();
		let position = 0;
		for (const segment of segments) {
			if (segment.from > position) {
				fragment.appendChild(doc.createTextNode(data.slice(position, segment.from)));
			}
			const span = doc.createElement("span");
			span.className = segment.cls;
			span.textContent = data.slice(segment.from, segment.to);
			fragment.appendChild(span);
			position = segment.to;
		}
		if (position < data.length) {
			fragment.appendChild(doc.createTextNode(data.slice(position)));
		}
		text.parentNode!.replaceChild(fragment, text);
	}
}

/**
 * Acrescenta a `parent` o texto de uma tarefa com as tags destacadas (mesmas
 * classes do modo leitura).
 */
function appendTaskText(parent: HTMLElement, text: string, status: TaskStatus | null, now: string): void {
	const doc = parent.ownerDocument;
	let position = 0;
	for (const tag of findTags(text)) {
		if (tag.from > position) parent.appendChild(doc.createTextNode(text.slice(position, tag.from)));
		const span = doc.createElement("span");
		span.className = `plaintasks-tag plaintasks-tag-${tagKind(tag, status, now)}`;
		span.textContent = text.slice(tag.from, tag.to);
		parent.appendChild(span);
		position = tag.to;
	}
	if (position < text.length) parent.appendChild(doc.createTextNode(text.slice(position)));
}

/**
 * Troca o conteúdo de uma linha mexendo só no trecho que mudou, para o
 * cursor não sair do lugar.
 */
function replaceLine(editor: Editor, lineNumber: number, oldText: string, newText: string): void {
	const change = lineChange(oldText, newText);
	if (!change) return;
	editor.replaceRange(
		change.text,
		{ line: lineNumber, ch: change.from },
		{ line: lineNumber, ch: change.to }
	);
}

/**
 * Linhas cobertas pelo cursor ou pelas seleções. Uma seleção que termina no
 * começo de uma linha não inclui essa linha.
 */
function selectedLineNumbers(editor: Editor): number[] {
	const numbers = new Set<number>();
	for (const selection of editor.listSelections()) {
		const { anchor, head } = selection;
		const forward = anchor.line < head.line || (anchor.line === head.line && anchor.ch <= head.ch);
		const from = forward ? anchor : head;
		const to = forward ? head : anchor;
		const last = to.ch === 0 && to.line > from.line ? to.line - 1 : to.line;
		for (let line = from.line; line <= last; line++) numbers.add(line);
	}
	return Array.from(numbers).sort((a, b) => a - b);
}

// ─── Configurações ────────────────────────────────────────────────────────────

interface PlainTasksSettings {
	doneFileName: string;
	appendDateOnComplete: boolean;
	dateFormat: string;
	moveToFile: boolean;
}

const DEFAULT_SETTINGS: PlainTasksSettings = {
	doneFileName: "done",
	appendDateOnComplete: true,
	dateFormat: "YYYY-MM-DD HH:mm",
	moveToFile: true,
};

// ─── Plugin principal ─────────────────────────────────────────────────────────

export default class PlainTasksPlugin extends Plugin {
	settings: PlainTasksSettings;

	async onload() {
		await this.loadSettings();

		// ── Comando: Nova tarefa ──────────────────────────────────────────────
		this.addCommand({
			id: "new-task",
			name: "New task",
			editorCallback: (editor: Editor) => {
				this.insertNewTask(editor);
			},
			hotkeys: [{ modifiers: ["Mod"], key: "Enter" }],
		});

		// ── Comando: Marcar como concluída / desfazer ─────────────────────────
		this.addCommand({
			id: "toggle-done",
			name: "Toggle task as done",
			editorCallback: (editor: Editor) => {
				this.toggleDone(editor);
			},
			hotkeys: [{ modifiers: ["Mod"], key: "d" }],
		});

		// ── Comando: Marcar como cancelada / desfazer ─────────────────────────
		this.addCommand({
			id: "toggle-cancelled",
			name: "Toggle task as cancelled",
			editorCallback: (editor: Editor) => {
				this.toggleCancelled(editor);
			},
			hotkeys: [{ modifiers: ["Mod", "Alt"], key: "c" }],
		});

		// ── Comando: Arquivar tarefas concluídas/canceladas ───────────────────
		this.addCommand({
			id: "archive-done",
			name: "Archive done and cancelled tasks",
			editorCallback: (editor: Editor, view: MarkdownView) => {
				this.archiveTasks(editor, view);
			},
			hotkeys: [{ modifiers: ["Mod", "Shift"], key: "a" }],
		});

		// ── Comando: Pôr / tirar @high ────────────────────────────────────────
		this.addCommand({
			id: "toggle-high-priority",
			name: "Toggle high priority",
			editorCallback: (editor: Editor) => {
				this.editTaskLines(editor, (lines) => toggleTagLines(lines, TAG_HIGH));
			},
			hotkeys: [{ modifiers: ["Mod", "Shift"], key: "h" }],
		});

		// ── Comando: Pôr / tirar @replan (marcar para replanejar) ─────────────
		this.addCommand({
			id: "toggle-replan",
			name: "Toggle replan",
			editorCallback: (editor: Editor) => {
				this.editTaskLines(editor, (lines) => toggleTagLines(lines, TAG_REPLAN));
			},
			hotkeys: [{ modifiers: ["Mod", "Shift"], key: "l" }],
		});

		// ── Comando: Adicionar nota (comentário) à tarefa ─────────────────────
		this.addCommand({
			id: "add-note",
			name: "Add note to task",
			editorCallback: (editor: Editor) => {
				this.addNote(editor);
			},
			hotkeys: [{ modifiers: ["Mod", "Shift"], key: "Enter" }],
		});

		// ── Comando: Definir vencimento (@due) ────────────────────────────────
		this.addCommand({
			id: "set-due-date",
			name: "Set due date",
			editorCallback: (editor: Editor) => {
				this.setDueDate(editor);
			},
			hotkeys: [{ modifiers: ["Mod", "Shift"], key: "d" }],
		});

		// ── Visão de tarefas: vencidas, de hoje e prioritárias do vault ───────
		this.registerView(AGENDA_VIEW_TYPE, (leaf) => new AgendaView(leaf));
		this.addCommand({
			id: "open-task-overview",
			name: "Open task overview",
			callback: () => {
				this.openAgenda();
			},
		});
		this.addRibbonIcon("list-checks", "PlainTasks: visão de tarefas", () => {
			this.openAgenda();
		});

		// ── Relógio: um @due pode vencer sem ninguém editar a nota ────────────
		this.registerInterval(window.setInterval(() => this.onClockTick(), 60 * 1000));

		// ── Comando: Converter listas do Markdown em tarefas ──────────────────
		// Sem atalho padrão de propósito: é uma ação rara, que mexe em várias
		// linhas de uma vez.
		this.addCommand({
			id: "convert-bullets",
			name: "Convert bullets to tasks",
			editorCallback: (editor: Editor) => {
				this.convertBullets(editor);
			},
		});

		// ── Destaque de tarefas, tags e projetos ──────────────────────────────
		this.registerEditorExtension(plainTasksEditorExtension);
		this.registerMarkdownPostProcessor(processRenderedSection);

		// ── Painel de configurações ───────────────────────────────────────────
		this.addSettingTab(new PlainTasksSettingTab(this.app, this));
	}

	onunload() {
		// Nada a limpar
	}

	// ── Persistência de configurações ─────────────────────────────────────────

	async loadSettings() {
		this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
	}

	async saveSettings() {
		await this.saveData(this.settings);
	}

	// ─────────────────────────────────────────────────────────────────────────
	// Lógica de tarefas
	// ─────────────────────────────────────────────────────────────────────────

	/**
	 * Cria uma tarefa pendente a partir da linha do cursor:
	 *  - linha comum (com ou sem texto, ou item de lista): vira tarefa ali
	 *    mesmo, mantendo o conteúdo e a indentação;
	 *  - linha que já é tarefa: nova tarefa na linha de baixo, com a mesma
	 *    indentação;
	 *  - cabeçalho de projeto: nova tarefa indentada na linha de baixo.
	 */
	private insertNewTask(editor: Editor): void {
		const cursor = editor.getCursor();
		const currentLine = editor.getLine(cursor.line);
		const action = newTaskAction(currentLine);

		if (action.kind === "below") {
			editor.replaceRange(`\n${action.text}`, {
				line: cursor.line,
				ch: currentLine.length,
			});
			editor.setCursor({ line: cursor.line + 1, ch: action.text.length });
			return;
		}

		replaceLine(editor, cursor.line, currentLine, action.text);

		// O cursor acompanha o texto; só não pode ficar antes do "☐ ".
		const contentStart = action.text.search(/\S/) + TASK_PENDING.length + 1;
		const after = editor.getCursor();
		if (after.line !== cursor.line || after.ch < contentStart) {
			editor.setCursor({ line: cursor.line, ch: contentStart });
		}
	}

	/**
	 * Abre uma linha de nota (comentário) abaixo da tarefa do cursor. Nota é
	 * texto puro: uma linha mais indentada que a tarefa, logo abaixo dela.
	 * Se o cursor já está numa nota, a nova linha continua a mesma nota.
	 */
	private addNote(editor: Editor): void {
		const cursor = editor.getCursor();
		const line = editor.getLine(cursor.line);

		const classifier = new LineClassifier();
		let info: LineInfo = { kind: "text" };
		for (let i = 0; i <= cursor.line; i++) {
			info = classifier.classify(editor.getLine(i));
		}

		let indent: string;
		if (info.kind === "task") {
			const taskIndent = info.task.indent;
			indent = taskIndent + (taskIndent.includes("\t") ? "\t" : "  ");
		} else if (info.kind === "note") {
			indent = /^\s*/.exec(line)![0];
		} else {
			new Notice("PlainTasks: cursor não está em uma tarefa nem em uma nota de tarefa.");
			return;
		}

		editor.replaceRange(`\n${indent}`, { line: cursor.line, ch: line.length });
		editor.setCursor({ line: cursor.line + 1, ch: indent.length });
	}

	/**
	 * Converte listas do Markdown em tarefas. Com texto selecionado, converte
	 * checkboxes e bullets simples das linhas selecionadas; sem seleção,
	 * converte só os checkboxes da nota inteira (bullets simples ficam, pois
	 * nem toda lista é de tarefas). Tudo em uma única etapa de desfazer.
	 */
	private convertBullets(editor: Editor): void {
		const lines = editor.getValue().split("\n");
		const hasSelection = editor.somethingSelected();

		let fromLine = 0;
		let toLine = lines.length - 1;
		if (hasSelection) {
			const from = editor.getCursor("from");
			const to = editor.getCursor("to");
			fromLine = from.line;
			// Seleção que termina no começo de uma linha não inclui essa linha
			toLine = to.ch === 0 && to.line > from.line ? to.line - 1 : to.line;
		}

		const changes = convertListItems(lines, fromLine, toLine, hasSelection);

		if (changes.length === 0) {
			const hasPlainBullets =
				!hasSelection && convertListItems(lines, fromLine, toLine, true).length > 0;
			new Notice(
				hasPlainBullets
					? "PlainTasks: nenhum checkbox para converter. Para converter bullets simples, selecione as linhas antes."
					: "PlainTasks: nenhum item de lista para converter."
			);
			return;
		}

		editor.transaction({
			changes: changes.map((change) => ({
				from: { line: change.line, ch: 0 },
				to: { line: change.line, ch: lines[change.line].length },
				text: change.text,
			})),
		});

		new Notice(`PlainTasks: ${changes.length} item(ns) convertido(s) em tarefa.`);
	}

	/**
	 * Alterna o estado da tarefa na linha atual entre pendente (☐) e
	 * concluída (✔). Se a tarefa já está cancelada, converte para concluída.
	 */
	private toggleDone(editor: Editor): void {
		this.toggleStatus(editor, "done");
	}

	/**
	 * Alterna o estado da tarefa na linha atual entre pendente (☐) e
	 * cancelada (✘). Se a tarefa já está concluída, converte para cancelada.
	 */
	private toggleCancelled(editor: Editor): void {
		this.toggleStatus(editor, "cancelled");
	}

	/**
	 * Todas as tags da linha são preservadas: ao marcar, só acrescenta
	 * @done(...) / @cancelled(...) no fim; ao desfazer, remove só essas duas,
	 * onde quer que estejam na linha. Com várias linhas selecionadas, age em
	 * todas as tarefas da seleção.
	 */
	private toggleStatus(editor: Editor, target: "done" | "cancelled"): void {
		const stamp = this.settings.appendDateOnComplete
			? moment().format(this.settings.dateFormat)
			: null;
		this.editTaskLines(editor, (lines) => toggleStatusLines(lines, target, stamp));
	}

	/**
	 * Aplica uma transformação às tarefas da linha do cursor ou das linhas
	 * selecionadas, em uma única etapa de desfazer. Devolve false (e avisa)
	 * se não há nenhuma tarefa ali.
	 */
	private editTaskLines(
		editor: Editor,
		transform: (lines: string[]) => (string | null)[]
	): boolean {
		const numbers = selectedLineNumbers(editor);
		const lines = numbers.map((n) => editor.getLine(n));

		if (!lines.some((line) => parseTask(line) !== null)) {
			new Notice(
				numbers.length > 1
					? "PlainTasks: nenhuma tarefa nas linhas selecionadas."
					: "PlainTasks: cursor não está em uma linha de tarefa."
			);
			return false;
		}

		const result = transform(lines);
		const changes = [];
		for (let i = 0; i < numbers.length; i++) {
			const next = result[i];
			if (next === null) continue;
			const change = lineChange(lines[i], next);
			if (!change) continue;
			changes.push({
				from: { line: numbers[i], ch: change.from },
				to: { line: numbers[i], ch: change.to },
				text: change.text,
			});
		}
		if (changes.length > 0) editor.transaction({ changes });
		return true;
	}

	/**
	 * Pergunta a data e define @due(...) nas tarefas do cursor ou da seleção.
	 */
	private setDueDate(editor: Editor): void {
		const numbers = selectedLineNumbers(editor);
		if (!numbers.some((n) => parseTask(editor.getLine(n)) !== null)) {
			new Notice(
				numbers.length > 1
					? "PlainTasks: nenhuma tarefa nas linhas selecionadas."
					: "PlainTasks: cursor não está em uma linha de tarefa."
			);
			return;
		}
		new DueDateModal(this.app, (date) => {
			this.editTaskLines(editor, (lines) => setDueLines(lines, date));
		}).open();
	}

	/** Abre (ou revela) a visão de tarefas na barra lateral direita. */
	private async openAgenda(): Promise<void> {
		const { workspace } = this.app;
		let leaf: WorkspaceLeaf | null = workspace.getLeavesOfType(AGENDA_VIEW_TYPE)[0] ?? null;
		if (!leaf) {
			leaf = workspace.getRightLeaf(false);
			if (!leaf) return;
			await leaf.setViewState({ type: AGENDA_VIEW_TYPE, active: true });
		}
		workspace.revealLeaf(leaf);
	}

	/**
	 * A cada minuto: refaz o destaque dos editores abertos e a visão de
	 * tarefas, para um @due passar a "vencido" na hora certa.
	 */
	private onClockTick(): void {
		this.app.workspace.iterateAllLeaves((leaf) => {
			const view = leaf.view;
			if (view instanceof MarkdownView) {
				// eslint-disable-next-line @typescript-eslint/no-explicit-any
				const cm = (view.editor as any)?.cm as EditorView | undefined;
				if (cm && typeof cm.dispatch === "function") {
					cm.dispatch({ effects: refreshDecorations.of(null) });
				}
			} else if (view instanceof AgendaView) {
				view.render();
			}
		});
	}

	/**
	 * Arquiva todas as tarefas concluídas (✔) e canceladas (✘) do arquivo
	 * atual para um arquivo separado (configurável). As tarefas arquivadas são
	 * removidas do arquivo de origem.
	 *
	 * O arquivo de destino é criado automaticamente se não existir. As tarefas
	 * são agrupadas sob um cabeçalho com a data de arquivamento, e cada uma
	 * leva @project(Nome) com o projeto de onde saiu.
	 */
	private async archiveTasks(editor: Editor, view: MarkdownView): Promise<void> {
		const sourceFile = view.file;
		if (!sourceFile) {
			new Notice("PlainTasks: nenhum arquivo aberto.");
			return;
		}

		const content = editor.getValue();
		const lines = content.split("\n");

		const { toArchive, toKeep, count } = splitForArchive(lines);

		if (toArchive.length === 0) {
			new Notice("PlainTasks: nenhuma tarefa concluída ou cancelada para arquivar.");
			return;
		}

		// ── Determina o caminho do arquivo de destino ─────────────────────────
		const sourceDir = sourceFile.parent ? sourceFile.parent.path : "";
		const doneFileName = this.settings.doneFileName.endsWith(".md")
			? this.settings.doneFileName
			: `${this.settings.doneFileName}.md`;
		const donePath = sourceDir
			? `${sourceDir}/${doneFileName}`
			: doneFileName;

		// ── Monta o bloco a ser adicionado ao arquivo de destino ──────────────
		const archiveDate = moment().format("YYYY-MM-DD");
		const archiveHeader = `\n## Archived on ${archiveDate} (from [[${sourceFile.basename}]])\n`;
		const archiveBlock = archiveHeader + toArchive.join("\n") + "\n";

		// ── Cria ou atualiza o arquivo de destino ─────────────────────────────
		const existingFile = this.app.vault.getFileByPath(donePath);
		if (existingFile) {
			await this.app.vault.append(existingFile, archiveBlock);
		} else {
			await this.app.vault.create(donePath, `# Done\n${archiveBlock}`);
		}

		// ── Remove as tarefas arquivadas do arquivo de origem ─────────────────
		// Remove linhas em branco duplicadas no topo/final resultantes da remoção
		const newContent = toKeep.join("\n").replace(/\n{3,}/g, "\n\n").trimEnd() + "\n";
		editor.setValue(newContent);

		new Notice(
			`PlainTasks: ${count} tarefa(s) arquivada(s) em "${doneFileName}".`
		);
	}
}

// ─── Visão de tarefas ─────────────────────────────────────────────────────────

const AGENDA_VIEW_TYPE = "plaintasks-agenda";

/**
 * Painel lateral com as tarefas pendentes de todo o vault que pedem atenção:
 * vencidas, de hoje, críticas, de alta prioridade, dos próximos 7 dias e
 * marcadas para replanejar. Clicar em uma tarefa abre a nota na linha dela.
 */
export class AgendaView extends ItemView {
	private tasksByFile = new Map<string, AgendaTask[]>();
	private renderTimer: number | null = null;

	constructor(leaf: WorkspaceLeaf) {
		super(leaf);
	}

	getViewType(): string {
		return AGENDA_VIEW_TYPE;
	}

	getDisplayText(): string {
		return "PlainTasks";
	}

	getIcon(): string {
		return "list-checks";
	}

	async onOpen(): Promise<void> {
		const { vault } = this.app;
		this.registerEvent(vault.on("modify", (file) => this.onFileChanged(file)));
		this.registerEvent(vault.on("create", (file) => this.onFileChanged(file)));
		this.registerEvent(vault.on("delete", (file) => {
			this.tasksByFile.delete(file.path);
			this.scheduleRender();
		}));
		this.registerEvent(vault.on("rename", (file, oldPath) => {
			this.tasksByFile.delete(oldPath);
			this.onFileChanged(file);
		}));
		await this.scanAll();
	}

	async onClose(): Promise<void> {
		if (this.renderTimer !== null) window.clearTimeout(this.renderTimer);
	}

	private async onFileChanged(file: TAbstractFile): Promise<void> {
		if (!(file instanceof TFile)) return;
		await this.scanFile(file);
		this.scheduleRender();
	}

	private async scanFile(file: TFile): Promise<void> {
		if (file.extension !== "md") return;
		const text = await this.app.vault.cachedRead(file);
		// A maioria das notas não tem tarefa nenhuma: descarta sem analisar
		const tasks = text.includes(TASK_PENDING) ? collectAgendaTasks(text.split("\n")) : [];
		if (tasks.length > 0) this.tasksByFile.set(file.path, tasks);
		else this.tasksByFile.delete(file.path);
	}

	async scanAll(): Promise<void> {
		this.tasksByFile.clear();
		for (const file of this.app.vault.getMarkdownFiles()) {
			await this.scanFile(file);
		}
		this.render();
	}

	private scheduleRender(): void {
		if (this.renderTimer !== null) window.clearTimeout(this.renderTimer);
		this.renderTimer = window.setTimeout(() => {
			this.renderTimer = null;
			this.render();
		}, 300);
	}

	render(): void {
		const now = moment().format(NOW_FORMAT);
		const root = this.contentEl;
		const doc = root.ownerDocument;
		while (root.firstChild) root.removeChild(root.firstChild);
		root.classList.add("plaintasks-agenda");

		const el = (tag: string, cls: string, text?: string, parent: HTMLElement = root) => {
			const node = doc.createElement(tag);
			node.className = cls;
			if (text !== undefined) node.textContent = text;
			parent.appendChild(node);
			return node;
		};

		// Agrupa por seção
		type Item = AgendaTask & { path: string; due: string };
		const groups = new Map<AgendaSection, Item[]>();
		for (const [path, tasks] of this.tasksByFile) {
			for (const task of tasks) {
				const section = agendaSection(task.text, now);
				if (!section) continue;
				const items = groups.get(section) ?? [];
				items.push({ ...task, path, due: dueDateOf(task.text) ?? "9999-99-99" });
				groups.set(section, items);
			}
		}

		const header = el("div", "plaintasks-agenda-header");
		el("span", "plaintasks-agenda-heading", "Tarefas", header);
		const refresh = el("button", "plaintasks-agenda-refresh clickable-icon", "↻", header);
		refresh.setAttribute("aria-label", "Atualizar");
		refresh.addEventListener("click", () => {
			this.scanAll();
		});

		if (groups.size === 0) {
			el("div", "plaintasks-agenda-empty", "Nenhuma tarefa vencida, para hoje ou prioritária.");
			return;
		}

		for (const section of AGENDA_SECTIONS) {
			const items = groups.get(section.id);
			if (!items) continue;
			items.sort((a, b) =>
				a.due.localeCompare(b.due) || a.path.localeCompare(b.path) || a.line - b.line
			);

			const sectionEl = el("div", `plaintasks-agenda-section plaintasks-agenda-${section.id}`);
			el("div", "plaintasks-agenda-title", `${section.title} (${items.length})`, sectionEl);

			for (const item of items) {
				const row = el("div", "plaintasks-agenda-item", undefined, sectionEl);
				const textEl = el("div", "plaintasks-agenda-text", undefined, row);
				el("span", "plaintasks-marker plaintasks-pending", TASK_PENDING, textEl);
				textEl.appendChild(doc.createTextNode(" "));
				appendTaskText(textEl, item.text, "pending", now);

				const fileName = item.path.replace(/^.*\//, "").replace(/\.md$/, "");
				const meta = item.project ? `${fileName} · ${item.project}` : fileName;
				el("div", "plaintasks-agenda-meta", meta, row);

				row.addEventListener("click", () => {
					this.openTask(item.path, item.line);
				});
			}
		}
	}

	private async openTask(path: string, line: number): Promise<void> {
		const file = this.app.vault.getFileByPath(path);
		if (!file) return;
		await this.app.workspace.getLeaf(false).openFile(file, { eState: { line } });
	}
}

// ─── Janela "Definir vencimento" ──────────────────────────────────────────────

class DueDateModal extends Modal {
	constructor(app: App, private onSubmit: (date: string | null) => void) {
		super(app);
	}

	onOpen(): void {
		const { contentEl, titleEl } = this;
		titleEl.setText("Definir vencimento");

		const input = contentEl.createEl("input", {
			type: "text",
			cls: "plaintasks-due-input",
			attr: { placeholder: "hoje, amanhã, +3d, +2s, +1m, 25/12, 2026-12-31" },
		});
		const preview = contentEl.createDiv({ cls: "plaintasks-due-preview" });
		contentEl.createDiv({
			cls: "plaintasks-due-help",
			text: "Enter confirma. Deixe vazio para remover o @due.",
		});

		const today = moment().format("YYYY-MM-DD");
		const update = () => {
			const result = resolveDueInput(input.value, today);
			preview.toggleClass("plaintasks-due-invalid", result === null);
			if (result === null) {
				preview.setText("Data não reconhecida.");
			} else if (result.date === null) {
				preview.setText("Remove o @due da tarefa.");
			} else {
				preview.setText(`@due(${result.date}) — ${moment(result.date).format("dddd")}`);
			}
			return result;
		};

		input.addEventListener("input", update);
		input.addEventListener("keydown", (event) => {
			if (event.key !== "Enter" || event.isComposing) return;
			event.preventDefault();
			const result = update();
			if (result === null) return;
			this.close();
			this.onSubmit(result.date);
		});

		update();
		input.focus();
	}

	onClose(): void {
		this.contentEl.empty();
	}
}

// ─── Painel de configurações ──────────────────────────────────────────────────

class PlainTasksSettingTab extends PluginSettingTab {
	plugin: PlainTasksPlugin;

	constructor(app: App, plugin: PlainTasksPlugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	display(): void {
		const { containerEl } = this;
		containerEl.empty();

		containerEl.createEl("h2", { text: "PlainTasks — Configurações" });

		// ── Nome do arquivo de destino ────────────────────────────────────────
		new Setting(containerEl)
			.setName("Archive file name")
			.setDesc(
				"Name of the file where done and cancelled tasks will be archived " +
				"(without .md extension). The file is created in the same folder as " +
				"the source note."
			)
			.addText((text) =>
				text
					.setPlaceholder("done")
					.setValue(this.plugin.settings.doneFileName)
					.onChange(async (value) => {
						this.plugin.settings.doneFileName = value.trim() || "done";
						await this.plugin.saveSettings();
					})
			);

		// ── Adicionar data ao concluir ────────────────────────────────────────
		new Setting(containerEl)
			.setName("Append date when completing")
			.setDesc(
				"Automatically append @done(date) or @cancelled(date) when marking " +
				"a task as done or cancelled."
			)
			.addToggle((toggle) =>
				toggle
					.setValue(this.plugin.settings.appendDateOnComplete)
					.onChange(async (value) => {
						this.plugin.settings.appendDateOnComplete = value;
						await this.plugin.saveSettings();
					})
			);

		// ── Formato de data ───────────────────────────────────────────────────
		new Setting(containerEl)
			.setName("Date format")
			.setDesc(
				"Moment.js format string used for @done() and @cancelled() timestamps. " +
				"Default: YYYY-MM-DD HH:mm"
			)
			.addText((text) =>
				text
					.setPlaceholder("YYYY-MM-DD HH:mm")
					.setValue(this.plugin.settings.dateFormat)
					.onChange(async (value) => {
						this.plugin.settings.dateFormat = value.trim() || "YYYY-MM-DD HH:mm";
						await this.plugin.saveSettings();
					})
			);
	}
}
