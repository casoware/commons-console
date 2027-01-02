FROM oven/bun:1.5.0 AS build
WORKDIR /app
ENV NITRO_PRESET=node-server
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile
COPY . .
RUN bun run build
# The operator commands only change accounts and send mail. Better Auth's dynamic
# HTTP cookie integration needs the Start virtual modules, which only the web
# build provides.
RUN for script in provision-account restore-administrator; do \
      bun build "scripts/$script.ts" --target=node --external @tanstack/react-start/server \
        --define process.env.NODE_ENV=process.env.NODE_ENV --outfile=".output/$script.mjs" || exit 1; \
    done
RUN for script in configure-mailbox jobs-doctor jobs-smoke jobs-worker runtime-smoke \
    webhooks-smoke notifications-smoke email-check email-smoke \
    import-export-unit import-export-operator import-export-fixture \
    earlier-balances \
    stripe-worker-fixture stripe-unit stripe-durable-fixture; do \
      bun build "scripts/$script.ts" --target=node --define process.env.NODE_ENV=process.env.NODE_ENV \
        --outfile=".output/$script.mjs" || exit 1; \
    done

# The standalone billing worker reads the bundled font engine's Unicode
# table relative to the entry point. Its font file uses Node resolution.
RUN cp node_modules/unicode-properties/data.trie .output/ && \
    for weight in 400Regular 600SemiBold; do \
      mkdir -p ".output/node_modules/@expo-google-fonts/noto-sans/$weight" && \
      cp "node_modules/@expo-google-fonts/noto-sans/$weight/NotoSans_$weight.ttf" \
         ".output/node_modules/@expo-google-fonts/noto-sans/$weight/" || exit 1; \
    done

FROM node:26.15.1-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production PORT=3000 HOST=0.0.0.0
COPY --from=build --chown=node:node /app/.output ./.output
COPY --from=build --chown=node:node /app/drizzle ./drizzle
COPY --chown=node:node scripts/start.mjs ./scripts/start.mjs
RUN mkdir -m 700 private && chown node:node private
USER node
EXPOSE 3000
CMD ["node", "scripts/start.mjs"]
