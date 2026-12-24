// Substituto mínimo do módulo "obsidian" para rodar o plugin fora do app.
// O relógio é fixo e controlado por globalThis.__PLAINTASKS_NOW.
//
// Este arquivo é carregado duas vezes (uma cópia embutida no bundle do plugin
// e outra pelos testes), então as classes ficam em um objeto global único:
// assim um `instanceof TFile` do plugin reconhece o TFile criado no teste.

function createStub() {
	class Notice {
		constructor(message) {
			Notice.messages.push(message);
		}
	}
	Notice.messages = [];

	class Plugin {}
	class PluginSettingTab {}
	class Setting {}
	class Modal {}
	class MarkdownView {}
	class TAbstractFile {}
	class TFile extends TAbstractFile {}

	class ItemView {
		constructor(leaf) {
			this.leaf = leaf;
			this.app = leaf.app;
			this.contentEl = leaf.contentEl;
		}
		registerEvent() {}
	}

	function moment() {
		const now = globalThis.__PLAINTASKS_NOW || "2026-12-23 10:00";
		return {
			format: (fmt) => (fmt === "YYYY-MM-DD" ? now.slice(0, 10) : now),
		};
	}

	return {
		ItemView,
		MarkdownView,
		Modal,
		Notice,
		Plugin,
		PluginSettingTab,
		Setting,
		TAbstractFile,
		TFile,
		moment,
	};
}

globalThis.__PLAINTASKS_OBSIDIAN_STUB = globalThis.__PLAINTASKS_OBSIDIAN_STUB || createStub();
module.exports = globalThis.__PLAINTASKS_OBSIDIAN_STUB;
