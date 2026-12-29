package jobs

import (
	"context"
	"errors"
	"testing"
	"time"
)

func TestOnFail(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	m := NewManager(ctx, func(ctx context.Context, j Job, _ any, _ func(func(*Job))) error {
		switch j.Key {
		case "bad":
			return errors.New("no video")
		case "interrupted":
			cancel()
			return ctx.Err()
		}
		return nil
	})
	failed := make(chan Job, 3)
	m.OnFail = func(j Job) { failed <- j }
	for _, key := range []string{"good", "bad", "interrupted"} {
		m.Submit(key, "ana", nil)
	}
	select {
	case j := <-failed:
		if j.Key != "bad" || j.Error != "no video" {
			t.Errorf("told about %q: %q", j.Key, j.Error)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("a failed job was not told")
	}
	<-ctx.Done()
	select {
	case j := <-failed:
		t.Errorf("%q was told too", j.Key)
	case <-time.After(50 * time.Millisecond):
	}
}
