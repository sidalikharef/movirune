ARG GO_BUILDER=golang:1.27.5-alpine
FROM ${GO_BUILDER} AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY internal internal
COPY cmd cmd
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /api ./cmd/api
FROM scratch
COPY --from=build /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/
COPY --from=build /api /api
USER 65532:65532
ENV LISTEN_ADDR=:8080
HEALTHCHECK --interval=10s --timeout=3s CMD ["/api","health"]
ENTRYPOINT ["/api"]
