FROM --platform=$BUILDPLATFORM node:22-alpine AS web
WORKDIR /src/web
COPY web/package.json web/package-lock.json ./
RUN npm ci --ignore-scripts
COPY web ./
RUN npm run build

FROM --platform=$BUILDPLATFORM golang:1.26-alpine AS server
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY . .
COPY --from=web /src/web/dist web/dist
ARG TARGETOS TARGETARCH
RUN CGO_ENABLED=0 GOOS=$TARGETOS GOARCH=$TARGETARCH go build -trimpath -ldflags="-s -w" -o /out/spence ./cmd/spence
RUN mkdir /out/data

FROM scratch
COPY --from=server /out/spence /spence
COPY --from=server --chown=65532:65532 /out/data /data
USER 65532:65532
ENV SPENCE_ADDR=:8080 SPENCE_DB=/data/spence.db
VOLUME /data
EXPOSE 8080
ENTRYPOINT ["/spence"]
