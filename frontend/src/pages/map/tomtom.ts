import L from "leaflet"
import { UNDER_PANE } from "../../shared/map/routes-map"

// TomTom の開発者アカウント（無料枠）のキー。frontend/.env.local に書く（git に入れない）
export const TOMTOM_KEY: string | undefined = import.meta.env.VITE_TOMTOM_KEY

// 道ごとのふだんの速さ（自由走行の速さ）と今の速さの比で TomTom が色を付けた画像。区切りの値は TomTom の基準
export const TOMTOM_LEVELS = [
  { color: "#3fb24a", label: "ふだんどおり", rules: ["今の速さが、ふだんの速さに近い"] },
  { color: "#f6a823", label: "やや遅い", rules: ["今の速さが、ふだんより遅い"] },
  { color: "#e8202a", label: "遅い", rules: ["今の速さが、ふだんよりかなり遅い"] },
  { color: "#8f1a1a", label: "ほぼ止まっている", rules: ["ほぼ止まっている、または通行止め"] },
]

// 日本は TomTom Orbis Maps の Traffic API だけが対応している（旧版の /traffic/map/4/tile/flow は日本で透明な画像を返す）
export const tomtomLayer = (key: string) =>
  L.tileLayer(
    `https://api.tomtom.com/maps/orbis/traffic/flow/raster/tile/{z}/{x}/{y}?apiVersion=2&style=light&key=${encodeURIComponent(key)}`,
    { pane: UNDER_PANE, maxZoom: 22, attribution: "渋滞 © TomTom" },
  )
