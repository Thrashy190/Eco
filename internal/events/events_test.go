package events

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"
	"time"
)

type request struct {
	Token  string
	Batch  string
	Events []Event
}

// listener answers with the statuses given, in order, and then 200.
func listener(t *testing.T, statuses ...int) (string, func() []request) {
	var mu sync.Mutex
	var got []request
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		defer mu.Unlock()
		in := request{Token: r.Header.Get("Authorization")}
		if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
			t.Error(err)
		}
		got = append(got, in)
		if n := len(got); n <= len(statuses) {
			w.WriteHeader(statuses[n-1])
		}
	}))
	t.Cleanup(srv.Close)
	return srv.URL, func() []request { mu.Lock(); defer mu.Unlock(); return got }
}

func TestSend(t *testing.T) {
	url, got := listener(t)
	c := New(url, "secret")
	c.Send(Event{Type: "error", Name: "a"})
	c.Send(Event{Type: "activity", Name: "b"})
	c.Close()
	n := 0
	for _, r := range got() {
		if r.Token != "Bearer secret" {
			t.Errorf("token %q", r.Token)
		}
		for _, e := range r.Events {
			n++
			if e.At.IsZero() {
				t.Error("an event has no time")
			}
		}
	}
	if n != 2 {
		t.Errorf("%d events arrived, want 2", n)
	}
}

func TestTriesAgainOnlyWhenItMayHelp(t *testing.T) {
	for _, tt := range []struct {
		status, want int
	}{{503, 2}, {429, 2}, {401, 1}, {302, 1}} {
		url, got := listener(t, tt.status)
		c := New(url, "")
		c.waits = []time.Duration{time.Millisecond}
		c.Send(Event{Name: "a"})
		time.Sleep(100 * time.Millisecond)
		c.Close()
		list := got()
		if len(list) != tt.want {
			t.Errorf("after a %d: %d requests, want %d", tt.status, len(list), tt.want)
		} else if tt.want == 2 && (list[0].Batch == "" || list[0].Batch != list[1].Batch) {
			t.Error("a new try must carry the same batch id")
		}
	}
}

func TestNeverHoldsTheAppUp(t *testing.T) {
	var none *Client = New("", "")
	none.Send(Event{Name: "a"})
	none.Close()

	c := New("http://127.0.0.1:1", "")
	start := time.Now()
	for range 2000 {
		c.Send(Event{Name: "a"})
	}
	if d := time.Since(start); d > time.Second {
		t.Errorf("sending took %s", d)
	}
}
