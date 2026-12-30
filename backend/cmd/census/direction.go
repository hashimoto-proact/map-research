package main

import (
	"encoding/csv"
	"fmt"
	"math"
	"net/http"
	"strconv"
)

// 箇所別基本表（CSV）の列。ヘッダは Shift_JIS なので、位置で読む（令和3年度の159列の形）
const (
	colID     = 0  // 交通調査基本区間番号
	colStart  = 7  // 起点側／交通調査基本区間番号
	colEnd    = 12 // 終点側／交通調査基本区間番号
	colMEUp   = 75 // 朝夕（混雑時）／上り／旅行速度／合計
	colMEDown = 82 // 朝夕（混雑時）／下り／旅行速度／合計
	colDTUp   = 89 // 昼間（非混雑時）／上り／旅行速度／合計
	colDTDown = 96 // 昼間（非混雑時）／下り／旅行速度／合計
	kasyoCols = 159
)

type kasyo struct {
	start, end                 string
	meUp, meDown, dtUp, dtDown float64
}

// loadKasyo は都道府県の箇所別基本表を読む。区間番号の先頭2桁が都道府県コード
func loadKasyo(c *http.Client, pref string) (map[string]kasyo, error) {
	url := fmt.Sprintf("https://www.mlit.go.jp/road/census/r3/data/csv/kasyo%s.csv", pref)
	resp, err := c.Get(url)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("%s: %d", url, resp.StatusCode)
	}
	// Shift_JIS の2バイト目にカンマや引用符は出てこないので、そのまま区切れる
	r := csv.NewReader(resp.Body)
	r.FieldsPerRecord = -1
	rows, err := r.ReadAll()
	if err != nil {
		return nil, fmt.Errorf("%s: %w", url, err)
	}
	if len(rows) == 0 || len(rows[0]) != kasyoCols {
		return nil, fmt.Errorf("%s: 列の数が %d ではない（表の形が変わった）", url, kasyoCols)
	}
	num := func(s string) float64 { v, _ := strconv.ParseFloat(s, 64); return v }
	m := map[string]kasyo{}
	for _, row := range rows[1:] {
		if len(row) == kasyoCols {
			m[row[colID]] = kasyo{row[colStart], row[colEnd], num(row[colMEUp]), num(row[colMEDown]), num(row[colDTUp]), num(row[colDTDown])}
		}
	}
	return m, nil
}

type pt struct{ x, y float64 }

// 東京あたりで経度・緯度を m に直す（距離と向きを比べるだけなので平面で足りる）
func project(c [2]float64) pt {
	return pt{c[0] * 111320 * math.Cos(35.68*math.Pi/180), c[1] * 110540}
}

func dist2(a, b pt) float64 { return (a.x-b.x)*(a.x-b.x) + (a.y-b.y)*(a.y-b.y) }

// nearestTo は vs のうち、ws のどれかに最も近い点
func nearestTo(vs, ws []pt) pt {
	best, d := vs[0], math.Inf(1)
	for _, v := range vs {
		for _, w := range ws {
			if x := dist2(v, w); x < d {
				best, d = v, x
			}
		}
	}
	return best
}

func farthestFrom(vs []pt, p pt) pt {
	best := vs[0]
	for _, v := range vs {
		if dist2(v, p) > dist2(best, p) {
			best = v
		}
	}
	return best
}

func flatten(lines [][]pt) []pt {
	var out []pt
	for _, l := range lines {
		out = append(out, l...)
	}
	return out
}

// downAxis は区間の下り（起点→終点）の向きの単位ベクトル。前後の区間のどちらに近い端かで決める。
// 前後の区間がどちらも範囲の外なら決められない（ok=false）
func downAxis(self, before, after [][]pt) (pt, bool) {
	vs := flatten(self)
	var s, e pt
	switch {
	case len(before) > 0 && len(after) > 0:
		s, e = nearestTo(vs, flatten(before)), nearestTo(vs, flatten(after))
	case len(before) > 0:
		s = nearestTo(vs, flatten(before))
		e = farthestFrom(vs, s)
	case len(after) > 0:
		e = nearestTo(vs, flatten(after))
		s = farthestFrom(vs, e)
	default:
		return pt{}, false
	}
	n := math.Sqrt(dist2(s, e))
	if n < 20 {
		return pt{}, false
	}
	return pt{(e.x - s.x) / n, (e.y - s.y) / n}, true
}

// sides は区間の線それぞれが上り・下りのどちらの車線かを決める。lines は下りの向きにそろえてあること。
// 上下線が別の線で描かれている所では、もう一方の車線が左にあれば自分は右側。左側通行なので、下りに向かって右側が上り。
// 60m 以内に別の線がなければ、上下線が1本の線（pair）
// shortcut: 交差点で横切る線や側道を「もう一方の車線」と取り違えることがある。直すなら、近くの線の向きが平行かも見る
func sides(lines [][]pt) []string {
	out := make([]string, len(lines))
	for i, l := range lines {
		a, b := l[max(len(l)/2-1, 0)], l[min(len(l)/2, len(l)-1)]
		if a == b {
			a, b = l[0], l[len(l)-1]
		}
		m := pt{(a.x + b.x) / 2, (a.y + b.y) / 2}
		d := pt{b.x - a.x, b.y - a.y}
		var near *pt
		best := 60.0 * 60
		for j, o := range lines {
			if j == i {
				continue
			}
			for k := range o {
				if x := dist2(o[k], m); x < best {
					best, near = x, &o[k]
				}
			}
		}
		switch {
		case near == nil:
			out[i] = "pair"
		case d.x*(near.y-m.y)-d.y*(near.x-m.x) > 0:
			out[i] = "up"
		default:
			out[i] = "down"
		}
	}
	return out
}
