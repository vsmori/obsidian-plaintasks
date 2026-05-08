import {
	App,
	Editor,
	MarkdownView,
	Notice,
	Plugin,
	PluginSettingTab,
	Setting,
	TFile,
	moment,
} from "obsidian";

// ─── Constantes de formato ────────────────────────────────────────────────────

const TASK_PENDING   = "☐";
const TASK_DONE      = "✔";
const TASK_CANCELLED = "✘";

// Regex para detectar qualquer linha de tarefa (pendente, concluída ou cancelada)
const TASK_LINE_RE = /^(\s*)(☐|✔|✘)\s(.*)$/;

// Regex para detectar o marcador de data/hora no final da linha
const DONE_DATE_RE  = /\s*@done\([^)]*\)\s*$/;
const CANCEL_DATE_RE = /\s*@cancelled\([^)]*\)\s*$/;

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
	 * Insere uma nova linha de tarefa pendente abaixo do cursor.
	 * Se a linha atual já é uma tarefa, a nova tarefa herda o mesmo nível de
	 * indentação; caso contrário, é inserida sem indentação.
	 */
	private insertNewTask(editor: Editor): void {
		const cursor = editor.getCursor();
		const currentLine = editor.getLine(cursor.line);

		// Detecta indentação da linha atual (se for tarefa, mantém; senão, zero)
		const match = TASK_LINE_RE.exec(currentLine);
		const indent = match ? match[1] : "";

		const newTaskLine = `${indent}${TASK_PENDING} `;
		const lineCount = editor.lineCount();

		if (cursor.line === lineCount - 1) {
			// Estamos na última linha: adiciona nova linha ao final
			editor.replaceRange(
				`\n${newTaskLine}`,
				{ line: cursor.line, ch: currentLine.length }
			);
		} else {
			// Insere uma nova linha abaixo da linha atual
			editor.replaceRange(
				`${newTaskLine}\n`,
				{ line: cursor.line + 1, ch: 0 },
				{ line: cursor.line + 1, ch: 0 }
			);
		}

		// Move o cursor para o final da nova linha de tarefa
		editor.setCursor({ line: cursor.line + 1, ch: newTaskLine.length });
	}

	/**
	 * Alterna o estado da tarefa na linha atual entre pendente (☐) e
	 * concluída (✔). Se a tarefa já está cancelada, converte para concluída.
	 */
	private toggleDone(editor: Editor): void {
		const cursor = editor.getCursor();
		const line = editor.getLine(cursor.line);
		const match = TASK_LINE_RE.exec(line);

		if (!match) {
			new Notice("PlainTasks: cursor não está em uma linha de tarefa.");
			return;
		}

		const [, indent, marker, rest] = match;

		// Remove marcadores de data anteriores (done ou cancelled)
		const cleanRest = rest
			.replace(DONE_DATE_RE, "")
			.replace(CANCEL_DATE_RE, "");

		if (marker === TASK_DONE) {
			// Desfaz: volta para pendente
			editor.setLine(cursor.line, `${indent}${TASK_PENDING} ${cleanRest}`);
		} else {
			// Marca como concluída
			const dateSuffix = this.settings.appendDateOnComplete
				? ` @done(${moment().format(this.settings.dateFormat)})`
				: "";
			editor.setLine(
				cursor.line,
				`${indent}${TASK_DONE} ${cleanRest}${dateSuffix}`
			);
		}
	}

	/**
	 * Alterna o estado da tarefa na linha atual entre pendente (☐) e
	 * cancelada (✘). Se a tarefa já está concluída, converte para cancelada.
	 */
	private toggleCancelled(editor: Editor): void {
		const cursor = editor.getCursor();
		const line = editor.getLine(cursor.line);
		const match = TASK_LINE_RE.exec(line);

		if (!match) {
			new Notice("PlainTasks: cursor não está em uma linha de tarefa.");
			return;
		}

		const [, indent, marker, rest] = match;

		const cleanRest = rest
			.replace(DONE_DATE_RE, "")
			.replace(CANCEL_DATE_RE, "");

		if (marker === TASK_CANCELLED) {
			// Desfaz: volta para pendente
			editor.setLine(cursor.line, `${indent}${TASK_PENDING} ${cleanRest}`);
		} else {
			// Marca como cancelada
			const dateSuffix = this.settings.appendDateOnComplete
				? ` @cancelled(${moment().format(this.settings.dateFormat)})`
				: "";
			editor.setLine(
				cursor.line,
				`${indent}${TASK_CANCELLED} ${cleanRest}${dateSuffix}`
			);
		}
	}

	/**
	 * Arquiva todas as tarefas concluídas (✔) e canceladas (✘) do arquivo
	 * atual para um arquivo separado (configurável). As tarefas arquivadas são
	 * removidas do arquivo de origem.
	 *
	 * O arquivo de destino é criado automaticamente se não existir. As tarefas
	 * são agrupadas sob um cabeçalho com a data de arquivamento.
	 */
	private async archiveTasks(editor: Editor, view: MarkdownView): Promise<void> {
		const sourceFile = view.file;
		if (!sourceFile) {
			new Notice("PlainTasks: nenhum arquivo aberto.");
			return;
		}

		const content = editor.getValue();
		const lines = content.split("\n");

		const toArchive: string[] = [];
		const toKeep: string[] = [];

		for (const line of lines) {
			const match = TASK_LINE_RE.exec(line);
			if (match && (match[2] === TASK_DONE || match[2] === TASK_CANCELLED)) {
				toArchive.push(line);
			} else {
				toKeep.push(line);
			}
		}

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
			`PlainTasks: ${toArchive.length} tarefa(s) arquivada(s) em "${doneFileName}".`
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
