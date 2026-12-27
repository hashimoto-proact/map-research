import { Badge } from "@astryxdesign/core/Badge"
import { Banner } from "@astryxdesign/core/Banner"
import { Button } from "@astryxdesign/core/Button"
import { Card } from "@astryxdesign/core/Card"
import { Divider } from "@astryxdesign/core/Divider"
import { Heading } from "@astryxdesign/core/Heading"
import { HStack } from "@astryxdesign/core/HStack"
import { useMediaQuery } from "@astryxdesign/core/hooks"
import { Layout, LayoutContent, LayoutPanel } from "@astryxdesign/core/Layout"
import { Outline, type OutlineItem } from "@astryxdesign/core/Outline"
import { StackItem } from "@astryxdesign/core/Stack"
import { proportional, Table } from "@astryxdesign/core/Table"
import { Text } from "@astryxdesign/core/Text"
import { VStack } from "@astryxdesign/core/VStack"
import { type CSSProperties, useState } from "react"
import { type BenchKind, type BenchRequest, runBench, type Stats } from "../../shared/api/bench"
import { ENGINE_COLOR, RoutesMap } from "../../shared/map/routes-map"

const P = {
  tokyo: { lat: 35.6812, lon: 139.7671 },
  nihonbashi: { lat: 35.6841, lon: 139.7745 },
  shibuya: { lat: 35.658, lon: 139.7016 },
  nerima: { lat: 35.7357, lon: 139.6516 },
  kasai: { lat: 35.6413, lon: 139.8614 },
  tower: { lat: 35.6586, lon: 139.7454 },
  shinjuku: { lat: 35.6896, lon: 139.7006 },
}

type Scenario = {
  id: string
  title: string
  description: string
  kind: BenchKind
  body: BenchRequest
}
type Section = { id: string; title: string; description: string; scenarios: Scenario[] }

const SECTIONS: Section[] = [
  {
    id: "route",
    title: "1. 1本の経路を引く速さ",
    description:
      "地図に1件ずつ経路を出す場面を想定しています。同じ経路を20回引き、1回あたりの時間を比べます。あわせて、各エンジンが答えた所要時間・距離と、選んだ道（地図の線）の違いも見ます。",
    scenarios: [
      {
        id: "car-short",
        title: "1-1. 車・近距離（東京駅 → 日本橋、約1km）",
        description:
          "短い経路での基本の速さです。どのエンジンも探索する範囲が狭く、差がつきにくい条件です。",
        kind: "route",
        body: { mode: "car", points: [P.tokyo, P.nihonbashi], runs: 20 },
      },
      {
        id: "car-long",
        title: "1-2. 車・長距離（練馬区役所 → 葛西臨海公園、約25km）",
        description:
          "都内を横断する長い経路です。距離が延びると探索する範囲が広がるため、計算方式の差が出やすくなります。",
        kind: "route",
        body: { mode: "car", points: [P.nerima, P.kasai], runs: 20 },
      },
      {
        id: "car-via",
        title: "1-3. 車・経由地あり（東京駅 → 東京タワー → 渋谷 → 新宿）",
        description:
          "立ち寄り先がある巡回の場面です。区間ごとの計算を3回つなぐ分の時間と、区間をまたいだ道の選び方を見ます。",
        kind: "route",
        body: { mode: "car", points: [P.tokyo, P.tower, P.shibuya, P.shinjuku], runs: 20 },
      },
      {
        id: "foot-short",
        title: "1-4. 徒歩・近距離（東京駅 → 日本橋、約1km）",
        description:
          "徒歩の場合です。歩道や駅の通路など、徒歩だけが通れる道の扱いで答えが変わることがあります。",
        kind: "route",
        body: { mode: "foot", points: [P.tokyo, P.nihonbashi], runs: 20 },
      },
    ],
  },
  {
    id: "matrix",
    title: "2. 多対多の所要時間（時間の行列）",
    description:
      "たくさんの出発地と目的地の組み合わせの所要時間を一度に出す場面です。東京のばらばらな N 地点の総当たり（N×N）を3回計算します。Valhalla は2つの行列の計算方式を比べます。GraphHopper の無料版には行列の機能がないため、経路を N×N 回、CPU の数だけ並列に引いて代用しています。",
    scenarios: [
      {
        id: "matrix-10",
        title: "2-1. 車・10×10（100組）",
        description: "小さめの一覧です。1回の画面表示で計算する量の目安です。",
        kind: "matrix",
        body: { mode: "car", n: 10, runs: 3, seed: 42 },
      },
      {
        id: "matrix-25",
        title: "2-2. 車・25×25（625組）",
        description:
          "組の数を6倍強に増やした場合です。行列の機能を持つエンジンと、経路の繰り返しで代用するエンジンの差が広がります。",
        kind: "matrix",
        body: { mode: "car", n: 25, runs: 3, seed: 42 },
      },
    ],
  },
  {
    id: "load",
    title: "3. 問い合わせが重なったときの強さ",
    description:
      "多くの利用者から同時に問い合わせが来る場面です。ばらばらな2点の経路を、決まった本数ずつ同時に流し続け、1件あたりの時間と1秒あたりにさばけた件数を比べます。",
    scenarios: [
      {
        id: "load-8",
        title: "3-1. 車・100件を同時8本",
        description: "ふだんの混み具合を想定した条件です。",
        kind: "load",
        body: { mode: "car", pairs: 100, concurrency: 8, seed: 42 },
      },
      {
        id: "load-32",
        title: "3-2. 車・300件を同時32本",
        description:
          "混み合ったときを想定した条件です。遅い方5%の時間が大きく伸びるエンジンは、混雑時に待たされる人が出やすいことを示します。",
        kind: "load",
        body: { mode: "car", pairs: 300, concurrency: 32, seed: 42 },
      },
    ],
  },
]

const ALL = SECTIONS.flatMap((s) => s.scenarios)

type Result = { running?: boolean; results?: Stats[]; error?: string; ranAt?: string }

const OUTLINE: OutlineItem[] = [
  { id: "route", label: "1本の経路", level: 2 },
  { id: "matrix", label: "多対多", level: 2 },
  { id: "load", label: "同時の問い合わせ", level: 2 },
]

const outlinePanel: CSSProperties = {
  position: "sticky",
  top: 24,
  alignSelf: "start",
  paddingBlockStart: 120,
}

const ms = (v: number) => (v >= 1000 ? `${(v / 1000).toFixed(2)}秒` : `${v}ms`)
const ok = (s: Stats) => s.errors < s.runs && s.runs > 0
const fastestOf = (results: Stats[]) =>
  results
    .filter(ok)
    .reduce<Stats | undefined>((a, b) => (!a || b.median_ms < a.median_ms ? b : a), undefined)
// 最速の中央値に対する倍率。10倍未満は小数1桁、それ以上は整数
const timesOf = (r: Stats, best?: Stats) => {
  if (!ok(r) || !best) return "—"
  const x = r.median_ms / best.median_ms
  return `${x < 10 ? x.toFixed(1) : Math.round(x)}倍`
}

export function BenchPage() {
  const [state, setState] = useState<Record<string, Result>>({})
  const [runningAll, setRunningAll] = useState(false)
  const patch = (id: string, r: Result) => setState((s) => ({ ...s, [id]: { ...s[id], ...r } }))

  const run = async (sc: Scenario) => {
    patch(sc.id, { running: true, error: undefined })
    try {
      const results = await runBench(sc.kind, sc.body)
      patch(sc.id, { running: false, results, ranAt: new Date().toLocaleTimeString("ja-JP") })
    } catch (e) {
      patch(sc.id, { running: false, error: (e as Error).message })
    }
  }

  // 1つずつ順番に。並べて走らせるとエンジン同士の負荷が混ざる
  const runAll = async () => {
    setRunningAll(true)
    for (const sc of ALL) await run(sc)
    setRunningAll(false)
  }

  const busy = runningAll || Object.values(state).some((r) => r.running)
  const isNarrow = useMediaQuery("(max-width: 1024px)")

  return (
    <Layout
      height="auto"
      contentWidth={1040}
      end={
        isNarrow ? undefined : (
          <LayoutPanel
            isScrollable={false}
            label="このページの内容"
            role="complementary"
            style={outlinePanel}
          >
            <Outline items={OUTLINE} />
          </LayoutPanel>
        )
      }
      content={
        <LayoutContent isScrollable={false} padding={8}>
          <VStack gap={8}>
            <VStack gap={3}>
              <Text type="display-1">エンジンの比較</Text>
              <Text as="p">
                OSRM・Valhalla・GraphHopper
                を、計算方式ごとに同じ条件で問い合わせて速さを比べます。各エンジンはライブラリとして直接呼び、計算そのものの時間を測ります。「中央値」は半分の問い合わせがこれより速く返った時間、「遅い方5%」は遅かった5%の境目の時間です。
              </Text>
              <HStack gap={2}>
                <Button
                  label="すべて実行"
                  variant="primary"
                  isLoading={runningAll}
                  isDisabled={busy}
                  onClick={runAll}
                />
              </HStack>
            </VStack>

            {SECTIONS.map((sec) => (
              <VStack key={sec.id} gap={4}>
                <Divider />
                <Heading id={sec.id} level={2}>
                  {sec.title}
                </Heading>
                <Text as="p">{sec.description}</Text>
                {sec.scenarios.map((sc) => {
                  const r = state[sc.id] ?? {}
                  return (
                    <Card key={sc.id}>
                      <VStack gap={3}>
                        <HStack gap={3} vAlign="start">
                          <StackItem size="fill">
                            <VStack gap={1}>
                              <Heading level={3}>{sc.title}</Heading>
                              <Text color="secondary">{sc.description}</Text>
                            </VStack>
                          </StackItem>
                          <VStack gap={1} hAlign="end">
                            <Button
                              label="実行"
                              size="sm"
                              variant="secondary"
                              isLoading={r.running}
                              isDisabled={busy}
                              onClick={() => run(sc)}
                            />
                            {r.ranAt && <Text type="supporting">{r.ranAt}</Text>}
                          </VStack>
                        </HStack>
                        {r.error && (
                          <Banner
                            status="error"
                            title="実行できませんでした"
                            description={r.error}
                          />
                        )}
                        {r.results && <Results kind={sc.kind} results={r.results} />}
                      </VStack>
                    </Card>
                  )
                })}
              </VStack>
            ))}

            <Divider />
            <Text type="supporting">
              地図データ © OpenStreetMap contributors（ODbL）。背景地図は OpenFreeMap（©
              OpenMapTiles）。OSRM は BSD-2、Valhalla は MIT、GraphHopper は Apache-2.0
              のライセンスです。
            </Text>
          </VStack>
        </LayoutContent>
      }
    />
  )
}

type Row = Stats & Record<string, unknown> & { key: string }

function Results({ kind, results }: { kind: BenchKind; results: Stats[] }) {
  const fastest = fastestOf(results)
  const rows = results.map((r) => ({ ...r, key: `${r.engine}-${r.method}` })) as Row[]
  return (
    <VStack gap={3}>
      <Table<Row>
        data={rows}
        idKey="key"
        density="compact"
        columns={[
          {
            key: "engine",
            header: "エンジン・方式",
            width: proportional(1, { minWidth: 200 }),
            renderCell: (r) => (
              <HStack gap={2} vAlign="center" wrap="wrap">
                <Text weight="bold" style={{ color: ENGINE_COLOR[r.engine] }}>
                  {r.engine}
                </Text>
                <Text>{r.method}</Text>
                {r.engine === fastest?.engine && r.method === fastest?.method && (
                  <Badge label="最速" variant="success" />
                )}
              </HStack>
            ),
          },
          {
            key: "median_ms",
            header: "中央値",
            renderCell: (r) => (ok(r) ? ms(r.median_ms) : "—"),
          },
          { key: "times", header: "最速の何倍", renderCell: (r) => timesOf(r, fastest) },
          { key: "p95_ms", header: "遅い方5%", renderCell: (r) => (ok(r) ? ms(r.p95_ms) : "—") },
          ...(kind === "load"
            ? [
                {
                  key: "rps",
                  header: "1秒あたり",
                  renderCell: (r: Row) => (ok(r) ? `${r.rps}件` : "—"),
                },
              ]
            : []),
          ...(kind === "route"
            ? [
                {
                  key: "route",
                  header: "答え（所要時間・距離）",
                  renderCell: (r: Row) =>
                    r.route ? `${Math.round(r.route.sec / 60)}分・${r.route.km.toFixed(1)}km` : "—",
                },
              ]
            : []),
          ...(kind === "matrix"
            ? [
                {
                  key: "cells",
                  header: "行けない組",
                  renderCell: (r: Row) => (r.cells ? `${r.unreachable ?? 0} / ${r.cells}` : "—"),
                },
              ]
            : []),
          {
            key: "error",
            header: "メモ",
            renderCell: (r) =>
              [
                r.emulated && "行列の機能なし。経路を N×N 回で代用",
                r.errors > 0 && `失敗 ${r.errors}件`,
                r.error,
              ]
                .filter(Boolean)
                .join("／"),
          },
        ]}
      />
      {kind === "route" && <RoutesMap results={results} />}
    </VStack>
  )
}
