import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { viteSingleFile } from 'vite-plugin-singlefile';

// Single-file build: dist/index.html opens by double-click (no server needed).
export default defineConfig({
  plugins: [react(), viteSingleFile()],
  base: './',
  worker: { format: 'es' },
});
