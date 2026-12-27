"""Valhalla を Python のライブラリ（pyvalhalla）として直接呼び、通信を挟まない計算時間を測る。

計測の約束（3つの計測サーバ共通）: POST /bench/{route,matrix,load} に条件を渡すと、1エンジン分の結果を返す。
Actor はスレッドをまたいで使うと落ち、GIL も手放さないので、並列はプロセスごとに Actor を持たせて行う。
"""

import json
import math
import os
import time
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor
from http.server import BaseHTTPRequestHandler, HTTPServer

import valhalla

COSTING = {"car": "auto", "foot": "pedestrian"}
# 経路: 出発時刻を渡すと、時間帯で速さが変わる前提のA* に切り替わる（ログで確かめた）
ROUTE_METHODS = {"bidir": "Bidirectional A*", "timedep": "A*"}
DEPART = {"type": 1, "value": "2026-12-28T09:00"}
# 行列: 設定（thor.source_to_target_algorithm）で選ぶ。問い合わせでは切り替えられないので Actor を分ける
MATRIX_METHODS = {"costmatrix": "CostMatrix", "timedistancematrix": "TimeDistanceMatrix"}


def config(matrix="select_optimal"):
    c = json.load(open("/custom_files/valhalla.json"))
    c["thor"]["source_to_target_algorithm"] = matrix
    # 1回ごとに INFO を書くと計算時間に混ざるので、ログを止める
    for k in ("mjolnir", "loki", "thor", "odin", "meili"):
        c.setdefault(k, {})["logging"] = {"type": ""}
    return c


actor = None


def init_actor():
    global actor
    actor = valhalla.Actor(config())


def locs(points):
    return [{"lat": p["lat"], "lon": p["lon"]} for p in points]


def route_query(mode, points, method):
    q = {"locations": locs(points), "costing": COSTING[mode], "directions_type": "none"}
    if method == "timedep":
        q["date_time"] = DEPART
    return json.dumps(q)


def timed_route(q):
    t = time.perf_counter()
    try:
        actor.route(q)
    except Exception as e:  # noqa: BLE001
        raise RuntimeError(str(e)) from None  # ValhallaError はプロセスをまたいで渡せない
    return (time.perf_counter() - t) * 1000


def decode6(s):
    """Valhalla の shape（精度6の polyline）を [[lat, lon]] にする。"""
    out, i, lat, lon = [], 0, 0, 0
    while i < len(s):
        vals = []
        for _ in range(2):
            shift = result = 0
            while True:
                b = ord(s[i]) - 63
                i += 1
                result |= (b & 0x1F) << shift
                shift += 5
                if b < 0x20:
                    break
            vals.append(~(result >> 1) if result & 1 else result >> 1)
        lat += vals[0]
        lon += vals[1]
        out.append([lat / 1e6, lon / 1e6])
    return out


def summarize(s, ms):
    """ms の配列から中央値・遅い方5%・最小を出す（最も近い順位の値）。"""
    if not ms:
        return s
    ms = sorted(ms)
    at = lambda p: ms[max(0, min(math.ceil(p / 100 * len(ms)) - 1, len(ms) - 1))]  # noqa: E731
    return {**s, "min_ms": round(ms[0], 2), "median_ms": round(at(50), 2), "p95_ms": round(at(95), 2)}


def bench_route(q):
    s = {"engine": "Valhalla", "method": ROUTE_METHODS[q["method"]], "runs": q["runs"], "errors": 0}
    rq = route_query(q["mode"], q["points"], q["method"])
    try:
        trip = json.loads(actor.route(rq))["trip"]
    except Exception as e:  # noqa: BLE001
        return {**s, "errors": q["runs"], "error": str(e)}
    shape = [pt for leg in trip["legs"] for pt in decode6(leg["shape"])]
    s["route"] = {"sec": trip["summary"]["time"], "km": trip["summary"]["length"], "shape": shape}
    ms = []
    for _ in range(q["runs"]):
        try:
            ms.append(timed_route(rq))
        except Exception as e:  # noqa: BLE001
            s["errors"] += 1
            s["error"] = str(e)
    return summarize(s, ms)


def bench_matrix(q):
    pts = locs(q["points"])
    body = json.dumps({"sources": pts, "targets": pts, "costing": COSTING[q["mode"]], "verbose": False})
    s = {"engine": "Valhalla", "method": MATRIX_METHODS[q["method"]], "runs": q["runs"], "errors": 0}
    s["cells"] = len(pts) ** 2
    a = matrix_actor(q["method"])
    a.matrix(body)  # 1回目の読み込みを外す
    ms = []
    for i in range(q["runs"]):
        t = time.perf_counter()
        try:
            res = json.loads(a.matrix(body))
            ms.append((time.perf_counter() - t) * 1000)
            if i == 0:
                s["unreachable"] = sum(v is None for row in res["sources_to_targets"]["durations"] for v in row)
        except Exception as e:  # noqa: BLE001
            s["errors"] += 1
            s["error"] = str(e)
    return summarize(s, ms)


WORKERS = os.cpu_count() or 1
pool = ProcessPoolExecutor(WORKERS, initializer=init_actor)


def bench_load(q):
    """pairs を concurrency 本ずつ同時に流す。計算は CPU の数だけのプロセスで並列に行う。"""
    qs = [route_query(q["mode"], p, q["method"]) for p in q["pairs"]]
    s = {"engine": "Valhalla", "method": ROUTE_METHODS[q["method"]], "runs": len(qs), "errors": 0}
    list(pool.map(timed_route, qs[:WORKERS]))  # 各プロセスの最初の1回（読み込み）を外す
    ms = []

    def one(rq):
        t = time.perf_counter()
        try:
            pool.submit(timed_route, rq).result()
            ms.append((time.perf_counter() - t) * 1000)
        except Exception as e:  # noqa: BLE001
            s["errors"] += 1
            s["error"] = str(e)

    start = time.perf_counter()
    with ThreadPoolExecutor(q["concurrency"]) as ex:
        list(ex.map(one, qs))
    s["rps"] = round(len(ms) / (time.perf_counter() - start), 1)
    return summarize(s, ms)


matrix_actors = {}


def matrix_actor(method):
    if method not in matrix_actors:
        matrix_actors[method] = valhalla.Actor(config(method))
    return matrix_actors[method]


HANDLERS = {"/bench/route": bench_route, "/bench/matrix": bench_matrix, "/bench/load": bench_load}


class Handler(BaseHTTPRequestHandler):
    def send(self, code, body):
        data = json.dumps(body).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        self.send(200, {"ok": True}) if self.path == "/health" else self.send(404, {"error": "not found"})

    def do_POST(self):
        h = HANDLERS.get(self.path)
        if not h:
            return self.send(404, {"error": "not found"})
        try:
            q = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            if q.get("mode") not in COSTING:
                return self.send(400, {"error": f"mode {q.get('mode')} はない"})
            methods = MATRIX_METHODS if self.path == "/bench/matrix" else ROUTE_METHODS
            q.setdefault("method", next(iter(methods)))
            if q["method"] not in methods:
                return self.send(400, {"error": f"method は {' / '.join(methods)}"})
            self.send(200, h(q))
        except Exception as e:  # noqa: BLE001
            self.send(500, {"error": str(e)})

    def log_message(self, *args):
        pass


if __name__ == "__main__":
    init_actor()
    print(f"valhalla native bench on :9000 (workers {WORKERS})", flush=True)
    HTTPServer(("0.0.0.0", 9000), Handler).serve_forever()
