// Comandos do plugin rodando contra um editor falso.
const test = require("node:test");
const assert = require("node:assert/strict");
const { fakeEditor, fakePlugin, takeNotices } = require("./helpers.cjs");

const eq = assert.deepStrictEqual;
const STAMP = "2026-12-23 10:00";

function run(method, text, { cursor, selection, settings, args = [] } = {}) {
	const editor = fakeEditor(text, cursor, selection);
	fakePlugin(settings)[method](editor, ...args);
	return editor;
}

test("concluir preserva as tags e desfazer remove só o @done", () => {
	eq(run("toggleDone", "  ☐ a @high @due(2026-01-01)").getValue(), `  ✔ a @high @due(2026-01-01) @done(${STAMP})`);
	eq(run("toggleDone", "✔ a @done(2026-01-01 10:00) @high @x(y)").getValue(), "☐ a @high @x(y)");
	eq(run("toggleDone", "☐ a @low", { settings: { appendDateOnComplete: false } }).getValue(), "✔ a @low");
	eq(run("toggleDone", "☐ ").getValue(), `✔ @done(${STAMP})`);
});

test("cancelar troca o estado e o carimbo", () => {
	eq(run("toggleCancelled", "✔ a @done(q) @low").getValue(), `✘ a @low @cancelled(${STAMP})`);
	eq(run("toggleCancelled", "✘ a @cancelled(q) @low").getValue(), "☐ a @low");
});

test("fora de uma tarefa o comando só avisa", () => {
	takeNotices();
	eq(run("toggleDone", "texto").getValue(), "texto");
	assert.match(takeNotices()[0], /não está em uma linha de tarefa/);
});

test("com várias linhas selecionadas o comando age em todas as tarefas", () => {
	const text = "☐ a\n  nota\n☐ b @high\ntexto\n☐ fora";
	const selection = { anchor: { line: 0, ch: 1 }, head: { line: 3, ch: 2 } };
	eq(
		run("toggleDone", text, { selection }).getValue(),
		`✔ a @done(${STAMP})\n  nota\n✔ b @high @done(${STAMP})\ntexto\n☐ fora`
	);
	// Seleção de baixo para cima, terminando no começo de uma linha: essa linha fica de fora
	const upward = { anchor: { line: 2, ch: 0 }, head: { line: 0, ch: 0 } };
	eq(run("toggleCancelled", text, { selection: upward }).getValue(), `✘ a @cancelled(${STAMP})\n  nota\n☐ b @high\ntexto\n☐ fora`);

	takeNotices();
	const noTasks = { anchor: { line: 1, ch: 0 }, head: { line: 2, ch: 2 } };
	run("toggleDone", "☐ a\ntexto\nmais", { selection: noTasks });
	assert.match(takeNotices()[0], /nenhuma tarefa nas linhas selecionadas/);
});

test("New task converte a linha com conteúdo e mantém o cursor no texto", () => {
	let editor = run("insertNewTask", "um\ncomprar pão\ntres", { cursor: { line: 1, ch: 4 } });
	eq([editor.getValue(), editor.cursor], ["um\n☐ comprar pão\ntres", { line: 1, ch: 6 }]);

	editor = run("insertNewTask", "comprar");
	eq([editor.getValue(), editor.cursor.ch], ["☐ comprar", 2]);

	editor = run("insertNewTask", "");
	eq([editor.getValue(), editor.cursor.ch], ["☐ ", 2]);
});

test("New task em tarefa ou projeto cria a tarefa na linha de baixo", () => {
	let editor = run("insertNewTask", "  ☐ a\nfim", { cursor: { line: 0, ch: 2 } });
	eq([editor.getValue(), editor.cursor], ["  ☐ a\n  ☐ \nfim", { line: 1, ch: 4 }]);

	editor = run("insertNewTask", "Casa:", { cursor: { line: 0, ch: 5 } });
	eq([editor.getValue(), editor.cursor], ["Casa:\n  ☐ ", { line: 1, ch: 4 }]);
});

test("Add note abre a linha indentada abaixo da tarefa ou continua a nota", () => {
	let editor = run("addNote", "Proj:\n  ☐ a\n  ☐ b", { cursor: { line: 1, ch: 0 } });
	eq([editor.getValue(), editor.cursor], ["Proj:\n  ☐ a\n    \n  ☐ b", { line: 2, ch: 4 }]);

	editor = run("addNote", "☐ a\n   nota", { cursor: { line: 1, ch: 0 } });
	eq([editor.getValue(), editor.cursor], ["☐ a\n   nota\n   ", { line: 2, ch: 3 }]);

	eq(run("addNote", "\t☐ a").getValue(), "\t☐ a\n\t\t");
	eq(run("addNote", "texto").getValue(), "texto");
});

test("Convert bullets: nota inteira só checkboxes, seleção também bullets", () => {
	eq(run("convertBullets", "- [ ] a\n- b\n- [x] c").getValue(), "☐ a\n- b\n✔ c");

	const selection = { anchor: { line: 1, ch: 0 }, head: { line: 3, ch: 0 } };
	eq(run("convertBullets", "- [ ] a\n- b\n- c\n- d", { selection }).getValue(), "- [ ] a\n☐ b\n☐ c\n- d");

	takeNotices();
	run("convertBullets", "- só bullet");
	assert.match(takeNotices()[0], /selecione as linhas/);
});
