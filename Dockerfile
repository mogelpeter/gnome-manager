FROM node:22-bookworm AS build
WORKDIR /src
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:22-bookworm-slim
WORKDIR /app
COPY --from=build /src/dist/server.cjs ./
COPY --from=build /src/dist/web ./web
RUN mkdir /data && chown node:node /data
ENV NODE_ENV=production DATA_DIR=/data WEB_DIR=/app/web
USER node
VOLUME /data
EXPOSE 8080
CMD ["node", "server.cjs"]
