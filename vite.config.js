import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react-swc'

// GitHub Pages serves the project under /Statify/; Vercel serves it at the root.
export default defineConfig({
  plugins: [react()],
  base: process.env.VERCEL ? '/' : '/Statify/',
})
