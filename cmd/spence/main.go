// Command spence runs the Spence server. The README lists its settings.
package main

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"strconv"
	"syscall"
	"time"

	"github.com/1shwin/spence/internal/api"
	"github.com/1shwin/spence/internal/store"
	"github.com/1shwin/spence/web"
)

func main() {
	log := slog.New(slog.NewTextHandler(os.Stderr, nil))
	if err := run(log); err != nil {
		log.Error("server stopped", "error", err)
		os.Exit(1)
	}
}

func run(log *slog.Logger) error {
	var env environment
	addr := env.text("SPENCE_ADDR", "127.0.0.1:8080")
	path := env.text("SPENCE_DB", "spence.db")
	config := api.Config{
		DeviceDays:      env.number("SPENCE_DEVICE_DAYS", 90),
		TrustProxy:      env.flag("SPENCE_TRUST_PROXY"),
		InsecureCookies: env.flag("SPENCE_INSECURE_COOKIES"),
		PartiesPerHour:  env.number("SPENCE_LIMIT_PARTIES", 10),
		JoinsPerHour:    env.number("SPENCE_LIMIT_JOINS", 30),
		FailuresPerHour: env.number("SPENCE_LIMIT_FAILURES", 20),
		WritesPerMinute: env.number("SPENCE_LIMIT_WRITES", 60),
	}
	if env.err != nil {
		return env.err
	}

	st, err := store.Open(path, config.DeviceDays)
	if err != nil {
		return fmt.Errorf("open database: %w", err)
	}
	defer st.Close()

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	go cleanUp(ctx, st, log)

	server := &http.Server{
		Addr:              addr,
		Handler:           api.New(st, web.Files(), config, log),
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       15 * time.Second,
		WriteTimeout:      60 * time.Second,
		IdleTimeout:       2 * time.Minute,
	}
	failed := make(chan error, 1)
	go func() { failed <- server.ListenAndServe() }()
	log.Info("listening", "address", addr)

	select {
	case err := <-failed:
		return err
	case <-ctx.Done():
	}
	shutdown, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	return server.Shutdown(shutdown)
}

func cleanUp(ctx context.Context, st *store.Store, log *slog.Logger) {
	ticker := time.NewTicker(time.Hour)
	defer ticker.Stop()
	for {
		if err := st.DeleteExpired(); err != nil {
			log.Error("clean-up failed", "error", err)
		}
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}

// environment reads settings and collects any errors.
type environment struct{ err error }

func (e *environment) text(name, fallback string) string {
	if value := os.Getenv(name); value != "" {
		return value
	}
	return fallback
}

func (e *environment) number(name string, fallback int) int {
	value := os.Getenv(name)
	if value == "" {
		return fallback
	}
	number, err := strconv.Atoi(value)
	if err != nil || number < 1 {
		e.err = errors.Join(e.err, fmt.Errorf("%s must be a whole number above 0", name))
	}
	return number
}

func (e *environment) flag(name string) bool {
	value := os.Getenv(name)
	if value == "" {
		return false
	}
	on, err := strconv.ParseBool(value)
	if err != nil {
		e.err = errors.Join(e.err, fmt.Errorf("%s must be true or false", name))
	}
	return on
}
