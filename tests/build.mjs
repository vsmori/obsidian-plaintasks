// Gera tests/.build/plugin.cjs: o plugin com o módulo "obsidian" trocado por
// um substituto, para os testes rodarem em Node puro.
import esbuild from "esbuild";
import { fileURLToPath } from "url";
import path from "path";

const here = path.dirname(fileURLToPath(import.meta.url));

await esbuild.build({
	entryPoints: [path.join(here, "entry.ts")],
	bundle: true,
	format: "cjs",
	platform: "node",
	alias: { obsidian: path.join(here, "stubs", "obsidian.js") },
	outfile: path.join(here, ".build", "plugin.cjs"),
	logLevel: "warning",
});
