// Regras do formato: tarefas, tags, projetos, notas, datas e arquivamento.
const test = require("node:test");
const assert = require("node:assert/strict");
const { plugin: m, NOW } = require("./helpers.cjs");

const eq = assert.deepStrictEqual;

test("parseTask reconhece os três marcadores e a indentação", () => {
	eq(m.parseTask("  ☐ x"), { indent: "  ", marker: "☐", status: "pending", rest: "x" });
	eq(m.parseTask("✔ y").status, "done");
	eq(m.parseTask("\t✘ z").status, "cancelled");
	eq(m.parseTask("☐"), { indent: "", marker: "☐", status: "pending", rest: "" });
	eq(m.parseTask("☐sem espaço"), null);
	eq(m.parseTask("- [ ] markdown"), null);
});

test("findTags acha tags com e sem valor e ignora e-mails", () => {
	const tags = m.findTags("a @high b@c.com @due(2026-01-01) @revisão(x y) (@no)");
	eq(tags.map((t) => [t.name, t.value]), [["high", null], ["due", "2026-01-01"], ["revisão", "x y"]]);
	eq(m.findTags("@critical @low").map((t) => t.name), ["critical", "low"]);
});

test("removeTags tira a tag de qualquer posição, só ela", () => {
	eq(m.removeTags("tarefa @done(2026-01-01 10:00) @high resto", ["done", "cancelled"]), "tarefa @high resto");
	eq(m.removeTags("@done(x) tarefa @cancelled(y)", ["done", "cancelled"]), "tarefa");
	eq(m.removeTags("tarefa @donezo @high", ["done", "high"]), "tarefa @donezo");
});

test("appendTag acrescenta no fim sem duplicar espaços", () => {
	eq(m.appendTag("a @low  ", "@done(x)"), "a @low @done(x)");
	eq(m.appendTag("", "@high"), "@high");
});

test("@due vencido: só em tarefa pendente e só depois da data", () => {
	const kinds = (line) => {
		const task = m.parseTask(line);
		return m.findTags(line).map((tag) => m.tagKind(tag, task && task.status, NOW));
	};
	eq(
		kinds("☐ a @due(2026-12-22) @due(2026-12-23) @due(2026-12-24) @due(2026-12-23 09:00) @due(2026-12-23 11:00) @due(amanhã)"),
		["overdue", "due", "due", "overdue", "due", "due"]
	);
	eq(
		kinds("✔ a @due(2020-01-01) @critical @x @today @replan @done(2026-01-01)"),
		["due", "critical", "generic", "today", "replan", "done"]
	);
});

test("cabeçalho de projeto: linha terminada em dois-pontos", () => {
	eq(m.parseProjectHeader("Projeto X:"), { indent: "", name: "Projeto X" });
	eq(m.parseProjectHeader("  Sub: @high @due(2026-01-01)  "), { indent: "  ", name: "Sub" });
	eq(m.parseProjectHeader("## Casa:"), { indent: "", name: "Casa" });
	for (const line of ["☐ tarefa:", "- item:", "chave::", "texto normal", ":", "> cita:", "1. um:", ""]) {
		eq(m.parseProjectHeader(line), null, line);
	}
});

test("LineClassifier distingue tarefa, nota, projeto, texto e trechos ignorados", () => {
	const kinds = (text, lenient) => {
		const classifier = new m.LineClassifier(lenient);
		return text.split("\n").map((line) => classifier.classify(line).kind);
	};
	eq(
		kinds("Proj:\n  ☐ a\n    nota 1\n    Obs:\n  texto\n  ☐ b\n\n    solta\n☐ c\nsem indent\n```\n  ☐ x\n```"),
		["project", "task", "note", "note", "text", "task", "blank", "text", "task", "text", "skip", "skip", "skip"]
	);
	eq(kinds("---\ntags:\n---\ntags:"), ["skip", "skip", "skip", "project"]);
	eq(kinds("☐ a\nsem indent\nProj:", true), ["task", "note", "note"]);
});

test("arquivamento: tags preservadas, @project e indentação removida", () => {
	const source = [
		"---",
		"tags:",
		"---",
		"✔ solta @done(a)",
		"Trabalho:",
		"  ☐ pendente @high",
		"  ✔ feita @low @done(2026-12-01 10:00)",
		"  Backend:",
		"\t\t✘ cancelada @cancelled(x)",
		"    ✔ já tem @project(Outro) @done(y)",
		"  ✔ volta pro pai",
		"",
		"```",
		"Falso:",
		"  ✔ em código",
		"```",
		"Casa:",
		"✔ sem indent",
		"  ✔ lixo @critical",
	];
	const result = m.splitForArchive(source);
	eq(result.toArchive, [
		"✔ solta @done(a)",
		"✔ feita @low @done(2026-12-01 10:00) @project(Trabalho)",
		"✘ cancelada @cancelled(x) @project(Trabalho / Backend)",
		"✔ já tem @project(Outro) @done(y)",
		"✔ volta pro pai @project(Trabalho)",
		"✔ em código",
		"✔ sem indent",
		"✔ lixo @critical",
	]);
	eq(result.count, 8);
	eq(result.toKeep.length, source.length - 8);
});

test("arquivamento: as notas acompanham a tarefa arquivada", () => {
	const source = "Proj:\n  ✔ feita @done(x)\n    nota da feita\n\tsegunda linha\n  ☐ pendente\n    nota da pendente\n  ✘ canc\n\n    não é nota";
	const result = m.splitForArchive(source.split("\n"));
	eq(result.toArchive, ["✔ feita @done(x) @project(Proj)", "  nota da feita", "  segunda linha", "✘ canc @project(Proj)"]);
	eq(result.count, 2);
	eq(result.toKeep, ["Proj:", "  ☐ pendente", "    nota da pendente", "", "    não é nota"]);
});

test("conversão de listas do Markdown", () => {
	const c = m.convertListItem;
	eq(c("- [ ] a @high", false), "☐ a @high");
	eq(c("  * [x] b", false), "  ✔ b");
	eq(c("\t+ [X] b", false), "\t✔ b");
	eq(c("- [-] c", false), "✘ c");
	eq(c("- [/] d", false), "☐ d");
	eq(c("- e", false), null);
	eq(c("- e", true), "☐ e");
	for (const line of ["---", "* * *", "- - -", "1. um", "texto", "-sem espaço", "☐ já", "**negrito**", ""]) {
		eq(c(line, true), null, line);
	}

	const doc = ["---", "- yaml", "---", "- [ ] a", "- b", "```", "- [ ] code", "```", "  - [x] c", "1. [ ] n"];
	eq(m.convertListItems(doc, 0, 9, false), [{ line: 3, text: "☐ a" }, { line: 8, text: "  ✔ c" }]);
	eq(m.convertListItems(doc, 4, 6, true), [{ line: 4, text: "☐ b" }]);
});

test("New task: converte a linha ou cria abaixo, conforme o tipo da linha", () => {
	eq(m.newTaskAction("comprar pão"), { kind: "convert", text: "☐ comprar pão" });
	eq(m.newTaskAction("  comprar"), { kind: "convert", text: "  ☐ comprar" });
	eq(m.newTaskAction(""), { kind: "convert", text: "☐ " });
	eq(m.newTaskAction("- [x] feito"), { kind: "convert", text: "✔ feito" });
	eq(m.newTaskAction("  ☐ a"), { kind: "below", text: "  ☐ " });
	eq(m.newTaskAction("Casa:"), { kind: "below", text: "  ☐ " });
});

test("concluir/cancelar em lote", () => {
	const lines = ["☐ a @high", "texto", "✔ b @done(antes)", "  ✘ c @cancelled(x) @low"];
	eq(m.toggleStatusLines(lines, "done", "D"), ["✔ a @high @done(D)", null, null, "  ✔ c @low @done(D)"]);
	eq(m.toggleStatusLines(["✔ a @done(x) @high", "✔ b"], "done", "D"), ["☐ a @high", "☐ b"]);
	eq(m.toggleStatusLines(["☐ a"], "cancelled", null), ["✘ a"]);
	eq(m.toggleStatusLines(["texto"], "done", "D"), [null]);
});

test("tags em lote: põe em quem falta, ou tira de todas", () => {
	eq(m.toggleTagLines(["☐ a", "nota", "☐ b @high"], "high"), ["☐ a @high", null, null]);
	eq(m.toggleTagLines(["☐ a @high @low", "✔ b @high"], "high"), ["☐ a @low", "✔ b"]);
	eq(m.toggleTagLines(["☐ "], "replan"), ["☐ @replan"]);
});

test("datas: somas e interpretação do que foi digitado", () => {
	eq(m.addDays("2026-12-30", 3), "2027-01-02");
	eq(m.addMonths("2026-01-31", 1), "2026-02-28");
	eq(m.addMonths("2026-12-15", 2), "2027-02-15");

	const today = "2026-12-23";
	const r = (input) => m.resolveDueInput(input, today);
	eq(r(""), { date: null });
	eq(r("  Hoje "), { date: "2026-12-23" });
	eq(r("amanhã"), { date: "2026-12-24" });
	eq(r("+3"), { date: "2026-12-26" });
	eq(r("+3d"), { date: "2026-12-26" });
	eq(r("+2s"), { date: "2027-01-06" });
	eq(r("+2w"), { date: "2027-01-06" });
	eq(r("+1m"), { date: "2027-01-23" });
	eq(r("2026-12-31"), { date: "2026-12-31" });
	eq(r("25/12"), { date: "2026-12-25" });
	eq(r("1/3"), { date: "2027-03-01" });
	eq(r("05/02/2028"), { date: "2028-02-05" });
	for (const bad of ["31/02", "2026-13-01", "semana que vem", "+x", "32/01/2027"]) eq(r(bad), null, bad);
});

test("definir @due: troca no lugar, acrescenta ou remove", () => {
	eq(m.setDueLines(["☐ a @high", "nota"], "2026-12-31"), ["☐ a @high @due(2026-12-31)", null]);
	eq(m.setDueLines(["☐ a @due(2020-01-01) @high @due(x)"], "2026-12-31"), ["☐ a @due(2026-12-31) @high"]);
	eq(m.setDueLines(["☐ a @due(2026-12-31)"], "2026-12-31"), [null]);
	eq(m.setDueLines(["☐ a @due(2026-12-31) @low"], null), ["☐ a @low"]);
});

test("visão de tarefas: coleta só pendentes relevantes, com o projeto", () => {
	const lines = [
		"☐ sem tag",
		"Trabalho:",
		"  ☐ urgente @critical",
		"  ✔ feita @critical @done(x)",
		"  Backend:",
		"    ☐ api @due(2026-12-20)",
		"```",
		"☐ em código @high",
		"```",
		"☐ solta @today",
	];
	eq(m.collectAgendaTasks(lines), [
		{ line: 2, text: "urgente @critical", project: "Trabalho" },
		{ line: 5, text: "api @due(2026-12-20)", project: "Trabalho / Backend" },
		{ line: 9, text: "solta @today", project: "" },
	]);
});

test("visão de tarefas: cada tarefa cai na seção mais urgente que servir", () => {
	const section = (text) => m.agendaSection(text, NOW);
	eq(section("a @due(2026-12-22) @critical"), "overdue");
	eq(section("a @due(2026-12-23 09:00)"), "overdue");
	eq(section("a @due(2026-12-23)"), "today");
	eq(section("a @today @high"), "today");
	eq(section("a @critical @high"), "critical");
	eq(section("a @high @due(2026-12-25)"), "high");
	eq(section("a @due(2026-12-30)"), "upcoming");
	eq(section("a @due(2026-12-31)"), null);
	eq(section("a @replan @due(2027-06-01)"), "replan");
	eq(section("a @low"), null);
});
