// Destaque no editor (CodeMirror), no modo leitura e a visão de tarefas,
// usando um DOM simulado (jsdom).
const test = require("node:test");
const assert = require("node:assert/strict");
const { JSDOM } = require("jsdom");

const dom = new JSDOM("<!DOCTYPE html><body></body>", { pretendToBeVisual: true });
for (const key of ["Node", "NodeFilter", "document", "MutationObserver"]) {
	globalThis[key] = dom.window[key];
}
globalThis.window = dom.window;
globalThis.requestAnimationFrame = (fn) => setTimeout(fn, 0);
globalThis.getComputedStyle = dom.window.getComputedStyle;

const { plugin: m, obsidian } = require("./helpers.cjs");

const eq = assert.deepStrictEqual;
const document = dom.window.document;

// O plugin liga um relógio (setInterval) ao carregar; fechar a janela encerra
// os temporizadores para o processo de teste terminar.
test.after(() => dom.window.close());

/** Carrega o plugin e devolve a extensão do editor e o pós-processador que ele registra. */
async function loadPlugin() {
	const registered = {};
	const instance = Object.create(m.PlainTasksPlugin.prototype);
	Object.assign(instance, {
		app: {},
		loadData: async () => ({}),
		addCommand() {},
		addSettingTab() {},
		addRibbonIcon() {},
		registerView() {},
		registerInterval() {},
		registerEditorExtension(extension) {
			registered.extension = extension;
		},
		registerMarkdownPostProcessor(processor) {
			registered.processor = processor;
		},
	});
	await instance.onload();
	return registered;
}

function section(html) {
	const el = document.createElement("div");
	el.innerHTML = html;
	document.body.appendChild(el);
	return el;
}

const spans = (el, selector = "p > span") =>
	[...el.querySelectorAll(selector)].map((span) => `${span.className}|${span.textContent.trim()}`);

test("editor: tarefas, tags, projetos e notas ganham classes; código e frontmatter não", async () => {
	const { extension } = await loadPlugin();
	const doc = [
		"---",
		"Proj:",
		"---",
		"Trabalho: @x",
		"  ☐ a @high @due(2026-12-01)",
		"    uma nota",
		"\t✔ b @done(x)",
		"```",
		"☐ code @high",
		"```",
		"prosa @no",
	].join("\n");
	const view = new m.EditorView({
		state: m.EditorState.create({ doc, extensions: [extension] }),
		parent: document.body,
	});
	const lines = [...view.contentDOM.querySelectorAll(".cm-line")];
	eq(
		lines.map((line) => line.className.replace("cm-line", "").trim()),
		[
			"", "", "",
			"cm-plaintasks-project",
			"cm-plaintasks-line cm-plaintasks-line-pending",
			"cm-plaintasks-note",
			"cm-plaintasks-line cm-plaintasks-line-done",
			"", "", "", "",
		]
	);
	eq(
		[...lines[4].querySelectorAll("span")].map((span) => `${span.className}|${span.textContent}`),
		[
			"cm-plaintasks-pending|☐",
			"cm-plaintasks-tag cm-plaintasks-tag-high|@high",
			"cm-plaintasks-tag cm-plaintasks-tag-overdue|@due(2026-12-01)",
		]
	);
	view.destroy();
});

test("modo leitura: o texto não muda e cada linha ganha a classe do seu tipo", async () => {
	const { processor } = await loadPlugin();
	const source = "Casa:\n  ☐ Revisar **contrato** @high `@nao` x@y.com\n    Conferir com @ana.\n    Atenção:\n  ✔ outra @done(2026-12-01 10:00)";
	const el = section(
		"<p>Casa:<br>\n☐ Revisar <strong>contrato</strong> @high <code>@nao</code> x@y.com<br>\nConferir com @ana.<br>\nAtenção:<br>\n✔ outra @done(2026-12-01 10:00)</p>"
	);
	const before = el.textContent;
	processor(el, { getSectionInfo: () => ({ text: source, lineStart: 0, lineEnd: 4 }) });

	eq(el.textContent, before);
	eq(
		[...el.querySelectorAll("p > span")].map((span) => span.className),
		[
			"plaintasks-project",
			"plaintasks-line plaintasks-line-pending",
			"plaintasks-note",
			"plaintasks-note",
			"plaintasks-line plaintasks-line-done",
		]
	);
	eq(spans(el, ".plaintasks-tag, .plaintasks-marker"), [
		"plaintasks-marker plaintasks-pending|☐",
		"plaintasks-tag plaintasks-tag-high|@high",
		"plaintasks-tag plaintasks-tag-generic|@ana",
		"plaintasks-marker plaintasks-done|✔",
		"plaintasks-tag plaintasks-tag-done|@done(2026-12-01 10:00)",
	]);
});

test("modo leitura: sem indentação no arquivo, a linha abaixo da tarefa não é nota", async () => {
	const { processor } = await loadPlugin();
	const el = section("<p>☐ tarefa<br>\ntexto sem indentação</p>");
	processor(el, { getSectionInfo: () => ({ text: "☐ tarefa\ntexto sem indentação", lineStart: 0, lineEnd: 1 }) });
	eq(spans(el), ["plaintasks-line plaintasks-line-pending|☐ tarefa"]);
});

test("modo leitura: bloco indentado é processado, bloco cercado não", async () => {
	const { processor } = await loadPlugin();
	const indented = section("<pre><code>☐ indentada @critical\nSub:\nnada</code></pre>");
	processor(indented, { getSectionInfo: () => ({ text: "x\n\n\t☐ indentada @critical\n\tSub:\n\tnada", lineStart: 2, lineEnd: 4 }) });
	eq(spans(indented, "code > span"), ["plaintasks-line plaintasks-line-pending|☐ indentada @critical", "plaintasks-project|Sub:"]);

	const fenced = section("<pre><code>☐ cercada @critical</code></pre>");
	processor(fenced, { getSectionInfo: () => ({ text: "```\n☐ cercada @critical\n```", lineStart: 0, lineEnd: 2 }) });
	eq(fenced.querySelectorAll("span").length, 0);
});

test("visão de tarefas: agrupa por seção, ordena por vencimento e abre a nota ao clicar", async () => {
	const files = {
		"trabalho/tarefas.md": "Site:\n  ☐ publicar @due(2026-12-20)\n  ☐ revisar @due(2026-12-10) @high\n☐ hoje @today\n✔ feita @critical",
		"casa.md": "☐ consertar @critical\n☐ depois @due(2026-12-28)\n☐ nada",
		"vazio.md": "só texto",
	};
	const opened = [];
	const makeFile = (path) => Object.assign(new obsidian.TFile(), { path, extension: "md" });
	const app = {
		vault: {
			on: () => ({}),
			getMarkdownFiles: () => Object.keys(files).map(makeFile),
			cachedRead: async (file) => files[file.path],
			getFileByPath: (path) => (path in files ? makeFile(path) : null),
		},
		workspace: {
			getLeaf: () => ({ openFile: async (file, state) => opened.push([file.path, state.eState.line]) }),
		},
	};
	const contentEl = document.createElement("div");
	const view = new m.AgendaView({ app, contentEl });
	await view.onOpen();

	const sections = [...contentEl.querySelectorAll(".plaintasks-agenda-section")].map((sectionEl) => [
		sectionEl.querySelector(".plaintasks-agenda-title").textContent,
		[...sectionEl.querySelectorAll(".plaintasks-agenda-item")].map(
			(item) => `${item.querySelector(".plaintasks-agenda-text").textContent} [${item.querySelector(".plaintasks-agenda-meta").textContent}]`
		),
	]);
	eq(sections, [
		["Vencidas (2)", ["☐ revisar @due(2026-12-10) @high [tarefas · Site]", "☐ publicar @due(2026-12-20) [tarefas · Site]"]],
		["Hoje (1)", ["☐ hoje @today [tarefas]"]],
		["Críticas (1)", ["☐ consertar @critical [casa]"]],
		["Próximos 7 dias (1)", ["☐ depois @due(2026-12-28) [casa]"]],
	]);
	eq(contentEl.querySelector(".plaintasks-agenda-overdue .plaintasks-tag-overdue").textContent, "@due(2026-12-10)");

	contentEl.querySelector(".plaintasks-agenda-item").dispatchEvent(new dom.window.Event("click"));
	await new Promise((resolve) => setTimeout(resolve, 0));
	eq(opened, [["trabalho/tarefas.md", 2]]);

	// Sem nada relevante, mostra o estado vazio
	for (const path of Object.keys(files)) files[path] = "☐ nada";
	await view.scanAll();
	assert.ok(contentEl.querySelector(".plaintasks-agenda-empty"));
});
