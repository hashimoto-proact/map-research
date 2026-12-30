package main

import "testing"

// 東向きが下りの道で、上下線が南北に分かれている。左側通行なので北の線が下り、南の線が上り
func TestSides(t *testing.T) {
	north := []pt{{0, 10}, {100, 10}, {200, 10}}
	south := []pt{{0, -10}, {100, -10}, {200, -10}}
	alone := []pt{{0, 500}, {200, 500}}
	got := sides([][]pt{north, south, alone})
	want := []string{"down", "up", "pair"}
	for i := range want {
		if got[i] != want[i] {
			t.Errorf("line %d: got %s, want %s", i, got[i], want[i])
		}
	}
}

// 前の区間が西、次の区間が東にあれば、下りは東向き
func TestDownAxis(t *testing.T) {
	self := [][]pt{{{0, 0}, {100, 0}}}
	before := [][]pt{{{-100, 0}, {-1, 0}}}
	after := [][]pt{{{101, 0}, {200, 0}}}
	a, ok := downAxis(self, before, after)
	if !ok || a.x < 0.99 {
		t.Fatalf("got %v %v, want east", a, ok)
	}
	if _, ok := downAxis(self, nil, nil); ok {
		t.Fatal("前後がないのに向きが決まった")
	}
}
