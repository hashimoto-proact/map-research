import viteReact from "@vitejs/plugin-react"
import { defineConfig } from "vite"

export default defineConfig({
  server: { port: 3001, proxy: { "/api": "http://localhost:8080" } },
  plugins: [viteReact()],
  // MapLibre を1つにまとめる（事前バンドルすると maplibre-gl-leaflet 側と別物になり、worker の設定が効かない）
  optimizeDeps: { exclude: ["maplibre-gl"] },
})
