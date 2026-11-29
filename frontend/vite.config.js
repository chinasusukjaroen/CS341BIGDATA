import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';

function loadPortOverrides() {
  try {
    const { PORT, FRONTEND_PORT } = parseEnv(readFileSync(new URL('../.env', import.meta.url), 'utf8'));
    return { PORT, FRONTEND_PORT };
  } catch (error) {
    if (error.code === 'ENOENT') return {};
    throw new Error('Unable to read the root .env file.');
  }
}

function readPort(name, overrides, fallback) {
  const value = (process.env[name] ?? overrides[name])?.trim() || String(fallback);
  if (!/^\d+$/.test(value) || Number(value) < 1 || Number(value) > 65535) {
    throw new Error(`${name} must be an integer from 1 to 65535.`);
  }
  return Number(value);
}

export default defineConfig(({ command }) => {
  const baseConfig = {
    plugins: [react(), tailwindcss()],
    envDir: false,
    envPrefix: [],
  };
  if (command !== 'serve') return baseConfig;

  const overrides = loadPortOverrides();
  return {
    ...baseConfig,
    server: {
      host: '127.0.0.1',
      port: readPort('FRONTEND_PORT', overrides, 5173),
      strictPort: true,
      proxy: {
        '^/api(?:/|\\?|$)': `http://127.0.0.1:${readPort('PORT', overrides, 3000)}`,
      },
    },
  };
});
