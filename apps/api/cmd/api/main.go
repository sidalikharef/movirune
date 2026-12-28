package main

import (
	"context"
	"errors"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/sidalikharef/movirune/apps/api/internal/db"
	"github.com/sidalikharef/movirune/apps/api/internal/httpapi"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"
)

func main() {
	slog.SetDefault(slog.New(slog.NewJSONHandler(os.Stdout, nil)))
	if len(os.Args) == 2 && os.Args[1] == "health" {
		client := http.Client{Timeout: 2 * time.Second}
		resp, err := client.Get("http://127.0.0.1:8080/readyz")
		if err != nil || resp.StatusCode != 200 {
			os.Exit(1)
		}
		resp.Body.Close()
		return
	}
	if err := run(); err != nil {
		slog.Error("API stopped", "stage", err.Error())
		os.Exit(1)
	}
}
func run() error {
	ctx, cancel := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer cancel()
	url := os.Getenv("DATABASE_URL")
	if url == "" {
		return errors.New("DATABASE_URL required")
	}
	cfg, err := pgxpool.ParseConfig(url)
	if err != nil {
		return errors.New("database configuration")
	}
	cfg.MaxConns = 8
	cfg.ConnConfig.ConnectTimeout = 3 * time.Second
	pool, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		return errors.New("database pool")
	}
	defer pool.Close()
	startup, stop := context.WithTimeout(ctx, 15*time.Second)
	defer stop()
	if db.Migrate(startup, pool) != nil {
		return errors.New("migration")
	}
	addr := os.Getenv("LISTEN_ADDR")
	if addr == "" {
		addr = "127.0.0.1:8080"
	}
	srv := http.Server{Addr: addr, Handler: httpapi.New(pool, strings.Fields(os.Getenv("CORS_ORIGINS"))), ReadHeaderTimeout: 3 * time.Second, ReadTimeout: 8 * time.Second, WriteTimeout: 12 * time.Second, IdleTimeout: 45 * time.Second, MaxHeaderBytes: 16384}
	done := make(chan error, 1)
	go func() { done <- srv.ListenAndServe() }()
	slog.Info("API ready")
	select {
	case <-ctx.Done():
		drain, end := context.WithTimeout(context.Background(), 12*time.Second)
		defer end()
		if srv.Shutdown(drain) != nil {
			return errors.New("shutdown")
		}
	case <-done:
		return errors.New("listen")
	}
	return nil
}
