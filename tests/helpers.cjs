// Utilitários compartilhados pelos testes.
const plugin = require("./.build/plugin.cjs");
const obsidian = require("./stubs/obsidian.js");

const NOW = "2026-12-23 10:00";
globalThis.__PLAINTASKS_NOW = NOW;

/**
 * Editor falso com a parte da API do Obsidian que o plugin usa.
 * `selection` é opcional: { anchor: {line, ch}, head: {line, ch} }.
 */
function fakeEditor(text, cursor = { line: 0, ch: 0 }, selection = null) {
	let lines = text.split("\n");
	let cur = cursor;
	const offset = (pos) =>
		lines.slice(0, pos.line).reduce((sum, line) => sum + line.length + 1, 0) + pos.ch;
	const before = (a, b) => a.line < b.line || (a.line === b.line && a.ch <= b.ch);
	const splice = (from, to, insert) => {
		const value = lines.join("\n");
		lines = (value.slice(0, offset(from)) + insert + value.slice(offset(to))).split("\n");
	};
	return {
		getCursor(which) {
			if (!selection) return cur;
			const [from, to] = before(selection.anchor, selection.head)
				? [selection.anchor, selection.head]
				: [selection.head, selection.anchor];
			return which === "to" ? to : from;
		},
		setCursor(pos) {
			cur = pos;
		},
		getLine: (n) => lines[n],
		getValue: () => lines.join("\n"),
		lineCount: () => lines.length,
		somethingSelected: () => selection !== null,
		listSelections: () => [selection || { anchor: cur, head: cur }],
		replaceRange(insert, from, to = from) {
			// O cursor acompanha o texto quando a troca acontece antes dele, na mesma linha
			if (!insert.includes("\n") && cur.line === from.line && cur.ch >= to.ch) {
				cur = { line: cur.line, ch: cur.ch + insert.length - (to.ch - from.ch) };
			}
			splice(from, to, insert);
		},
		transaction({ changes }) {
			// Posições relativas ao documento original: aplica de trás para frente
			const ordered = [...changes].sort((a, b) => offset(b.from) - offset(a.from));
			for (const change of ordered) splice(change.from, change.to || change.from, change.text);
		},
		get cursor() {
			return cur;
		},
	};
}

/** Instância do plugin sem o Obsidian por trás, só para chamar os métodos dos comandos. */
function fakePlugin(settings = {}) {
	const instance = Object.create(plugin.PlainTasksPlugin.prototype);
	instance.settings = { appendDateOnComplete: true, dateFormat: "YYYY-MM-DD HH:mm", ...settings };
	return instance;
}

/** Mensagens mostradas por Notice desde a última chamada (e limpa a lista). */
function takeNotices() {
	return obsidian.Notice.messages.splice(0);
}

module.exports = { plugin, obsidian, NOW, fakeEditor, fakePlugin, takeNotices };
