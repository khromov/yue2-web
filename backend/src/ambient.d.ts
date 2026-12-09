// Vite asset imports in the app's ONNX engine (reached through type-only imports; the server
// never loads that engine).
declare module '*?url' {
	const url: string;
	export default url;
}
