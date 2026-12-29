# syntax=docker/dockerfile:1

FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY api/package.json ./api/
RUN npm ci --workspace=api
COPY api/tsconfig.json ./api/
COPY api/src ./api/src
RUN npm run build --workspace=api
RUN cp api/src/db/schema.sql api/dist/db/schema.sql

FROM node:22-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
COPY api/package.json ./api/
RUN npm ci --omit=dev --workspace=api
WORKDIR /app/api
COPY --from=build /app/api/dist ./dist
COPY docker/api/docker-entrypoint.sh /entrypoint.sh
# Strip Windows CRLF so Linux can exec the script
RUN sed -i 's/\r$//' /entrypoint.sh && chmod +x /entrypoint.sh
ENV PORT=4000
ENV STORAGE_DIR=/data/storage
VOLUME ["/data/storage"]
EXPOSE 4000
ENTRYPOINT ["/entrypoint.sh"]
