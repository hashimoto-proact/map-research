// OSRM を Node のライブラリとして直接呼び、通信を挟まない計算時間を測る。
// 計測の約束（3つの計測サーバ共通）: POST /bench/{route,matrix,load} に条件を渡すと、1エンジン分の結果を返す。
import { createServer } from "node:http"
import OSRM from "@project-osrm/osrm"

const MODES = ["car", "foot"]
const METHODS = { ch: "CH", mld: "MLD" }

// 移動手段 × 方式ごとに1つ。データはファイルを直接読む（mmap）ので、使わない分はメモリを取らない
const engines = new Map()
const engineFor = (mode, method) => {
  const key = `${mode}:${method}`
  if (!engines.has(key)) {
    engines.set(key, new OSRM({ path: `/data/${mode}/tokyo.osrm`, algorithm: METHODS[method], mmap_memory: true }))
  }
  return engines.get(key)
}

const call = (osrm, method, opts) =>
  new Promise((ok, ng) => osrm[method](opts, (err, res) => (err ? ng(err) : ok(res))))
const coords = (pts) => pts.map((p) => [p.lon, p.lat])
const now = () => Number(process.hrtime.bigint()) / 1e6

// summarize は ms の配列から中央値・遅い方5%・最小を出す（最も近い順位の値）。
export function summarize(s, ms) {
  if (ms.length === 0) return s
  ms.sort((a, b) => a - b)
  const at = (p) => ms[Math.max(0, Math.min(Math.ceil((p / 100) * ms.length) - 1, ms.length - 1))]
  const r = (v) => Math.round(v * 100) / 100
  return { ...s, min_ms: r(ms[0]), median_ms: r(at(50)), p95_ms: r(at(95)) }
}

async function route(q) {
  const { mode, points, runs } = q
  const osrm = engineFor(mode, q.method)
  const opts = { coordinates: coords(points), overview: "full", geometries: "geojson" }
  const s = { engine: "OSRM", method: METHODS[q.method], runs, errors: 0 }
  try {
    const r = (await call(osrm, "route", opts)).routes[0]
    s.route = { sec: r.duration, km: r.distance / 1000, shape: r.geometry.coordinates.map(([lon, lat]) => [lat, lon]) }
  } catch (e) {
    return { ...s, errors: runs, error: String(e.message ?? e) }
  }
  const ms = []
  for (let i = 0; i < runs; i++) {
    const t = now()
    try {
      await call(osrm, "route", opts)
      ms.push(now() - t)
    } catch (e) {
      s.errors++
      s.error = String(e.message ?? e)
    }
  }
  return summarize(s, ms)
}

async function matrix(q) {
  const { mode, points, runs } = q
  const osrm = engineFor(mode, q.method)
  const opts = { coordinates: coords(points), annotations: ["duration"] }
  const s = { engine: "OSRM", method: METHODS[q.method], runs, errors: 0, cells: points.length ** 2 }
  const ms = []
  for (let i = 0; i < runs; i++) {
    const t = now()
    try {
      const res = await call(osrm, "table", opts)
      ms.push(now() - t)
      if (i === 0) s.unreachable = res.durations.flat().filter((v) => v === null).length
    } catch (e) {
      s.errors++
      s.error = String(e.message ?? e)
    }
  }
  return summarize(s, ms)
}

// load は pairs を concurrency 本ずつ同時に流す。node-osrm は libuv のスレッドで並列に計算する
async function load(q) {
  const { mode, pairs, concurrency } = q
  const osrm = engineFor(mode, q.method)
  const s = { engine: "OSRM", method: METHODS[q.method], runs: pairs.length, errors: 0 }
  const ms = []
  let next = 0
  const start = now()
  const worker = async () => {
    while (next < pairs.length) {
      const p = pairs[next++]
      const t = now()
      try {
        await call(osrm, "route", { coordinates: coords(p), overview: "false" })
        ms.push(now() - t)
      } catch (e) {
        s.errors++
        s.error = String(e.message ?? e)
      }
    }
  }
  await Promise.all(Array.from({ length: concurrency }, worker))
  s.rps = Math.round((ms.length / ((now() - start) / 1000)) * 10) / 10
  return summarize(s, ms)
}

const handlers = { "/bench/route": route, "/bench/matrix": matrix, "/bench/load": load }

createServer((req, res) => {
  const send = (code, body) => {
    res.writeHead(code, { "Content-Type": "application/json" })
    res.end(JSON.stringify(body))
  }
  if (req.method === "GET" && req.url === "/health") return send(200, { ok: true })
  const h = handlers[req.url]
  if (req.method !== "POST" || !h) return send(404, { error: "not found" })
  let body = ""
  req.on("data", (c) => (body += c))
  req.on("end", async () => {
    try {
      const q = JSON.parse(body)
      if (!MODES.includes(q.mode)) return send(400, { error: `mode ${q.mode} はない` })
      q.method ??= "ch"
      if (!METHODS[q.method]) return send(400, { error: `method ${q.method} はない（ch / mld）` })
      send(200, await h(q))
    } catch (e) {
      send(500, { error: String(e.message ?? e) })
    }
  })
}).listen(9000, () => console.log("osrm native bench on :9000"))
