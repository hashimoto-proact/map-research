import { Banner } from "@astryxdesign/core/Banner"
import { HStack } from "@astryxdesign/core/HStack"
import { RadioList, RadioListItem } from "@astryxdesign/core/RadioList"
import { SegmentedControl, SegmentedControlItem } from "@astryxdesign/core/SegmentedControl"
import { Text } from "@astryxdesign/core/Text"
import { Tooltip } from "@astryxdesign/core/Tooltip"
import { VStack } from "@astryxdesign/core/VStack"
import { useQuery } from "@tanstack/react-query"
import { type ReactNode, useMemo, useState } from "react"
import { censusLayer, LEVELS, loadCensus, type Period } from "./census"
import { JARTIC_LEVELS, JARTIC_NOTICE, jarticLayer, loadJartic } from "./jartic"
import { TOMTOM_KEY, TOMTOM_LEVELS, tomtomLayer } from "./tomtom"

type Kind = "none" | "census" | "jartic" | "tomtom"
type Level = { color: string; label: string; rules: string[] }

// 地図に重ねる渋滞のデータを1つ選ぶ。選んだデータの層と、サイドバーに出す操作・凡例・出典を返す
export function useTrafficOverlay() {
  const [kind, setKind] = useState<Kind>("none")
  const [period, setPeriod] = useState<Period>("ME")

  const census = useQuery({
    queryKey: ["census"],
    queryFn: ({ signal }) => loadCensus(signal),
    enabled: kind === "census",
    staleTime: Number.POSITIVE_INFINITY,
    retry: false,
  })
  // 交通量APIは5分ごとに更新される
  const jartic = useQuery({
    queryKey: ["jartic"],
    queryFn: ({ signal }) => loadJartic(signal),
    enabled: kind === "jartic",
    refetchInterval: 5 * 60_000,
  })

  const layer = useMemo(() => {
    if (kind === "census" && census.data) return censusLayer(census.data, period)
    if (kind === "jartic" && jartic.data) return jarticLayer(jartic.data.points)
    if (kind === "tomtom" && TOMTOM_KEY) return tomtomLayer(TOMTOM_KEY)
    return null
  }, [kind, period, census.data, jartic.data])

  const failed = (title: string, e: unknown) => (
    <Banner status="error" title={title} description={(e as Error).message} />
  )
  const detail: Record<Kind, ReactNode> = {
    none: null,
    census: (
      <>
        <SegmentedControl label="時間帯" value={period} onChange={(v) => setPeriod(v as Period)}>
          <SegmentedControlItem value="ME" label="朝夕（混雑時）" />
          <SegmentedControlItem value="DT" label="昼間" />
        </SegmentedControl>
        <Legend levels={LEVELS} />
        {census.isFetching && <Text color="secondary">区間を読み込んでいます…</Text>}
        {census.error && failed("センサスのデータがありません", census.error)}
        <Text type="supporting">
          2021年秋の平日に測った平均の旅行速度で、今の渋滞ではありません。上り・下りを道の左右に分けて塗っています（左側通行なので、進む向きの左側の線がその向きの値）。
          国土交通省「令和3年度 全国道路・街路交通情勢調査（一般交通量調査）」の WEB
          マップのデータを加工して作成。
        </Text>
      </>
    ),
    jartic: (
      <>
        <Legend levels={Object.values(JARTIC_LEVELS)} isDot />
        {jartic.isFetching && <Text color="secondary">交通量を読み込んでいます…</Text>}
        {jartic.error && failed("交通量を取れませんでした", jartic.error)}
        {jartic.data && (
          <Text type="supporting">
            {jartic.data.at.toLocaleTimeString("ja-JP", { hour: "2-digit", minute: "2-digit" })}
            時点（約40分前）の5分間の台数。観測点 {jartic.data.points.length}
            か所（直轄国道）。5分ごとに読み直します。
          </Text>
        )}
        <Text type="supporting">
          交通量API（国土交通省）機能による交通量（参考値）を加工して作成。{JARTIC_NOTICE}
        </Text>
      </>
    ),
    tomtom: TOMTOM_KEY ? (
      <>
        <Legend levels={TOMTOM_LEVELS} />
        <Text type="supporting">
          TomTom Traffic Flow（リアルタイム）。無料枠は1日あたりの読み込み回数に上限があります。
        </Text>
      </>
    ) : (
      <Banner
        status="info"
        title="TomTom のキーがありません"
        description="TomTom の開発者アカウント（無料枠）でキーを作り、frontend/.env.local に VITE_TOMTOM_KEY=キー と書いて npm run dev を起動し直してください。"
      />
    ),
  }

  const controls = (
    <VStack gap={2}>
      <RadioList
        label="重ねる渋滞のデータ"
        value={kind}
        onChange={(v) => setKind(v as Kind)}
        size="sm"
      >
        <RadioListItem value="none" label="なし" />
        <RadioListItem
          value="census"
          label="道路交通センサス"
          description="2021年の平均（朝夕・昼間）"
        />
        <RadioListItem
          value="jartic"
          label="交通量API（国土交通省）"
          description="約40分前の台数（観測点）"
        />
        <RadioListItem
          value="tomtom"
          label="TomTom Traffic Flow"
          description="リアルタイム（キーが必要）"
        />
      </RadioList>
      {detail[kind]}
    </VStack>
  )
  return { layer, controls }
}

// 凡例。色にマウスを乗せると、その色にする区切りを出す
function Legend({ levels, isDot = false }: { levels: Level[]; isDot?: boolean }) {
  return (
    <HStack gap={3} wrap="wrap">
      {levels.map((b) => (
        <Tooltip
          key={b.label}
          content={
            <VStack gap={0}>
              {b.rules.map((r) => (
                <Text key={r} type="inherit" color="inherit">
                  {r}
                </Text>
              ))}
            </VStack>
          }
        >
          <HStack gap={1} vAlign="center">
            <svg width={20} height={10} aria-hidden="true">
              {isDot ? (
                <circle cx={10} cy={5} r={4.5} fill={b.color} />
              ) : (
                <line x1={2} x2={18} y1={5} y2={5} stroke={b.color} strokeWidth={4} />
              )}
            </svg>
            <Text type="supporting">{b.label}</Text>
          </HStack>
        </Tooltip>
      ))}
    </HStack>
  )
}
