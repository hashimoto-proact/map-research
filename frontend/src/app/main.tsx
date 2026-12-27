import "@astryxdesign/core/reset.css"
import "@astryxdesign/core/astryx.css"
import "@astryxdesign/theme-neutral/theme.css"
import "@fontsource/lato/400.css"
import "@fontsource/lato/700.css"
import "@fontsource/noto-sans-jp/400.css"
import "@fontsource/noto-sans-jp/700.css"
import { AppShell } from "@astryxdesign/core/AppShell"
import { InternationalizationProvider } from "@astryxdesign/core/i18n"
import jaJp from "@astryxdesign/core/locales/ja-JP.generated.js"
import { Text } from "@astryxdesign/core/Text"
import { TopNav, TopNavItem } from "@astryxdesign/core/TopNav"
import { defineTheme, Theme } from "@astryxdesign/core/theme"
import { neutralTheme } from "@astryxdesign/theme-neutral/built"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { StrictMode, useSyncExternalStore } from "react"
import { createRoot } from "react-dom/client"
import { BenchPage } from "../pages/bench/bench-page"
import { MapPage } from "../pages/map/map-page"

// neutral テーマの書体だけ Lato / Noto Sans JP に差し替える
const FONT_FALLBACKS = '"Noto Sans JP", -apple-system, BlinkMacSystemFont, sans-serif'
const appTheme = defineTheme({
  name: "routing-neutral",
  extends: neutralTheme,
  typography: {
    body: { family: "Lato", fallbacks: FONT_FALLBACKS },
    heading: { family: "Lato", fallbacks: FONT_FALLBACKS },
  },
})

const queryClient = new QueryClient()

// ページは2つだけなので、ルーターを入れずに URL の # で切り替える
const subscribe = (cb: () => void) => {
  window.addEventListener("hashchange", cb)
  return () => window.removeEventListener("hashchange", cb)
}
const useHash = () => useSyncExternalStore(subscribe, () => window.location.hash)

function App() {
  const isBench = useHash() === "#/bench"
  return (
    <AppShell
      contentPadding={0}
      height="auto"
      variant="section"
      topNav={
        <TopNav
          heading={<Text weight="bold">経路探索</Text>}
          startContent={
            <>
              <TopNavItem label="地図" href="#/" isSelected={!isBench} />
              <TopNavItem label="エンジンの比較" href="#/bench" isSelected={isBench} />
            </>
          }
        />
      }
    >
      {isBench ? <BenchPage /> : <MapPage height="calc(100dvh - 57px)" />}
    </AppShell>
  )
}

const root = document.getElementById("root")
if (!root) throw new Error("#root がない")

createRoot(root).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <InternationalizationProvider locale="ja" messages={{ ja: jaJp }}>
        <Theme theme={appTheme} mode="light">
          <App />
        </Theme>
      </InternationalizationProvider>
    </QueryClientProvider>
  </StrictMode>,
)
