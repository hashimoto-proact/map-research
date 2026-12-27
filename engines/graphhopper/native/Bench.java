// GraphHopper を Java のライブラリとして直接呼び、通信を挟まない計算時間を測る。
// 計測の約束（3つの計測サーバ共通）: POST /bench/{route,matrix,load} に条件を渡すと、1エンジン分の結果を返す。
// 前計算と設定は HTTP サーバ版と同じ（../config.yml と var/graph-cache）を使う。
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.fasterxml.jackson.dataformat.yaml.YAMLFactory;
import com.graphhopper.GHRequest;
import com.graphhopper.GHResponse;
import com.graphhopper.GraphHopper;
import com.graphhopper.GraphHopperConfig;
import com.graphhopper.http.GraphHopperManaged;
import com.graphhopper.jackson.Jackson;
import com.graphhopper.util.PointList;
import com.graphhopper.util.shapes.GHPoint;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import java.io.File;
import java.net.InetSocketAddress;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.atomic.AtomicInteger;

public class Bench {
  static final ObjectMapper JSON = new ObjectMapper();
  static final int CPUS = Runtime.getRuntime().availableProcessors();
  static GraphHopper hopper;

  public static void main(String[] args) throws Exception {
    ObjectMapper yaml = Jackson.initObjectMapper(new ObjectMapper(new YAMLFactory()));
    JsonNode root = yaml.readTree(new File("/config.yml"));
    GraphHopperConfig cfg = yaml.convertValue(root.get("graphhopper"), GraphHopperConfig.class);
    GraphHopperManaged managed = new GraphHopperManaged(cfg);
    managed.start();
    hopper = managed.getGraphHopper();

    Map<String, Handler> handlers = Map.of("/bench/route", Bench::route, "/bench/matrix", Bench::matrix, "/bench/load", Bench::load);
    HttpServer server = HttpServer.create(new InetSocketAddress(9000), 0);
    server.createContext("/", ex -> {
      try (ex) {
        String path = ex.getRequestURI().getPath();
        if (path.equals("/health")) { send(ex, 200, JSON.createObjectNode().put("ok", true)); return; }
        Handler h = handlers.get(path);
        if (h == null || !ex.getRequestMethod().equals("POST")) { send(ex, 404, err("not found")); return; }
        JsonNode q = JSON.readTree(ex.getRequestBody());
        String mode = q.path("mode").asText();
        if (!List.of("car", "foot").contains(mode)) { send(ex, 400, err("mode " + mode + " はない")); return; }
        if (!q.has("method")) ((ObjectNode) q).put("method", "ch");
        if (!METHODS.containsKey(q.get("method").asText())) { send(ex, 400, err("method は ch / lm")); return; }
        send(ex, 200, h.run(q));
      } catch (Exception e) {
        try { send(ex, 500, err(String.valueOf(e.getMessage()))); } catch (Exception ignored) { }
      }
    });
    server.start();
    System.out.println("graphhopper native bench on :9000 (cpus " + CPUS + ")");
  }

  interface Handler { ObjectNode run(JsonNode q) throws Exception; }

  static List<GHPoint> points(JsonNode arr) {
    List<GHPoint> out = new ArrayList<>();
    for (JsonNode p : arr) out.add(new GHPoint(p.get("lat").asDouble(), p.get("lon").asDouble()));
    return out;
  }

  // 方式: ch（近道）、lm（目印つき A*）。CH を切ると LM になる
  static final Map<String, String> METHODS = Map.of("ch", "CH", "lm", "LM");

  // HTTP 版と同じく、道順の文章は作らず、経路の形は作る
  static GHResponse calc(String mode, String method, List<GHPoint> pts, boolean shape) {
    GHRequest req = new GHRequest(pts).setProfile(mode);
    req.putHint("instructions", false);
    req.putHint("calc_points", shape);
    if (!method.equals("ch")) req.putHint("ch.disable", true);
    GHResponse res = hopper.route(req);
    if (res.hasErrors()) throw new RuntimeException(res.getErrors().get(0).getMessage());
    return res;
  }

  static double ms(long t0) { return (System.nanoTime() - t0) / 1e6; }

  static ObjectNode stats(JsonNode q, int runs) {
    return JSON.createObjectNode().put("engine", "GraphHopper").put("method", METHODS.get(q.get("method").asText()))
        .put("runs", runs).put("errors", 0);
  }

  static void fail(ObjectNode s, Exception e) {
    s.put("errors", s.get("errors").asInt() + 1).put("error", String.valueOf(e.getMessage()));
  }

  // 中央値・遅い方5%・最小（最も近い順位の値）
  static ObjectNode summarize(ObjectNode s, List<Double> ms) {
    if (ms.isEmpty()) return s;
    List<Double> v = new ArrayList<>(ms);
    Collections.sort(v);
    java.util.function.IntFunction<Double> at = p -> v.get(Math.max(0, Math.min((int) Math.ceil(p / 100.0 * v.size()) - 1, v.size() - 1)));
    return s.put("min_ms", r2(v.get(0))).put("median_ms", r2(at.apply(50))).put("p95_ms", r2(at.apply(95)));
  }

  static double r2(double v) { return Math.round(v * 100) / 100.0; }

  static ObjectNode route(JsonNode q) {
    String mode = q.get("mode").asText();
    String method = q.get("method").asText();
    int runs = q.get("runs").asInt();
    List<GHPoint> pts = points(q.get("points"));
    ObjectNode s = stats(q, runs);
    try {
      var best = calc(mode, method, pts, true).getBest();
      ObjectNode r = s.putObject("route").put("sec", best.getTime() / 1000.0).put("km", best.getDistance() / 1000);
      ArrayNode shape = r.putArray("shape");
      PointList pl = best.getPoints();
      for (int i = 0; i < pl.size(); i++) shape.addArray().add(pl.getLat(i)).add(pl.getLon(i));
    } catch (Exception e) {
      return s.put("errors", runs).put("error", String.valueOf(e.getMessage()));
    }
    List<Double> ms = new ArrayList<>();
    for (int i = 0; i < runs; i++) {
      long t0 = System.nanoTime();
      try { calc(mode, method, pts, true); ms.add(ms(t0)); } catch (Exception e) { fail(s, e); }
    }
    return summarize(s, ms);
  }

  // 無料版に行列の機能はないので、N×N の経路を CPU の数だけ並列に引く。形は作らず時間だけ
  static ObjectNode matrix(JsonNode q) throws Exception {
    String mode = q.get("mode").asText();
    String method = q.get("method").asText();
    int runs = q.get("runs").asInt();
    List<GHPoint> pts = points(q.get("points"));
    int n = pts.size();
    ObjectNode s = stats(q, runs).put("cells", n * n).put("emulated", true);
    ExecutorService pool = Executors.newFixedThreadPool(CPUS);
    try {
      List<Double> ms = new ArrayList<>();
      for (int run = 0; run < runs; run++) {
        AtomicInteger unreachable = new AtomicInteger();
        long t0 = System.nanoTime();
        List<Future<?>> fs = new ArrayList<>();
        for (int i = 0; i < n; i++) for (int j = 0; j < n; j++) {
          if (i == j) continue;
          List<GHPoint> pair = List.of(pts.get(i), pts.get(j));
          fs.add(pool.submit(() -> { try { calc(mode, method, pair, false); } catch (RuntimeException e) { unreachable.incrementAndGet(); } }));
        }
        for (Future<?> f : fs) f.get();
        ms.add(ms(t0));
        if (run == 0) s.put("unreachable", unreachable.get());
      }
      return summarize(s, ms);
    } finally {
      pool.shutdown();
    }
  }

  // pairs を concurrency 本ずつ同時に流す。GraphHopper は1つのインスタンスを複数スレッドから呼べる
  static ObjectNode load(JsonNode q) throws Exception {
    String mode = q.get("mode").asText();
    String method = q.get("method").asText();
    JsonNode pairs = q.get("pairs");
    ObjectNode s = stats(q, pairs.size());
    ExecutorService pool = Executors.newFixedThreadPool(q.get("concurrency").asInt());
    try {
      List<Double> ms = Collections.synchronizedList(new ArrayList<>());
      List<Future<?>> fs = new ArrayList<>();
      long start = System.nanoTime();
      for (JsonNode p : pairs) {
        List<GHPoint> pts = points(p);
        fs.add(pool.submit(() -> {
          long t0 = System.nanoTime();
          try { calc(mode, method, pts, false); ms.add(ms(t0)); } catch (RuntimeException e) { synchronized (s) { fail(s, e); } }
        }));
      }
      for (Future<?> f : fs) f.get();
      s.put("rps", Math.round(ms.size() / ((System.nanoTime() - start) / 1e9) * 10) / 10.0);
      return summarize(s, ms);
    } finally {
      pool.shutdown();
    }
  }

  static ObjectNode err(String msg) { return JSON.createObjectNode().put("error", msg); }

  static void send(HttpExchange ex, int code, JsonNode body) throws Exception {
    byte[] b = JSON.writeValueAsBytes(body);
    ex.getResponseHeaders().set("Content-Type", "application/json");
    ex.sendResponseHeaders(code, b.length);
    ex.getResponseBody().write(b);
  }
}
