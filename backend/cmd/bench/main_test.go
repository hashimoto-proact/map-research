package main

import (
	"encoding/json"
	"testing"
)

func TestEngineBody(t *testing.T) {
	body, err := benchReq{Mode: "car", Pairs: 3, Concurrency: 99, Seed: 42}.variantBody("load")
	if err != nil {
		t.Fatal(err)
	}
	b, _ := json.Marshal(body)
	var got struct {
		Pairs       [][]point `json:"pairs"`
		Concurrency int       `json:"concurrency"`
	}
	if err := json.Unmarshal(b, &got); err != nil {
		t.Fatal(err)
	}
	if len(got.Pairs) != 3 || len(got.Pairs[0]) != 2 || got.Concurrency != 32 {
		t.Fatalf("pairs %d, concurrency %d", len(got.Pairs), got.Concurrency)
	}
	again, _ := benchReq{Mode: "car", Pairs: 3, Concurrency: 99, Seed: 42}.variantBody("load")
	if b2, _ := json.Marshal(again); string(b2) != string(b) {
		t.Fatal("同じ seed なら同じ地点になるはず")
	}
	if _, err := (benchReq{Mode: "boat"}).variantBody("route"); err == nil {
		t.Fatal("知らない mode は断るはず")
	}
	if _, err := (benchReq{Mode: "car", Points: []point{{}}}).variantBody("route"); err == nil {
		t.Fatal("1地点は断るはず")
	}
}

func TestMeasures(t *testing.T) {
	if !(variant{}).measures("matrix") || (variant{Kinds: []string{"route"}}).measures("matrix") {
		t.Fatal("Kinds が空ならすべて、あれば含まれる種類だけ")
	}
}
