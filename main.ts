import {
	App,
	Editor,
	MarkdownPostProcessorContext,
	MarkdownView,
	Notice,
	Plugin,
	PluginSettingTab,
	Setting,
	TFile,
	moment,
} from "obsidian";
import { RangeSetBuilder } from "@codemirror/state";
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
	const projects: { width: number; name: string }[] = [];
	let count = 0;
	let archivingNotes = false;

	const closeProjects = (width: number) => {
		while (projects.length > 0 && projects[projects.length - 1].width >= width) {
			projects.pop();
		}
	};

	for (const line of lines) {
		const info = classifier.classify(line);

		if (info.kind === "note") {
			if (archivingNotes) toArchive.push(`  ${line.trim()}`);
			else toKeep.push(line);
			continue;
		}
		archivingNotes = false;

		const skipped = info.kind === "skip";
		if (!skipped && info.kind !== "blank") {
			closeProjects(indentWidth(/^\s*/.exec(line)![0]));
			if (info.kind === "project") {
				projects.push({ width: indentWidth(info.project.indent), name: info.project.name });
			}
		}

		// parseTask direto: tarefas dentro de bloco de código também são
		// arquivadas, como sempre foram (só não ganham projeto nem notas).
		const task = parseTask(line);
		if (!task || task.status === "pending") {
			toKeep.push(line);
			continue;
		}

		let archived = `${task.marker} ${task.rest.trim()}`.trimEnd();
		const alreadyTagged = findTags(task.rest).some((tag) => tag.name === TAG_PROJECT);
		if (!skipped && projects.length > 0 && !alreadyTagged) {
			const project = projects.map((p) => p.name).join(" / ");
			archived = appendTag(archived, `@${TAG_PROJECT}(${project})`);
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

const plainTasksEditorExtension = ViewPlugin.fromClass(
	class {
		decorations: DecorationSet;

		constructor(view: EditorView) {
			this.decorations = buildDecorations(view);
		}

		update(update: ViewUpdate) {
			if (update.docChanged || update.viewportChanged) {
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
 * Troca o conteúdo de uma linha mexendo só no trecho que mudou, para o
 * cursor não sair do lugar.
 */
function replaceLine(editor: Editor, lineNumber: number, oldText: string, newText: string): void {
	if (oldText === newText) return;
	let start = 0;
	const maxStart = Math.min(oldText.length, newText.length);
	while (start < maxStart && oldText[start] === newText[start]) start++;
	let oldEnd = oldText.length;
	let newEnd = newText.length;
	while (oldEnd > start && newEnd > start && oldText[oldEnd - 1] === newText[newEnd - 1]) {
		oldEnd--;
		newEnd--;
	}
	editor.replaceRange(
		newText.slice(start, newEnd),
		{ line: lineNumber, ch: start },
		{ line: lineNumber, ch: oldEnd }
	);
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
				this.toggleTag(editor, TAG_HIGH);
			},
			hotkeys: [{ modifiers: ["Mod", "Shift"], key: "h" }],
		});

		// ── Comando: Pôr / tirar @replan (marcar para replanejar) ─────────────
		this.addCommand({
			id: "toggle-replan",
			name: "Toggle replan",
			editorCallback: (editor: Editor) => {
				this.toggleTag(editor, TAG_REPLAN);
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
	 * onde quer que estejam na linha.
	 */
	private toggleStatus(editor: Editor, target: "done" | "cancelled"): void {
		const cursor = editor.getCursor();
		const line = editor.getLine(cursor.line);
		const task = parseTask(line);

		if (!task) {
			new Notice("PlainTasks: cursor não está em uma linha de tarefa.");
			return;
		}

		const cleanRest = removeTags(task.rest, [TAG_DONE, TAG_CANCELLED]).trimEnd();

		let newLine: string;
		if (task.status === target) {
			// Desfaz: volta para pendente
			newLine = `${task.indent}${TASK_PENDING} ${cleanRest}`;
		} else {
			const marker = target === "done" ? TASK_DONE : TASK_CANCELLED;
			const tagName = target === "done" ? TAG_DONE : TAG_CANCELLED;
			const rest = this.settings.appendDateOnComplete
				? appendTag(cleanRest, `@${tagName}(${moment().format(this.settings.dateFormat)})`)
				: cleanRest;
			newLine = `${task.indent}${marker} ${rest}`;
		}
		replaceLine(editor, cursor.line, line, newLine);
	}

	/**
	 * Põe ou tira uma tag simples (@high, @replan) da tarefa na linha atual,
	 * sem mexer no estado nem nas outras tags.
	 */
	private toggleTag(editor: Editor, tagName: string): void {
		const cursor = editor.getCursor();
		const line = editor.getLine(cursor.line);
		const task = parseTask(line);

		if (!task) {
			new Notice("PlainTasks: cursor não está em uma linha de tarefa.");
			return;
		}

		const hasTag = findTags(task.rest).some((tag) => tag.name === tagName);
		const rest = hasTag
			? removeTags(task.rest, [tagName]).trimEnd()
			: appendTag(task.rest, `@${tagName}`);
		replaceLine(editor, cursor.line, line, `${task.indent}${task.marker} ${rest}`);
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
