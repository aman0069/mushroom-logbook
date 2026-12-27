FROM ghcr.io/home-assistant/base:latest

LABEL io.hass.version="2.0.0" io.hass.type="app" io.hass.arch="amd64|aarch64|armv7"

RUN apk add --no-cache nodejs npm openssl tzdata && node -e "require('node:sqlite')"

WORKDIR /app

COPY package*.json ./
RUN npm ci

COPY . .
ENV DATABASE_URL="file:/data/lab.db"
COPY run.sh /run.sh
RUN npx prisma generate && npm run build && chmod a+x /run.sh

EXPOSE 3001

CMD ["/run.sh"]
