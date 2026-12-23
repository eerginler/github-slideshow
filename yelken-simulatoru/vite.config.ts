import { defineConfig } from 'vitest/config';
import { viteSingleFile } from 'vite-plugin-singlefile';
export default defineConfig({
  base: './',
  plugins: [viteSingleFile({ removeViteModuleLoader: true })],
  build: { target: 'es2022', chunkSizeWarningLimit: 4000 },
  server: { port: 5199, host: '127.0.0.1' },
  test: { include: ['tests/**/*.test.ts'] },
});
