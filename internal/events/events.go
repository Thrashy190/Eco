// Package events tells another system what happens in Eco, over HTTP. It is optional and knows nothing about who
// listens: without an address it does nothing, and docs/configuration.md says what is sent.
package events

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"
	"time"
)

// Event is something that happened.
type Event struct {
	// Type is "error" when something failed and "activity" when someone did something.
	Type string `json:"type"`
	// Name is always the same for the same kind of thing: song.download_failed.
	Name string `json:"name"`
	// Message is for people.
	Message string         `json:"message"`
	Actor   string         `json:"actor,omitempty"`
	Target  string         `json:"target,omitempty"`
	Fields  map[string]any `json:"fields,omitempty"`
	At      time.Time      `json:"at"`
}

// Client sends events in the background. A nil one is valid and sends nothing.
type Client struct {
	url, token string
	http       *http.Client
	waits      []time.Duration // before each new try
	queue      chan Event
	stop       chan struct{}
	done       chan struct{}
}

// New returns nil when there is no address to send to.
func New(url, token string) *Client {
	if url == "" {
		return nil
	}
	c := &Client{
		url: url, token: token, waits: []time.Duration{time.Second, 10 * time.Second, time.Minute},
		// A redirect would turn the POST into a GET that says nothing: better to see it fail
		http:  &http.Client{Timeout: 10 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }},
		queue: make(chan Event, 500), stop: make(chan struct{}), done: make(chan struct{}),
	}
	go c.run()
	return c
}

// Send never waits: when the other side has not answered for long and the queue is full, the event is lost.
func (c *Client) Send(e Event) {
	if c == nil {
		return
	}
	e.At = time.Now()
	select {
	case c.queue <- e:
	default:
		slog.Warn("an event was not sent: too many are waiting", "name", e.Name)
	}
}

// Close gives what is waiting a few seconds to leave.
func (c *Client) Close() {
	if c == nil {
		return
	}
	close(c.stop)
	select {
	case <-c.done:
	case <-time.After(3 * time.Second):
	}
}

func (c *Client) run() {
	defer close(c.done)
	for {
		select {
		case e := <-c.queue:
			c.deliver(c.together(e))
		case <-c.stop:
			select {
			case e := <-c.queue:
				c.deliver(c.together(e))
			default:
				return
			}
		}
	}
}

// together adds what else is waiting, up to 100 events in one request.
func (c *Client) together(e Event) []Event {
	list := []Event{e}
	for len(list) < 100 {
		select {
		case e := <-c.queue:
			list = append(list, e)
		default:
			return list
		}
	}
	return list
}

func (c *Client) deliver(list []Event) {
	// The same id on every try lets the other side ignore one that had arrived after all
	id := make([]byte, 16)
	rand.Read(id)
	body, err := json.Marshal(map[string]any{"batch": hex.EncodeToString(id), "events": list})
	if err != nil {
		slog.Error("events", "err", err)
		return
	}
	for try := 0; ; try++ {
		again, err := c.post(body)
		if err == nil {
			return
		}
		if !again || try == len(c.waits) {
			slog.Warn("events were not sent", "events", len(list), "err", err)
			return
		}
		select {
		case <-time.After(c.waits[try]):
		case <-c.stop: // closing: one last try, now
			try = len(c.waits) - 1
		}
	}
}

// post says whether trying again may help.
func (c *Client) post(body []byte) (again bool, err error) {
	req, err := http.NewRequestWithContext(context.Background(), http.MethodPost, c.url, bytes.NewReader(body))
	if err != nil {
		return false, err
	}
	req.Header.Set("Content-Type", "application/json")
	if c.token != "" {
		req.Header.Set("Authorization", "Bearer "+c.token)
	}
	res, err := c.http.Do(req)
	if err != nil {
		return true, err
	}
	res.Body.Close()
	if res.StatusCode/100 == 2 {
		return false, nil
	}
	return res.StatusCode >= 500 || res.StatusCode == 429 || res.StatusCode == 408, fmt.Errorf("the address answered %s", res.Status)
}
