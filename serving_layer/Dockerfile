FROM node:22-alpine AS ui
WORKDIR /build
COPY web/package.json web/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY web/index.html web/tsconfig.json web/tsconfig.app.json web/tsconfig.node.json web/tsconfig.test.json web/vite.config.ts ./
COPY web/src/ src/
COPY web/public/ public/
RUN npm run build

FROM python:3.12-slim
WORKDIR /app
RUN pip install --no-cache-dir fastapi==0.115.14 uvicorn==0.34.3 pymongo==4.13.2 kafka-python==2.2.15
COPY serving_layer/*.py ./
COPY --from=ui /build/dist public
USER 10001
CMD ["uvicorn","api:app","--host","0.0.0.0","--port","8080","--no-access-log"]
