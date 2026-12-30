package main

import (
	"context"
	"errors"
	"time"
)

func retryResumeNotification(ctx context.Context, interval time.Duration, notify func(context.Context) error) {
	const maxAttempts = 4
	for attempt := 1; attempt <= maxAttempts && ctx.Err() == nil; attempt++ {
		if attempt > 1 {
			select {
			case <-ctx.Done():
				return
			case <-time.After(interval):
			}
		}

		err := notify(ctx)
		if err == nil || errors.Is(err, context.Canceled) {
			return
		}
	}
}
