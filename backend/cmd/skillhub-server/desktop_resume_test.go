package main

import (
	"context"
	"errors"
	"testing"
	"time"
)

func TestRetryResumeNotification(t *testing.T) {
	calls := 0
	retryResumeNotification(context.Background(), time.Millisecond, func(context.Context) error {
		calls++
		if calls < 3 {
			return errors.New("page unavailable")
		}
		return nil
	})
	if calls != 3 {
		t.Fatalf("expected 3 attempts, got %d", calls)
	}
}

func TestRetryResumeNotificationStopsOnCancellation(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	calls := 0
	retryResumeNotification(ctx, time.Hour, func(context.Context) error {
		calls++
		cancel()
		return errors.New("page unavailable")
	})
	if calls != 1 {
		t.Fatalf("expected 1 attempt, got %d", calls)
	}
}

func TestRetryResumeNotificationLimitsAttempts(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()

	calls := 0
	retryResumeNotification(ctx, time.Millisecond, func(context.Context) error {
		calls++
		return errors.New("page unavailable")
	})
	if calls != 4 {
		t.Fatalf("expected 4 attempts, got %d", calls)
	}
}
