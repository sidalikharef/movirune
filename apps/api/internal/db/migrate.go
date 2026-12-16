package db

import (
	"context"
	"embed"
	"fmt"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

//go:embed migrations/*.sql
var migrations embed.FS

// Migrate applies immutable, lexically ordered migrations under a transaction lock.
func Migrate(ctx context.Context, pool *pgxpool.Pool) error {
	return pgx.BeginFunc(ctx, pool, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, "SELECT pg_advisory_xact_lock(817369); CREATE TABLE IF NOT EXISTS schema_versions(name text PRIMARY KEY, digest text NOT NULL)"); err != nil {
			return err
		}
		files, err := migrations.ReadDir("migrations")
		if err != nil {
			return err
		}
		for _, f := range files {
			b, err := migrations.ReadFile("migrations/" + f.Name())
			if err != nil {
				return err
			}
			var applied, changed bool
			if err = tx.QueryRow(ctx, "SELECT count(*)>0,coalesce(bool_or(digest<>encode(sha256($2),'hex')),false) FROM schema_versions WHERE name=$1", f.Name(), b).Scan(&applied, &changed); err != nil {
				return err
			}
			if changed {
				return fmt.Errorf("modified migration %s", f.Name())
			}
			if applied {
				continue
			}
			if _, err = tx.Exec(ctx, string(b)); err != nil {
				return err
			}
			if _, err = tx.Exec(ctx, "INSERT INTO schema_versions VALUES($1,encode(sha256($2),'hex'))", f.Name(), b); err != nil {
				return err
			}
		}
		return nil
	})
}
