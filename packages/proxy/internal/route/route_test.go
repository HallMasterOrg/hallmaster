package route

import (
	"strconv"
	"testing"
	"time"
)

var now = time.Date(2026, 12, 20, 12, 0, 0, 0, time.UTC)

func snowflakeAt(at time.Time) string {
	return strconv.FormatUint(uint64(at.UnixMilli()-discordEpoch)<<22, 10)
}

func TestParse(t *testing.T) {
	tests := []struct {
		name     string
		method   string
		path     string
		template string
		major    string
		kind     Kind
	}{
		{"versioned channel messages", "POST", "/api/v10/channels/111111111111111111/messages", "POST /channels/{channels}/messages", "111111111111111111", Bot},
		{"unversioned path", "GET", "/api/gateway/bot", "GET /gateway/bot", "", Bot},
		{"raw path without api prefix", "GET", "/users/@me", "GET /users/@me", "", Bot},
		{"guild member", "PATCH", "/api/v9/guilds/222222222222222222/members/333333333333333333", "PATCH /guilds/{guilds}/members/{id}", "222222222222222222", Bot},
		{"message edit", "PATCH", "/api/v10/channels/1/messages/444444444444444444", "PATCH /channels/{channels}/messages/{id}", "1", Bot},
		{"reaction collapses emoji and user", "PUT", "/api/v10/channels/1/messages/2/reactions/%F0%9F%91%8D/@me", "PUT /channels/{channels}/messages/{id}/reactions/{emoji}", "1", Bot},
		{"webhook execute", "POST", "/api/v10/webhooks/555555555555555555/abcdefghijklmnopqrstuvwxyz0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ", "POST /webhooks/{webhooks}/{token}", "555555555555555555", Webhook},
		{"webhook message", "PATCH", "/api/v10/webhooks/5/tok/messages/6", "PATCH /webhooks/{webhooks}/{token}/messages/{id}", "5", Webhook},
		{"webhook without token", "GET", "/api/v10/webhooks/5", "GET /webhooks/{webhooks}", "5", Bot},
		{"interaction callback", "POST", "/api/v10/interactions/666666666666666666/aW50ZXJhY3Rpb246NjY2/callback", "POST /interactions/{id}/{token}/callback", "", Interaction},
		{"application commands", "PUT", "/api/v10/applications/777777777777777777/commands", "PUT /applications/{id}/commands", "", Bot},
		{"query string is not part of the path", "GET", "/api/v10/guilds/8/members", "GET /guilds/{guilds}/members", "8", Bot},
		{"long opaque segment", "GET", "/api/v10/invites/abcdefghijklmnopqrstuvwxyz0123456789", "GET /invites/{token}", "", Bot},
		{"version without digits stays literal", "GET", "/api/vx/users/@me", "GET /vx/users/@me", "", Bot},
		{"duplicate slashes are ignored", "GET", "/api/v10//channels//9", "GET /channels/{channels}", "9", Bot},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			r := Parse(tt.method, tt.path, now)
			if got := r.Template(); got != tt.template {
				t.Errorf("template = %q, want %q", got, tt.template)
			}
			if got := r.MajorValue(); got != tt.major {
				t.Errorf("major = %q, want %q", got, tt.major)
			}
			if r.Kind != tt.kind {
				t.Errorf("kind = %d, want %d", r.Kind, tt.kind)
			}
		})
	}
}

func TestParseSeparatesOldMessageDeletes(t *testing.T) {
	recent := Parse("DELETE", "/api/v10/channels/1/messages/"+snowflakeAt(now.Add(-time.Hour)), now)
	old := Parse("DELETE", "/api/v10/channels/1/messages/"+snowflakeAt(now.Add(-15*24*time.Hour)), now)

	if recent.Template() != "DELETE /channels/{channels}/messages/{id}" {
		t.Errorf("recent template = %q", recent.Template())
	}
	if old.Template() != "DELETE /channels/{channels}/messages/{old_message}" {
		t.Errorf("old template = %q", old.Template())
	}
	if recent.ID == old.ID {
		t.Error("old and recent message deletes share a route")
	}
}

func TestParseKeysRoutesAndMajors(t *testing.T) {
	a := Parse("POST", "/api/v10/channels/1/messages", now)
	b := Parse("POST", "/api/v10/channels/2/messages", now)
	c := Parse("GET", "/api/v10/channels/1/messages", now)

	if a.ID != b.ID {
		t.Error("the same route in two channels has two route ids")
	}
	if a.Major == b.Major {
		t.Error("two channels share a major parameter")
	}
	if a.ID == c.ID {
		t.Error("two methods share a route id")
	}
}

func TestParseSeparatesWebhookTokens(t *testing.T) {
	a := Parse("POST", "/api/v10/webhooks/1/first", now)
	b := Parse("POST", "/api/v10/webhooks/1/second", now)

	if a.Major == b.Major {
		t.Error("two webhook tokens share a major parameter")
	}
	if !a.Is("/webhooks/{webhooks}/{token}") {
		t.Error("webhook execute route not recognised")
	}
}

func TestParseTruncatesLongPaths(t *testing.T) {
	path := "/api/v10"
	for range 100 {
		path += "/segment"
	}
	r := Parse("GET", path, now)
	if len(r.Template()) != maxTemplate {
		t.Errorf("template length = %d, want %d", len(r.Template()), maxTemplate)
	}
}

func TestParseDoesNotAllocate(t *testing.T) {
	allocs := testing.AllocsPerRun(1000, func() {
		r := Parse("PATCH", "/api/v10/channels/111111111111111111/messages/222222222222222222", now)
		_ = r.ID
	})
	if allocs != 0 {
		t.Errorf("Parse allocates %v times per call", allocs)
	}
}

func BenchmarkParse(b *testing.B) {
	b.ReportAllocs()
	for b.Loop() {
		r := Parse("POST", "/api/v10/channels/111111111111111111/messages", now)
		_ = r.ID
	}
}
