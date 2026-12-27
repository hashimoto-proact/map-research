# OSRM を Node からライブラリとして直接呼ぶ計測サーバ。npm の @project-osrm/osrm は前計算の道具も同梱している
# 同梱のバイナリは glibc 2.43 を要求するので、それを持つ Ubuntu 26.04 に Node を入れる
FROM ubuntu:26.04
RUN apt-get update && apt-get install -y --no-install-recommends nodejs npm ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev && npm cache clean --force
COPY prepare.sh bench.mjs ./
ENV UV_THREADPOOL_SIZE=32
CMD ["sh", "-c", "./prepare.sh && exec node bench.mjs"]
