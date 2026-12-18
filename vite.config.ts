import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  build: {
    outDir: 'dist',
    assetsDir: 'assets',
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/three')) return 'three';
          if (id.includes('/src/world/') || id.includes('/src/shaders/')) return 'world';
          if (id.includes('/src/visuals/')) return 'visuals';
          return undefined;
        },
      },
    },
  },
  server: {
    port: 5173,
    host: true,
    open: false,
  },
});
