# Rebuild the upstream Caddy command with fixed Go libraries. Keep compiler,
# dependency cache and distribution utilities out of the serving image.
FROM golang:1.27.5-alpine@sha256:8a75a689dd0c842764e6df05ff6d8a06fd2c2824f3668352f747bef28e6b39fa AS build
ENV CGO_ENABLED=0 GOMAXPROCS=2 GOMEMLIMIT=640MiB GOTOOLCHAIN=local \
    GOPATH=/tmp/modules GOCACHE=/tmp/cache GOPROXY=https://proxy.golang.org
RUN --mount=type=tmpfs,target=/tmp,size=3221225472 \
    cd /tmp && mkdir source && cd source && go mod init pendant.invalid/proxy && \
    go get github.com/caddyserver/caddy/v2/cmd/caddy@v2.11.9 \
      github.com/klauspost/compress@v1.20.2 golang.org/x/net@v0.64.0 && \
    go mod verify && find /tmp/modules/pkg/mod/cache/download -name '*.zip' -delete && \
    GOPROXY=off go build -p 1 -trimpath -ldflags="-s -w" -o /caddy github.com/caddyserver/caddy/v2/cmd/caddy && \
    mkdir /data /config && touch /data/.init /config/.init
FROM scratch
ENV XDG_CONFIG_HOME=/config XDG_DATA_HOME=/data HOME=/data PATH=/usr/bin
COPY --from=build /caddy /usr/bin/caddy
COPY --from=build /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/ca-certificates.crt
COPY --from=build --chown=10003:10003 /data /data
COPY --from=build --chown=10003:10003 /config /config
COPY infra/Caddyfile /etc/caddy/Caddyfile
USER 10003:10003
CMD ["caddy","run","--config","/etc/caddy/Caddyfile","--adapter","caddyfile"]
