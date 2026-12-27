import { maplibreGL } from "@maplibre/maplibre-gl-leaflet"
import type L from "leaflet"
import { setWorkerUrl } from "maplibre-gl"
import "maplibre-gl/dist/maplibre-gl.css"
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url"

// MapLibre は描画用の worker を自分の隣から読むが、ビルドではそのファイルが出力されない。Vite にまとめさせて場所を教える
setWorkerUrl(workerUrl)

// OpenFreeMap のベクトルタイル（キー・登録不要）。配色は OSM Bright 系の bright。
// shortcut: 公開サーバに頼っている。本番では OpenFreeMap を自前で立てて URL を替える
const STYLE = "https://tiles.openfreemap.org/styles/bright"

// addBaseLayer は地図の下地を敷く。出典表示はスタイルに入っていて自動で出る。地名は日本語を優先して出す（元のスタイルは英語と現地名の2段）。
export function addBaseLayer(map: L.Map) {
  const gl = maplibreGL({ style: STYLE }).addTo(map)
  const m = gl.getMaplibreMap()
  m.on("style.load", () => {
    for (const layer of m.getStyle().layers) {
      if (layer.type === "symbol" && layer.layout?.["text-field"]) {
        m.setLayoutProperty(layer.id, "text-field", [
          "coalesce",
          ["get", "name:ja"],
          ["get", "name"],
        ])
      }
    }
  })
}
