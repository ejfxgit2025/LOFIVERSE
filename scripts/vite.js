// Use this project's matching esbuild binary, not a desktop-shell override.
// This process is the normal Vite command; it does not spawn a background server.
delete process.env.ESBUILD_BINARY_PATH;
await import(new URL('../node_modules/vite/bin/vite.js', import.meta.url));
