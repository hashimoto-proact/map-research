import L from "leaflet"
import { offsetShape, UNDER_PANE } from "../../shared/map/routes-map"

// ME は朝夕（混雑時）、DT は昼間（非混雑時）の旅行速度
export type Period = "ME" | "DT"

type Section = {
  census: string
  // 可視化ツールの道路の種類。10 は高速自動車国道、20 は都市高速、それ以外は一般道
  color: number
  konz: number
  "12H_trf": number
  // 上下線のうち遅い方向の速さ。向きが分からない線はこれで塗る
  speed_ME: number
  speed_DT: number
  // 線は向きが分かれば下りの向きにそろえてある。down・up はその線が下り・上りの車線、pair は上下線が1本の線、空は向きが分からない
  dir: "down" | "up" | "pair" | ""
  me_up: number
  me_down: number
  dt_up: number
  dt_down: number
}

// 渋滞・混雑とみなす速さの上限（km/h、以下）。渋滞は警察庁「交通情報の提供に関する指針」の区分、混雑は VICS の表示で使われる目安
const LIMITS: Record<number, { road: string; jam: number; busy: number }> = {
  10: { road: "高速道路", jam: 40, busy: 60 },
  20: { road: "都市高速", jam: 20, busy: 40 },
}
const GENERAL = { road: "一般道", jam: 10, busy: 20 }
const ROADS = [GENERAL, LIMITS[20], LIMITS[10]]

// 地図の線は canvas で塗るので CSS 変数が効かない。rules は凡例にマウスを乗せたときに出す区切り
export const LEVELS = [
  { color: "#dc2626", label: "渋滞", rules: ROADS.map((l) => `${l.road} ${l.jam}km/h 以下`) },
  { color: "#f97316", label: "混雑", rules: ROADS.map((l) => `${l.road} ${l.jam}〜${l.busy}km/h`) },
  { color: "#16a34a", label: "順調", rules: ROADS.map((l) => `${l.road} ${l.busy}km/h より速い`) },
  { color: "#94a3b8", label: "計測なし", rules: ["旅行速度を測っていない区間"] },
]

// 0 は旅行速度を計測していない区間
function levelOf(s: Section, kmh: number) {
  const l = LIMITS[s.color] ?? GENERAL
  return LEVELS[kmh > 0 ? (kmh <= l.jam ? 0 : kmh <= l.busy ? 1 : 2) : 3]
}
const kmh = (v: number) => (v > 0 ? `${v}km/h` : "計測なし")

// backend の go run ./cmd/census が frontend/public に書く
export async function loadCensus(signal: AbortSignal) {
  const r = await fetch("/census/tokyo.geojson", { signal })
  if (!r.ok || !r.headers.get("content-type")?.includes("json"))
    throw new Error("backend で go run ./cmd/census を実行して、データを取ってきてください。")
  return (await r.json()) as GeoJSON.FeatureCollection
}

// 左側通行なので、下りの向きに進んで左が下り、右が上り。画面上で線をこの px だけ左右にずらして並べる
const SHIFT = 2

type Side = { label: string; me: number; dt: number; offset: number }

function sidesOf(s: Section): Side[] {
  const down = { label: "下り", me: s.me_down, dt: s.dt_down, offset: -SHIFT }
  const up = { label: "上り", me: s.me_up, dt: s.dt_up, offset: SHIFT }
  if (s.dir === "down") return [down]
  if (s.dir === "up") return [up]
  if (s.dir === "pair") return [down, up]
  return [
    {
      label: "上下線のうち遅い方向（向きが分からない区間）",
      me: s.speed_ME,
      dt: s.speed_DT,
      offset: 0,
    },
  ]
}

// 区間の線を上下線ごとに塗る層。ずらす幅は画面上の px なので、ズームが変わるたびに描き直す
class CensusLayer extends L.LayerGroup {
  constructor(
    private fc: GeoJSON.FeatureCollection<GeoJSON.LineString, Section>,
    private period: Period,
  ) {
    super()
  }

  onAdd(map: L.Map) {
    super.onAdd(map)
    this.draw()
    map.on("zoomend", this.draw, this)
    return this
  }

  onRemove(map: L.Map) {
    map.off("zoomend", this.draw, this)
    return super.onRemove(map)
  }

  draw() {
    const map = this._map
    this.clearLayers()
    // 線が数千本あるので SVG ではなく canvas に描く
    const renderer = L.canvas({ pane: UNDER_PANE })
    for (const f of this.fc.features) {
      const s = f.properties
      const shape = f.geometry.coordinates.map(([lon, lat]) => [lat, lon] as [number, number])
      for (const side of sidesOf(s)) {
        const v = this.period === "ME" ? side.me : side.dt
        L.polyline(offsetShape(map, shape, side.offset), {
          renderer,
          color: levelOf(s, v).color,
          weight: 3,
          opacity: 0.9,
        })
          .bindTooltip(
            `${(LIMITS[s.color] ?? GENERAL).road}・${side.label}<br>朝夕（混雑時）${kmh(side.me)}・${levelOf(s, side.me).label} ／ 昼間 ${kmh(side.dt)}・${levelOf(s, side.dt).label}<br>混雑度 ${s.konz}・昼間12時間 ${s["12H_trf"].toLocaleString()}台（上下線の合計）`,
            { sticky: true },
          )
          .addTo(this)
      }
    }
  }
}

export const censusLayer = (fc: GeoJSON.FeatureCollection, period: Period) =>
  new CensusLayer(fc as GeoJSON.FeatureCollection<GeoJSON.LineString, Section>, period)
