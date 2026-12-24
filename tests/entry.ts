// Ponto de entrada do bundle de teste: o plugin inteiro mais as peças do
// CodeMirror que os testes usam (a mesma instância que o plugin enxerga).
export * from "../main";
export { default as PlainTasksPlugin } from "../main";
export { EditorView } from "@codemirror/view";
export { EditorState } from "@codemirror/state";
