// 経路エンジンの比較 API。各エンジンを得意な言語から直接呼ぶ計測サーバに同じ条件を渡し、結果を並べて返す。
//
//	POST /api/bench/{route,matrix,load}  OSRM（Node）・Valhalla（Python）・GraphHopper（Java）を、計算方式ごとに順番に測る
//
// 計測そのものは各計測サーバの中で行う（通信の時間は含まない）。ここは条件をそろえて配るだけ。
package main

import (
	"bytes"
	"context"
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"log"
	"math/rand/v2"
	"net/http"
	"slices"
	"time"
)

type point struct {
	Lat float64 `json:"lat"`
	Lon float64 `json:"lon"`
}

// variant は1つのエンジンの1つの計算方式。Label は失敗したときに表示する方式名（成功時は計測サーバが返す）。
// Kinds はその方式で測る種類（空ならすべて）。
type variant struct {
	Engine, URL, Method, Label string
	Kinds                      []string
}

func (v variant) measures(kind string) bool {
	return len(v.Kinds) == 0 || slices.Contains(v.Kinds, kind)
}

var modes = []string{"car", "foot"}

func main() {
	addr := flag.String("addr", ":8080", "listen address")
	osrm := flag.String("osrm", "http://localhost:9001", "OSRM の計測サーバ（Node）")
	valhalla := flag.String("valhalla", "http://localhost:9002", "Valhalla の計測サーバ（Python）")
	gh := flag.String("graphhopper", "http://localhost:9003", "GraphHopper の計測サーバ（Java）")
	flag.Parse()
	routeLoad := []string{"route", "load"}
	variants := []variant{
		{"OSRM", *osrm, "ch", "CH", nil},
		{"OSRM", *osrm, "mld", "MLD", nil},
		{"Valhalla", *valhalla, "bidir", "Bidirectional A*", routeLoad},
		{"Valhalla", *valhalla, "timedep", "A*", routeLoad},
		{"Valhalla", *valhalla, "costmatrix", "CostMatrix", []string{"matrix"}},
		{"Valhalla", *valhalla, "timedistancematrix", "TimeDistanceMatrix", []string{"matrix"}},
		{"GraphHopper", *gh, "ch", "CH", nil},
		{"GraphHopper", *gh, "lm", "LM", nil},
	}

	for _, kind := range []string{"route", "matrix", "load"} {
		http.HandleFunc("POST /api/bench/"+kind, func(w http.ResponseWriter, r *http.Request) {
			var req benchReq
			if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<16)).Decode(&req); err != nil {
				writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
				return
			}
			body, err := req.variantBody(kind)
			if err != nil {
				writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
				return
			}
			// 1つずつ順番に。並べると互いの負荷が混ざる
			out := []json.RawMessage{}
			for _, v := range variants {
				if v.measures(kind) {
					body["method"] = v.Method
					out = append(out, call(r.Context(), v, kind, body))
				}
			}
			writeJSON(w, http.StatusOK, out)
		})
	}

	log.Printf("listening on %s", *addr)
	log.Fatal(http.ListenAndServe(*addr, nil))
}

type benchReq struct {
	Mode        string  `json:"mode"`
	Points      []point `json:"points"`      // route
	Runs        int     `json:"runs"`        // route, matrix
	N           int     `json:"n"`           // matrix
	Pairs       int     `json:"pairs"`       // load
	Concurrency int     `json:"concurrency"` // load
	Seed        uint64  `json:"seed"`        // matrix, load
}

// variantBody は条件を確かめ、計測サーバに渡す本文を作る（method は呼ぶ側が入れる）。
// ばらばらの地点はここで seed から決め、すべての方式に同じ点を渡す。
func (r benchReq) variantBody(kind string) (map[string]any, error) {
	if !slices.Contains(modes, r.Mode) {
		return nil, fmt.Errorf("mode は %v のどれか", modes)
	}
	body := map[string]any{"mode": r.Mode, "runs": min(max(r.Runs, 1), 50)}
	switch kind {
	case "route":
		if len(r.Points) < 2 || len(r.Points) > 10 {
			return nil, fmt.Errorf("地点は2〜10か所")
		}
		body["points"] = r.Points
	case "matrix":
		body["points"] = randomPoints(min(max(r.N, 2), 100), r.Seed)
	case "load":
		pts := randomPoints(min(max(r.Pairs, 1), 500)*2, r.Seed)
		pairs := make([][]point, len(pts)/2)
		for i := range pairs {
			pairs[i] = pts[2*i : 2*i+2]
		}
		body["pairs"] = pairs
		body["concurrency"] = min(max(r.Concurrency, 1), 32)
	}
	return body, nil
}

// call は1つの計測サーバに測らせる。失敗しても画面に並べられるよう、エンジン名と理由を返す。
func call(ctx context.Context, v variant, kind string, body map[string]any) json.RawMessage {
	fail := func(err error) json.RawMessage {
		b, _ := json.Marshal(map[string]any{"engine": v.Engine, "method": v.Label, "runs": 0, "errors": 1, "error": err.Error()})
		return b
	}
	payload, err := json.Marshal(body)
	if err != nil {
		return fail(err)
	}
	// 計測は長くかかるが、1本の経路は数秒で返る。止まったエンジンで地図の画面を待たせない
	timeout := 2 * time.Minute
	if kind == "route" {
		timeout = 20 * time.Second
	}
	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	req, _ := http.NewRequestWithContext(ctx, http.MethodPost, v.URL+"/bench/"+kind, bytes.NewReader(payload))
	req.Header.Set("Content-Type", "application/json")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return fail(err)
	}
	defer resp.Body.Close()
	b, err := io.ReadAll(resp.Body)
	if err != nil {
		return fail(err)
	}
	if resp.StatusCode != http.StatusOK {
		return fail(fmt.Errorf("%s %d: %s", v.Engine, resp.StatusCode, b))
	}
	return b
}

// randomPoints は東京の陸地が多い範囲から、seed で決まる点を n 個返す。
func randomPoints(n int, seed uint64) []point {
	r := rand.New(rand.NewPCG(seed, seed))
	out := make([]point, n)
	for i := range out {
		out[i] = point{Lat: 35.62 + r.Float64()*0.13, Lon: 139.62 + r.Float64()*0.2}
	}
	return out
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}
