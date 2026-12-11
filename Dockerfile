FROM node:26-alpine AS builder

RUN mkdir -p /form-backend/app /form-backend/backend

WORKDIR /form-backend

# .npmrc is needed for npm ci (legacy-peer-deps)
COPY package.json package-lock.json .npmrc ./
COPY backend/package.json backend/
COPY app/package.json app/
RUN npm ci -w backend -w app

COPY backend backend/
COPY CHANGELOG.md .
RUN npm run build -w backend && npm run build-docs -w backend

COPY app app/
RUN npm run build -w app


FROM node:26-alpine AS runner

RUN apk add dumb-init

RUN mkdir -p /form-backend/public \
    && mkdir -p /form-backend/form_configs

WORKDIR /form-backend

VOLUME ["/form-backend/form_configs"]

RUN chown -R node:node /form-backend

USER node

COPY --from=builder --chown=node:node /form-backend/backend/public public/

# release version for the app, served as /app/version.json (set by the release workflow)
ARG APP_VERSION=development
RUN printf '{"version":"%s"}\n' "$APP_VERSION" > public/app/version.json

COPY --from=builder --chown=node:node /form-backend/package.json /form-backend/package-lock.json /form-backend/.npmrc ./
COPY --from=builder --chown=node:node /form-backend/backend/package.json backend/
COPY --from=builder --chown=node:node /form-backend/backend/dist dist/

# dist/ resolves its packages from /form-backend/node_modules, so none may be nested in backend/node_modules
RUN npm ci --omit=dev -w backend \
    && if [ -d backend/node_modules ]; then echo "nested backend dependencies: $(ls backend/node_modules)" >&2; exit 1; fi

ENV NODE_ENV=production

CMD ["dumb-init", "node", "dist/index.js"]
