import { Banner } from "@astryxdesign/core/Banner"
import { Button } from "@astryxdesign/core/Button"
import { HStack } from "@astryxdesign/core/HStack"
import { Layout, LayoutContent, LayoutPanel } from "@astryxdesign/core/Layout"
import { SegmentedControl, SegmentedControlItem } from "@astryxdesign/core/SegmentedControl"
import { proportional, Table } from "@astryxdesign/core/Table"
import { Text } from "@astryxdesign/core/Text"
import { Typeahead } from "@astryxdesign/core/Typeahead"
import { VStack } from "@astryxdesign/core/VStack"
import { useQuery } from "@tanstack/react-query"
import { useState } from "react"
import { type BenchMode, type LatLon, runBench, type Stats } from "../../shared/api/bench"
import { type Place, searchPlaces } from "../../shared/api/geocode"
import { LineSwatch, linesOf, RoutesMap } from "../../shared/map/routes-map"
import { useTrafficOverlay } from "./traffic-overlay"

const placeSource = { search: searchPlaces, bootstrap: () => [] }
const picked = (p: LatLon): Place => ({
  ...p,
  id: `${p.lat},${p.lon}`,
  label: `地図で選んだ地点（${p.lat.toFixed(4)}, ${p.lon.toFixed(4)}）`,
})

type Row = Stats & Record<string, unknown> & { key: string }

export function MapPage({ height }: { height: string }) {
  const [from, setFrom] = useState<Place | null>(null)
  const [to, setTo] = useState<Place | null>(null)
  const [mode, setMode] = useState<BenchMode>("car")
  const traffic = useTrafficOverlay()

  // 6つの方式すべてに同じ経路を1回ずつ問い合わせる
  const route = useQuery({
    queryKey: ["map-route", mode, from?.lat, from?.lon, to?.lat, to?.lon],
    queryFn: ({ signal }) =>
      runBench("route", { mode, points: [from as Place, to as Place], runs: 1 }, signal),
    enabled: Boolean(from && to),
    staleTime: Number.POSITIVE_INFINITY,
  })
  const results = from && to ? route.data : undefined
  const lines = new Map(linesOf(results ?? []).map((l) => [l.key, l]))
  const rows = (results ?? []).map((r) => ({ ...r, key: `${r.engine}-${r.method}` })) as Row[]
  const points = [from, to].filter((p): p is Place => p !== null)

  // 地図のクリックは、出発地が空ならそこへ、あれば目的地へ入れる
  const pick = (p: LatLon) => (from ? setTo(picked(p)) : setFrom(picked(p)))
  const move = (i: number, p: LatLon) => (i === 0 && from ? setFrom(picked(p)) : setTo(picked(p)))

  return (
    <Layout
      height="auto"
      start={
        <LayoutPanel width={320} padding={3} hasDivider label="経路の検索">
          <VStack gap={3}>
            <Typeahead<Place>
              label="出発地"
              placeholder="地名・駅名で探す"
              searchSource={placeSource}
              value={from}
              onChange={setFrom}
              debounceMs={300}
              emptySearchText="見つかりませんでした"
            />
            <Typeahead<Place>
              label="目的地"
              placeholder="地名・駅名で探す"
              searchSource={placeSource}
              value={to}
              onChange={setTo}
              debounceMs={300}
              emptySearchText="見つかりませんでした"
            />
            <HStack gap={2} vAlign="center" wrap="wrap">
              <SegmentedControl
                label="移動手段"
                value={mode}
                onChange={(v) => setMode(v as BenchMode)}
              >
                <SegmentedControlItem value="car" label="車" />
                <SegmentedControlItem value="foot" label="徒歩" />
              </SegmentedControl>
              <Button
                label="入れ替え"
                size="sm"
                variant="secondary"
                isDisabled={!from && !to}
                onClick={() => {
                  setFrom(to)
                  setTo(from)
                }}
              />
            </HStack>
            <Text type="supporting">
              地図をクリックしても地点を選べます（出発地が空なら出発地、あれば目的地）。ピンはドラッグで動かせます。
            </Text>
            {route.error && (
              <Banner
                status="error"
                title="経路を出せませんでした"
                description={(route.error as Error).message}
              />
            )}
            {route.isFetching && <Text color="secondary">6つの方式で計算しています…</Text>}
            {rows.length > 0 && (
              <Table<Row>
                data={rows}
                idKey="key"
                density="compact"
                columns={[
                  {
                    key: "engine",
                    header: "エンジン・方式",
                    width: proportional(1, { minWidth: 120 }),
                    renderCell: (r) => {
                      const l = lines.get(r.key)
                      return (
                        <HStack gap={1} vAlign="center">
                          {l && <LineSwatch line={l} />}
                          <VStack gap={0}>
                            <Text weight="bold" style={{ whiteSpace: "nowrap" }}>
                              {r.engine}
                            </Text>
                            <Text type="supporting">{r.method}</Text>
                          </VStack>
                        </HStack>
                      )
                    },
                  },
                  {
                    key: "route",
                    header: "所要時間",
                    renderCell: (r) =>
                      r.route ? (
                        <VStack gap={0}>
                          <Text>{Math.round(r.route.sec / 60)}分</Text>
                          <Text type="supporting">{r.route.km.toFixed(1)}km</Text>
                        </VStack>
                      ) : (
                        r.error || "経路なし"
                      ),
                  },
                  {
                    key: "median_ms",
                    header: "計算",
                    renderCell: (r) =>
                      r.route
                        ? `${r.median_ms < 10 ? r.median_ms.toFixed(1) : Math.round(r.median_ms)}ms`
                        : "—",
                  },
                ]}
              />
            )}
            {traffic.controls}
            <Text type="supporting">
              地図データ © OpenStreetMap contributors。地名の検索は Photon（komoot）を使っています。
            </Text>
          </VStack>
        </LayoutPanel>
      }
      content={
        <LayoutContent isScrollable={false} padding={0}>
          <RoutesMap
            results={results}
            points={points}
            onPick={pick}
            onMove={move}
            height={height}
            hasLegend={false}
            overlay={traffic.layer}
          />
        </LayoutContent>
      }
    />
  )
}
