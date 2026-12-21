package route

import (
	"hash/maphash"
	"net/http"
	"strings"
	"time"
)

type Kind uint8

const (
	Bot Kind = iota
	Webhook
	Interaction
)

const (
	maxTemplate     = 160
	discordEpoch    = 1420070400000
	oldMessageAge   = 14 * 24 * time.Hour
	tokenSegmentLen = 32
)

var seed = maphash.MakeSeed()

type Route struct {
	ID    uint64
	Major uint64
	Kind  Kind
	major string
	buf   [maxTemplate]byte
	n     int
}

func (r *Route) Template() string {
	return string(r.buf[:r.n])
}

func (r *Route) Is(path string) bool {
	for i := 0; i < r.n; i++ {
		if r.buf[i] == ' ' {
			return string(r.buf[i+1:r.n]) == path
		}
	}
	return false
}

func (r *Route) MajorValue() string {
	return r.major
}

func (r *Route) write(s string) {
	r.n += copy(r.buf[r.n:], s)
}

func Parse(method, path string, now time.Time) Route {
	var r Route
	r.write(method)
	r.write(" ")

	rest := trimVersion(path)
	var resource, previous string
	for index := 0; rest != ""; {
		var segment string
		segment, rest = nextSegment(rest)
		if segment == "" {
			continue
		}

		switch {
		case index == 1 && hasMajorParameter(resource) && isID(segment):
			r.major = segment
			r.Major = maphash.String(seed, segment)
			r.write("/{")
			r.write(resource)
			r.write("}")
		case index == 2 && resource == "webhooks" && r.major != "":
			r.Kind = Webhook
			r.Major = mix(r.Major, maphash.String(seed, segment))
			r.write("/{token}")
		case index == 2 && resource == "interactions":
			r.Kind = Interaction
			r.write("/{token}")
		case previous == "reactions":
			r.write("/{emoji}")
			rest = ""
		case isID(segment):
			r.write(idPlaceholder(method, resource, previous, segment, now))
		case len(segment) > tokenSegmentLen:
			r.write("/{token}")
		default:
			r.write("/")
			r.write(segment)
		}

		if index == 0 {
			resource = segment
		}
		previous = segment
		index++
	}

	r.ID = maphash.Bytes(seed, r.buf[:r.n])
	return r
}

func idPlaceholder(method, resource, previous, segment string, now time.Time) string {
	if method == http.MethodDelete && resource == "channels" && previous == "messages" && isOldMessage(segment, now) {
		return "/{old_message}"
	}
	return "/{id}"
}

func trimVersion(path string) string {
	rest, ok := strings.CutPrefix(path, "/api")
	if !ok {
		return path
	}
	if !strings.HasPrefix(rest, "/v") {
		return rest
	}
	end := 2
	for end < len(rest) && rest[end] >= '0' && rest[end] <= '9' {
		end++
	}
	if end == 2 || (end < len(rest) && rest[end] != '/') {
		return rest
	}
	return rest[end:]
}

func nextSegment(path string) (string, string) {
	path = strings.TrimPrefix(path, "/")
	segment, rest, _ := strings.Cut(path, "/")
	return segment, rest
}

func hasMajorParameter(resource string) bool {
	return resource == "channels" || resource == "guilds" || resource == "webhooks"
}

func isID(segment string) bool {
	if segment == "" || len(segment) > 20 {
		return false
	}
	for i := 0; i < len(segment); i++ {
		if segment[i] < '0' || segment[i] > '9' {
			return false
		}
	}
	return true
}

func isOldMessage(id string, now time.Time) bool {
	var snowflake uint64
	for i := 0; i < len(id); i++ {
		snowflake = snowflake*10 + uint64(id[i]-'0')
	}
	createdAt := time.UnixMilli(int64(snowflake>>22) + discordEpoch)
	return now.Sub(createdAt) > oldMessageAge
}

func mix(a, b uint64) uint64 {
	return (a ^ b) * 0x9e3779b97f4a7c15
}

func Combine(a, b, c uint64) uint64 {
	return mix(mix(mix(0xcbf29ce484222325, a), b), c)
}

func HashString(s string) uint64 {
	return maphash.String(seed, s)
}
