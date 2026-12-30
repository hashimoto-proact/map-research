// census は令和3年度 道路交通センサスの区間（線）と旅行速度を、国土交通省の可視化ツールが配るタイルから東京の範囲だけ集め、1つの GeoJSON にする。
// タイルの速さは上下線のうち遅い方向だけなので、箇所別基本表（CSV）とつないで上り・下りの速さを足し、線ごとにどちらの車線かを付ける。
// 出典: 令和3年度 全国道路・街路交通情勢調査 一般交通量調査結果WEBマップ・箇所別基本表（国土交通省）
package main

import (
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"log"
	"maps"
	"math"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"sync"
	"time"
)

const base = "https://www.mlit.go.jp/road/ir/ir-data/census_visualizationR3"

// 可視化ツールの道路の種類ごとのタイル（高速自動車国道・都市高速・直轄国道・その他の国道・主要地方道・一般都道府県道と指定市の一般市道）。ズーム13だけある
var layers = []string{"drm10", "drm20", "drm31", "drm32", "drm40_50", "drm60_70"}

const zoom = 13

// props はタイルの区間の値。速さ（speed_ME・speed_DT）は上下線のうち遅い方向
type props struct {
	Census  string  `json:"census"`
	Color   int     `json:"color"` // 道路の種類。10 は高速自動車国道、20 は都市高速
	Konz    float64 `json:"konz"`
	Trf12   float64 `json:"12H_trf"`
	SpeedME float64 `json:"speed_ME"`
	SpeedDT float64 `json:"speed_DT"`
}

type feature struct {
	Geometry struct {
		Type        string          `json:"type"`
		Coordinates json.RawMessage `json:"coordinates"`
	} `json:"geometry"`
	Properties props `json:"properties"`
}

func (f feature) lines() ([][][2]float64, error) {
	if f.Geometry.Type == "LineString" {
		var l [][2]float64
		err := json.Unmarshal(f.Geometry.Coordinates, &l)
		return [][][2]float64{l}, err
	}
	var ls [][][2]float64
	err := json.Unmarshal(f.Geometry.Coordinates, &ls)
	return ls, err
}

// line は書き出す1本の線。座標は向きが分かる区間では下りの向きにそろえる
type line struct {
	Type     string `json:"type"`
	Geometry struct {
		Type        string       `json:"type"`
		Coordinates [][2]float64 `json:"coordinates"`
	} `json:"geometry"`
	Properties struct {
		props
		Dir    string  `json:"dir"` // down: 下りの車線、up: 上りの車線、pair: 上下線が1本の線、空: 向きが分からない
		MEUp   float64 `json:"me_up"`
		MEDown float64 `json:"me_down"`
		DTUp   float64 `json:"dt_up"`
		DTDown float64 `json:"dt_down"`
	} `json:"properties"`
}

func main() {
	// 既定は engines/osm/Tokyo.osm.pbf の範囲
	minLon := flag.Float64("min-lon", 139.6165, "")
	minLat := flag.Float64("min-lat", 35.5591, "")
	maxLon := flag.Float64("max-lon", 139.9478, "")
	maxLat := flag.Float64("max-lat", 35.7836, "")
	out := flag.String("out", "../frontend/public/census/tokyo.geojson", "")
	flag.Parse()

	x0, y0 := tile(*minLon, *maxLat)
	x1, y1 := tile(*maxLon, *minLat)
	type job struct {
		layer string
		x, y  int
	}
	jobs := make(chan job)
	go func() {
		for _, l := range layers {
			for x := x0; x <= x1; x++ {
				for y := y0; y <= y1; y++ {
					jobs <- job{l, x, y}
				}
			}
		}
		close(jobs)
	}()

	// タイルの境をまたぐ区間は両方のタイルに同じ形で入っているので、区間番号と形で1つにする
	var mu sync.Mutex
	seen := map[string]bool{}
	var all []feature
	var wg sync.WaitGroup
	c := &http.Client{Timeout: 30 * time.Second}
	errs := make(chan error, 1)
	for range 4 {
		wg.Go(func() {
			for j := range jobs {
				fs, err := fetch(c, fmt.Sprintf("%s/%s/%d/%d/%d.geojson", base, j.layer, zoom, j.x, j.y))
				if err != nil {
					select {
					case errs <- err:
					default:
					}
					continue
				}
				mu.Lock()
				for _, f := range fs {
					k := f.Properties.Census + string(f.Geometry.Coordinates)
					if !seen[k] {
						seen[k] = true
						all = append(all, f)
					}
				}
				mu.Unlock()
			}
		})
	}
	wg.Wait()
	select {
	case err := <-errs:
		log.Fatal(err)
	default:
	}

	// 区間番号の先頭2桁（都道府県）ごとに箇所別基本表を読む
	table := map[string]kasyo{}
	loaded := map[string]bool{}
	for _, f := range all {
		pref := f.Properties.Census[:2]
		if loaded[pref] {
			continue
		}
		loaded[pref] = true
		m, err := loadKasyo(c, pref)
		if err != nil {
			log.Fatal(err)
		}
		maps.Copy(table, m)
	}
	lines, err := orient(all, table)
	if err != nil {
		log.Fatal(err)
	}

	if err := os.MkdirAll(filepath.Dir(*out), 0o755); err != nil {
		log.Fatal(err)
	}
	b, err := json.Marshal(map[string]any{"type": "FeatureCollection", "features": lines})
	if err != nil {
		log.Fatal(err)
	}
	if err := os.WriteFile(*out, b, 0o644); err != nil {
		log.Fatal(err)
	}
	n := map[string]int{}
	for _, l := range lines {
		n[l.Properties.Dir]++
	}
	log.Printf("%d 本の線を %s に書きました（%.1f MB）。下り %d・上り %d・上下線が1本 %d・向きが分からない %d",
		len(lines), *out, float64(len(b))/1e6, n["down"], n["up"], n["pair"], n[""])
}

// orient は区間ごとに下りの向きを決め、線を下りの向きにそろえて、上り・下りのどちらの車線かと上下別の速さを付ける
func orient(all []feature, table map[string]kasyo) ([]line, error) {
	type sec struct {
		p     props
		ll    [][][2]float64
		lines [][]pt
	}
	secs := map[string]*sec{}
	var order []string
	for _, f := range all {
		ls, err := f.lines()
		if err != nil {
			return nil, err
		}
		s := secs[f.Properties.Census]
		if s == nil {
			s = &sec{p: f.Properties}
			secs[f.Properties.Census] = s
			order = append(order, f.Properties.Census)
		}
		for _, l := range ls {
			if len(l) < 2 {
				continue
			}
			ps := make([]pt, len(l))
			for i, c := range l {
				ps[i] = project(c)
			}
			s.ll, s.lines = append(s.ll, l), append(s.lines, ps)
		}
	}
	linesOf := func(id string) [][]pt {
		if s := secs[id]; s != nil {
			return s.lines
		}
		return nil
	}

	var out []line
	for _, id := range order {
		s := secs[id]
		k, known := table[id]
		axis, ok := downAxis(s.lines, linesOf(k.start), linesOf(k.end))
		dirs := make([]string, len(s.lines))
		if known && ok {
			for i, l := range s.lines {
				if (l[len(l)-1].x-l[0].x)*axis.x+(l[len(l)-1].y-l[0].y)*axis.y < 0 {
					slices.Reverse(l)
					slices.Reverse(s.ll[i])
				}
			}
			dirs = sides(s.lines)
		}
		for i, ll := range s.ll {
			var o line
			o.Type = "Feature"
			o.Geometry.Type = "LineString"
			o.Geometry.Coordinates = ll
			o.Properties.props = s.p
			o.Properties.Dir = dirs[i]
			o.Properties.MEUp, o.Properties.MEDown, o.Properties.DTUp, o.Properties.DTDown = k.meUp, k.meDown, k.dtUp, k.dtDown
			out = append(out, o)
		}
	}
	return out, nil
}

// fetch は1枚のタイルを読む。区間のない所は 404 なので空として扱う
func fetch(c *http.Client, url string) ([]feature, error) {
	resp, err := c.Get(url)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode == http.StatusNotFound {
		return nil, nil
	}
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("%s: %d", url, resp.StatusCode)
	}
	b, err := io.ReadAll(resp.Body)
	if err != nil {
		return nil, err
	}
	var fc struct {
		Features []feature `json:"features"`
	}
	if err := json.Unmarshal(b, &fc); err != nil {
		return nil, fmt.Errorf("%s: %w", url, err)
	}
	return fc.Features, nil
}

// tile は経度・緯度を含むタイルの番号（Web メルカトル）
func tile(lon, lat float64) (int, int) {
	n := math.Exp2(zoom)
	r := lat * math.Pi / 180
	return int((lon + 180) / 360 * n), int((1 - math.Asinh(math.Tan(r))/math.Pi) / 2 * n)
}
