import { defineConfig } from 'vite';

// base 用相对路径：任意静态托管 / 子路径 / GitHub Pages 均可直接部署
export default defineConfig({
  base: './',
  build: { outDir: 'dist', assetsDir: 'assets' },
  server: { port: 5173, open: false }
});
