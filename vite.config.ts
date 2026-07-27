import { defineConfig } from 'vite';

// The hashed build output moves to /bundle/ because /assets/ is taken: that's
// the (gitignored, licensed) art + audio tree the client fetches by URL at
// runtime, and in production the sidecar serves both from one origin.
export default defineConfig({
  build: { assetsDir: 'bundle' },
});
