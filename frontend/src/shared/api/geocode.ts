import type { LatLon } from "./bench"

export type Place = LatLon & { id: string; label: string }

type PhotonFeature = {
  geometry: { coordinates: [number, number] }
  properties: {
    osm_type: string
    osm_id: number
    name?: string
    street?: string
    housenumber?: string
    city?: string
    district?: string
  }
}

// 地名から場所を探す。経路エンジンの地図（東京の切り出し）の範囲に絞る。
// shortcut: 公開の Photon（komoot）に入力した文字を送っている。社外に出せない地名を扱う本番では Photon を自前で立てる
export async function searchPlaces(q: string): Promise<Place[]> {
  const url = `https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&limit=10&lat=35.68&lon=139.76&bbox=139.4,35.45,140.0,35.9`
  const res = await fetch(url)
  if (!res.ok) throw new Error(`場所を探せませんでした（${res.status}）`)
  const { features } = (await res.json()) as { features: PhotonFeature[] }
  const places = features.map((f) => {
    const p = f.properties
    const name = p.name ?? [p.street, p.housenumber].filter(Boolean).join(" ")
    const area = [p.city, p.district].filter(Boolean).join(" ")
    return {
      id: `${p.osm_type}${p.osm_id}`,
      label: area ? `${name}（${area}）` : name,
      lat: f.geometry.coordinates[1],
      lon: f.geometry.coordinates[0],
    }
  })
  // 駅は路線ごとに別の点があり同じ名前が並ぶので、名前が同じものは最初の1件だけ残す
  return places.filter((p, i) => places.findIndex((q) => q.label === p.label) === i)
}
