export type LatLon = { lat: number; lon: number }

export type BenchMode = "car" | "foot"
export type BenchKind = "route" | "matrix" | "load"
export type BenchRequest = {
  mode: BenchMode
  points?: LatLon[]
  runs?: number
  n?: number
  pairs?: number
  concurrency?: number
  seed?: number
}
export type Stats = {
  engine: string
  method?: string // 計算方式（CH・MLD など）
  runs: number
  errors: number
  error?: string
  median_ms: number
  p95_ms: number
  min_ms: number
  rps?: number
  route?: { sec: number; km: number; shape: [number, number][] }
  cells?: number
  unreachable?: number
  emulated?: boolean
}

export async function runBench(
  kind: BenchKind,
  body: BenchRequest,
  signal?: AbortSignal,
): Promise<Stats[]> {
  const res = await fetch(`/api/bench/${kind}`, {
    signal,
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  })
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? `${res.status}`)
  return (await res.json()) as Stats[]
}
