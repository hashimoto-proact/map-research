# map-research

オープンソースの主要な経路探索ライブラリ OSRM・Valhalla・GraphHopper を、同じ東京の地図データで動かして比べる。地図の画面では6つの計算方式の経路を重ねて表示し、比較の画面では計算方式ごとの速さを測る。

## 構成

```text
frontend/                画面（React 19 + Vite + TanStack Query + Astryx）。地図（#/）とエンジンの比較（#/bench）
backend/                 Go の API
  cmd/bench              エンジン比較の API（:8080）。3つの計測サーバに同じ条件を配って結果を並べる
  cmd/census             地図に重ねる渋滞の傾向（道路交通センサスの区間と旅行速度）を取ってくる
engines/                 経路エンジン（Docker）。事前計算したデータは各 var/ に置く（git に入れない）
  osm/Tokyo.osm.pbf      3つで共有する東京の地図データ
  osrm/native/           OSRM を Node から直接呼ぶ計測サーバ :9001（BSD-2）。事前計算は CH・MLD
  valhalla/native/       Valhalla を Python から直接呼ぶ計測サーバ :9002（MIT）
  graphhopper/native/    GraphHopper を Java から直接呼ぶ計測サーバ :9003（Apache-2.0）。config.yml が設定
compose.yaml             engines/*/compose.yaml をまとめて起動する
research/                比較のレポート（bench-report.html）
```

## 動かし方

```bash
docker compose up -d   # 3つの計測サーバ。初回は事前計算に時間がかかる
```

Valhalla のタイルは HTTP サーバ版が初回に作る。var/ が空なら先に `docker compose --profile http up -d valhalla` で作ってから止める。
HTTP サーバ版（Valhalla :8002・OSRM :5010〜5012・GraphHopper :8989）は `--profile http` のときだけ起動する。GraphHopper は native と同じ事前計算を使うので同時には動かさない。

```bash
cd backend && go run ./cmd/bench   # :8080
```

```bash
cd frontend && npm install && npm run dev   # http://localhost:3001（地図とエンジンの比較）
```

地図には渋滞のデータを1つ選んで重ねられる（道路交通センサス・国土交通省の交通量API・TomTom Traffic Flow）。交通量APIは開発サーバの proxy（/jartic）を通して呼ぶ。TomTom は開発者アカウント（無料枠）のキーを frontend/.env.local に `VITE_TOMTOM_KEY=キー` と書く（git に入れない）。センサスを使うときは、先に区間を取ってくる（frontend/public/census/ に書く。git に入れない）。

```bash
cd backend && go run ./cmd/census
```

```bash
cd backend && go test ./...
```

Docker に割り当てたメモリが少ないと、エンジンが OOM で落ちる（自動で起動し直す）。3つで 2〜3GB ほど使う。

## 渋滞への拡張

Valhalla は道路ごとの速さ（時間帯別の統計とリアルタイムの値）を読み込むと、所要時間だけでなく選ぶ経路も変える。OSRM（MLD）は道路の速さを差し替えて数秒〜1分で作り直せる。

## 出典

地図データ © OpenStreetMap contributors（ODbL）。画面の地図の見た目は OpenFreeMap（© OpenMapTiles）のベクトルタイル。地名の検索は Photon（komoot）の公開サーバを使う。どちらも本番では自前で立てる。

渋滞の傾向は、国土交通省「令和3年度 全国道路・街路交通情勢調査（一般交通量調査）」の WEB マップ（可視化ツール）のデータを加工して作成。2021年秋の平日の平均の旅行速度で、今の渋滞ではない。交通量は「交通量API（国土交通省）機能による交通量（参考値）」を加工して作成（このサービスは、交通量 API 機能を使用していますが、サービスの内容は国土交通省によって保証されたものではありません）。TomTom の渋滞タイルは © TomTom。
