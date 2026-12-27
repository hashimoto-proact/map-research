#!/bin/sh
# 初回だけ、ライブラリと同じ版の道具で前計算する。同じ抽出データから CH と MLD の両方を作り、比べられるようにする
set -e
bin=/app/node_modules/@project-osrm/osrm/lib/binding_napi_v8
profiles=/app/node_modules/@project-osrm/osrm/profiles
for pair in car:car foot:foot; do
  name=${pair%%:*}; profile=${pair##*:}
  dir=/data/$name
  mkdir -p $dir
  if [ ! -f $dir/tokyo.osrm.ebg ]; then
    cp /osm/Tokyo.osm.pbf $dir/tokyo.osm.pbf
    $bin/osrm-extract -p $profiles/$profile.lua $dir/tokyo.osm.pbf
    rm $dir/tokyo.osm.pbf
  fi
  # MLD の区画分けは交差点の番号を振り直し、先に作った CH を消すので、MLD を先に作る
  if [ ! -f $dir/tokyo.osrm.mldgr ]; then # MLD: 地図を区切り、区画の中の時間を計算する
    $bin/osrm-partition $dir/tokyo.osrm
    $bin/osrm-customize $dir/tokyo.osrm
  fi
  [ -f $dir/tokyo.osrm.hsgr ] || $bin/osrm-contract $dir/tokyo.osrm # CH: 近道を足す
done
