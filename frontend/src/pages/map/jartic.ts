import L from "leaflet"
import { UNDER_PANE } from "../../shared/map/routes-map"

// 交通量API利用規約 第5条で、サービスの画面に出すよう求められている文言
export const JARTIC_NOTICE =
  "このサービスは、交通量 API 機能を使用していますが、サービスの内容は国土交通省によって保証されたものではありません。"

// 地図の点は canvas で塗るので CSS 変数が効かない。rules は凡例にマウスを乗せたときに出す区切り
export const JARTIC_LEVELS = {
  jam: { color: "#dc2626", label: "渋滞", rules: ["直近5分の台数が、1時間の中央値の半分未満"] },
  busy: { color: "#f97316", label: "混雑", rules: ["直近5分の台数が、1時間の中央値の8割未満"] },
  smooth: { color: "#16a34a", label: "順調", rules: ["直近5分の台数が、1時間の中央値の8割以上"] },
  unknown: {
    color: "#94a3b8",
    label: "判定できない",
    rules: ["1時間分のデータがそろっていない", "ふだんから台数が少ない（中央値が40台未満）"],
  },
}
type Level = keyof typeof JARTIC_LEVELS

export type Observation = {
  code: number
  lat: number
  lon: number
  vol: number
  median: number
  level: Level
}

// engines/osm/Tokyo.osm.pbf の範囲
const BOX = "139.6165,35.5591,139.9478,35.7836"

// 日本時間の yyyymmddHHMM。交通量APIの時間コードの形
const timeCode = (ms: number) => {
  const d = new Date(ms + 9 * 3600_000)
  const p = (n: number) => String(n).padStart(2, "0")
  return `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}${p(d.getUTCHours())}${p(d.getUTCMinutes())}`
}

// 渋滞すると車が進まず、観測点を通る台数が減る。ふだん多い道で、直近5分が1時間の中央値をどれだけ下回ったかで決める
// shortcut: 台数だけで決める粗い目安。夜間の減少や工事も渋滞に見える。曜日・時刻別の平常値と比べる形にすると良くなる
function levelOf(vol: number, median: number, samples: number): Level {
  if (samples < 6 || median < 40) return "unknown"
  if (vol < median * 0.5) return "jam"
  if (vol < median * 0.8) return "busy"
  return "smooth"
}

const VOLUMES = ["小型交通量", "大型交通量", "車種判別不能交通量"].flatMap((k) => [
  `上り・${k}`,
  `下り・${k}`,
])

// 交通量APIは観測から約20分後に出そろうので、40分前を最新として1時間分を取る。/jartic は vite の proxy
export async function loadJartic(signal: AbortSignal) {
  const to = Math.floor((Date.now() - 40 * 60_000) / 300_000) * 300_000
  const q = new URLSearchParams({
    service: "WFS",
    version: "2.0.0",
    request: "GetFeature",
    typeNames: "t_travospublic_measure_5m",
    srsName: "EPSG:4326",
    outputFormat: "application/json",
    exceptions: "application/json",
    cql_filter: `時間コード>=${timeCode(to - 3600_000)} AND 時間コード<=${timeCode(to)} AND BBOX(ジオメトリ,${BOX},'EPSG:4326')`,
  })
  const r = await fetch(`/jartic/geoserver?${q}`, { signal })
  if (!r.ok) throw new Error(`交通量API ${r.status}`)
  const fc = (await r.json()) as GeoJSON.FeatureCollection<GeoJSON.MultiPoint>

  const series = new Map<number, { t: number; vol: number; lat: number; lon: number }[]>()
  for (const f of fc.features) {
    const p = f.properties ?? {}
    const [lon, lat] = f.geometry.coordinates[0] ?? []
    if (lon === undefined || p["上り・欠測"] === "1" || p["下り・欠測"] === "1") continue
    const vol = VOLUMES.reduce((s, k) => s + (Number(p[k]) || 0), 0)
    const list = series.get(p.常時観測点コード) ?? []
    list.push({ t: p.時間コード, vol, lat, lon })
    series.set(p.常時観測点コード, list)
  }
  const points: Observation[] = [...series].map(([code, s]) => {
    s.sort((a, b) => a.t - b.t)
    const last = s[s.length - 1]
    const vols = s.map((x) => x.vol).sort((a, b) => a - b)
    const median = vols[Math.floor(vols.length / 2)]
    return {
      code,
      lat: last.lat,
      lon: last.lon,
      vol: last.vol,
      median,
      level: levelOf(last.vol, median, s.length),
    }
  })
  return { points, at: new Date(to) }
}

export function jarticLayer(points: Observation[]) {
  const renderer = L.canvas({ pane: UNDER_PANE })
  return L.layerGroup(
    points.map((p) => {
      const lv = JARTIC_LEVELS[p.level]
      return L.circleMarker([p.lat, p.lon], {
        renderer,
        radius: 7,
        color: "#fff",
        weight: 2,
        fillColor: lv.color,
        fillOpacity: 1,
      }).bindTooltip(
        `観測点 ${p.code}：<b>${lv.label}</b><br>直近5分 ${p.vol}台 ／ 1時間の中央値 ${p.median}台`,
      )
    }),
  )
}
