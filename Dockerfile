FROM node:26-slim AS build
WORKDIR /app
COPY package.json pnpm-lock.yaml ./
RUN npm install --global "$(node -p 'require("./package.json").packageManager')"
COPY vendor ./vendor
RUN pnpm install --frozen-lockfile --ignore-scripts
COPY tsconfig.json tsconfig.build.json effect.json ./
COPY src ./src
COPY web ./web
COPY scripts/pages.mjs ./scripts/
RUN pnpm run build && pnpm prune --prod --ignore-scripts

FROM node:26-slim
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 PORT=7490
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json LICENSE ./
COPY skills ./skills
COPY models ./models
RUN ln -s /app/dist/cli.js /usr/local/bin/agent-memory && chmod +x dist/cli.js
USER node
EXPOSE 7490
HEALTHCHECK --interval=30s --start-period=30s CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["agent-memory", "serve"]
