import { HStack } from "@astryxdesign/core/HStack"
import { Text } from "@astryxdesign/core/Text"
import { VStack } from "@astryxdesign/core/VStack"
import L from "leaflet"
import "leaflet/dist/leaflet.css"
import { useEffect, useRef } from "react"
import type { LatLon, Stats } from "../api/bench"
import { addBaseLayer } from "./base-layer"

// 地図の線は SVG で塗るので CSS 変数が効かない。エンジンの色はここで決める
export const ENGINE_COLOR: Record<string, string> = {
  OSRM: "#2563eb",
  Valhalla: "#dc2626",
  GraphHopper: "#16a34a",
}

// 1つ目の方式は濃い色の実線、2つ目は薄い色の破線。同じ道なら濃い線の上に破線が重なって見える
const METHOD_SHADES: Record<string, string[]> = {
  OSRM: ["#1d4ed8", "#93c5fd"],
  Valhalla: ["#b91c1c", "#fca5a5"],
  GraphHopper: ["#15803d", "#86efac"],
}
export const WEIGHT = 5
// 経路の線より下に描く層（渋滞の色分けなど）を置く場所。経路の線は overlayPane（z-index 400）に描く
export const UNDER_PANE = "under"
export const DASH_WEIGHT = 3
// 長さ 1 の線に丸い端を付けて、丸い点にする
const DASH = "1 10"

export type Line = {
  key: string
  label: string
  detail: string
  color: string
  dash?: string
  offset: number
  shape: [number, number][]
}

// エンジンごとに線を横へずらし（画面上のピクセル）、別のエンジンが同じ道を通っても並んで見えるようにする
export function linesOf(results: Stats[]): Line[] {
  const withRoute = results.filter((r) => r.route)
  const engines = [...new Set(withRoute.map((r) => r.engine))]
  return withRoute.map((r, i) => {
    const nth = withRoute.slice(0, i).filter((x) => x.engine === r.engine).length
    const route = r.route as NonNullable<Stats["route"]>
    return {
      key: `${r.engine}-${r.method}`,
      label: `${r.engine} ${r.method ?? ""}`,
      detail: `${Math.round(route.sec / 60)}分・${route.km.toFixed(1)}km`,
      color: METHOD_SHADES[r.engine]?.[nth] ?? "#64748b",
      dash: nth === 0 ? undefined : DASH,
      offset: (engines.indexOf(r.engine) - (engines.length - 1) / 2) * (WEIGHT + 1),
      shape: route.shape,
    }
  })
}

// 各点を、前後の点を結ぶ向きと直角に px だけずらす。ズームが変わるたびに計算し直す
export function offsetShape(m: L.Map, shape: [number, number][], px: number): L.LatLng[] {
  if (px === 0) return shape.map((p) => L.latLng(p))
  const pts = shape.map((p) => m.latLngToLayerPoint(p))
  return pts.map((p, i) => {
    const a = pts[Math.max(i - 1, 0)]
    const b = pts[Math.min(i + 1, pts.length - 1)]
    const len = Math.hypot(b.x - a.x, b.y - a.y) || 1
    return m.layerPointToLatLng(
      L.point(p.x - ((b.y - a.y) / len) * px, p.y + ((b.x - a.x) / len) * px),
    )
  })
}

// 出発・経由・到着のピン。Leaflet の画像アイコンはビルドで場所がずれるので、文字のアイコンにする
function pin(label: string) {
  return L.divIcon({
    className: "",
    iconSize: [28, 28],
    iconAnchor: [14, 14],
    html: `<div style="width:28px;height:28px;border-radius:50%;background:#111;color:#fff;border:2px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.4);display:grid;place-items:center;font:700 12px sans-serif">${label}</div>`,
  })
}
const pinLabel = (i: number, n: number) => (i === 0 ? "出" : i === n - 1 ? "着" : String(i))

type Props = {
  results?: Stats[]
  // 指定するとピンを立てる。onMove があればピンを動かせる
  points?: LatLon[]
  onPick?: (p: LatLon) => void
  onMove?: (i: number, p: LatLon) => void
  height?: string
  hasLegend?: boolean
  // 経路の下に重ねる層。UNDER_PANE に描くように作っておく
  overlay?: L.Layer | null
}

export function RoutesMap({
  results,
  points,
  onPick,
  onMove,
  height = "22rem",
  hasLegend = true,
  overlay,
}: Props) {
  const el = useRef<HTMLDivElement>(null)
  const map = useRef<L.Map>(null)
  const layer = useRef<L.LayerGroup>(null)
  const pins = useRef<L.LayerGroup>(null)
  // クリック時に最新の関数を呼ぶ（地図の作り直しを避ける）
  const handlers = useRef({ onPick, onMove })
  handlers.current = { onPick, onMove }

  useEffect(() => {
    if (!el.current) return
    const m = L.map(el.current).setView([35.68, 139.76], 12)
    addBaseLayer(m)
    m.createPane(UNDER_PANE).style.zIndex = "350"
    map.current = m
    layer.current = L.layerGroup().addTo(m)
    pins.current = L.layerGroup().addTo(m)
    m.on("click", (e) => handlers.current.onPick?.({ lat: e.latlng.lat, lon: e.latlng.lng }))
    // 横のパネルの幅が変わっても地図が枠いっぱいに描かれるようにする
    const ro = new ResizeObserver(() => m.invalidateSize())
    ro.observe(el.current)
    return () => {
      ro.disconnect()
      m.remove()
    }
  }, [])

  useEffect(() => {
    const g = pins.current
    if (!g) return
    g.clearLayers()
    const list = points ?? []
    list.forEach((p, i) => {
      L.marker([p.lat, p.lon], { icon: pin(pinLabel(i, list.length)), draggable: Boolean(onMove) })
        .on("dragend", (e) => {
          const ll = (e.target as L.Marker).getLatLng()
          handlers.current.onMove?.(i, { lat: ll.lat, lon: ll.lng })
        })
        .addTo(g)
    })
  }, [points, onMove])

  useEffect(() => {
    const m = map.current
    if (!m || !overlay) return
    overlay.addTo(m)
    return () => {
      overlay.remove()
    }
  }, [overlay])

  useEffect(() => {
    const m = map.current
    const g = layer.current
    if (!m || !g) return
    const lines = linesOf(results ?? [])
    const draw = () => {
      g.clearLayers()
      for (const l of lines) {
        L.polyline(offsetShape(m, l.shape, l.offset), {
          color: l.color,
          weight: l.dash ? DASH_WEIGHT : WEIGHT,
          opacity: 1,
          dashArray: l.dash,
        })
          .bindTooltip(`${l.label}：${l.detail}`, { sticky: true })
          .addTo(g)
      }
    }
    const bounds = L.latLngBounds(lines.flatMap((l) => l.shape))
    if (bounds.isValid()) m.fitBounds(bounds, { padding: [30, 30], animate: false })
    draw()
    m.on("zoomend", draw)
    return () => {
      m.off("zoomend", draw)
    }
  }, [results])

  return (
    <VStack gap={2}>
      <div ref={el} style={{ height, width: "100%" }} />
      {hasLegend && <Legend results={results} />}
    </VStack>
  )
}

function Legend({ results }: { results?: Stats[] }) {
  return (
    <VStack gap={2}>
      <HStack gap={4} wrap="wrap">
        {linesOf(results ?? []).map((l) => (
          <HStack key={l.key} gap={1} vAlign="center">
            <LineSwatch line={l} />
            <Text type="supporting">
              {l.label}（{l.detail}）
            </Text>
          </HStack>
        ))}
      </HStack>
      <Text type="supporting">
        エンジンごとに線を少し横にずらし、各エンジンの1つ目の方式を濃い色の実線、2つ目を薄い色の丸い点線で描いています。濃い線の上に点線が重なっている所は、同じエンジンの2つの方式が同じ道を選んだ所です。
      </Text>
    </VStack>
  )
}

export function LineSwatch({ line }: { line: Line }) {
  return (
    <svg width={28} height={10} aria-hidden="true">
      <line
        x1={3}
        x2={27}
        y1={5}
        y2={5}
        stroke={line.color}
        strokeWidth={line.dash ? DASH_WEIGHT : WEIGHT}
        strokeDasharray={line.dash}
        strokeLinecap="round"
      />
    </svg>
  )
}
