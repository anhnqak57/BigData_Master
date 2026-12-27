FROM node:22-alpine AS ui
WORKDIR /build
COPY package*.json ./
RUN npm ci --no-audit --no-fund
COPY web/ web/
RUN mkdir -p public/coins && cp web/index.html public/ && \
    cp node_modules/cryptocurrency-icons/svg/color/*.svg public/coins/ && \
    cp node_modules/lightweight-charts/LICENSE public/chart-license.txt && \
    ./node_modules/.bin/esbuild web/main.js --bundle --minify --loader:.woff2=file --outdir=public

FROM python:3.12-slim
WORKDIR /app
RUN pip install --no-cache-dir fastapi==0.115.14 uvicorn==0.34.3 pymongo==4.13.2 kafka-python==2.2.15
COPY *.py ./
COPY --from=ui /build/public public
USER 10001
CMD ["uvicorn","api:app","--host","0.0.0.0","--port","8080","--no-access-log"]
