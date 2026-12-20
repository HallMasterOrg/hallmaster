package server

import (
	"math"
	"net/http"
	"strconv"
	"time"
)

const (
	headerProxy        = "X-Hallmaster-Proxy"
	unauthorizedBody   = `{"message": "401: Unauthorized", "code": 0}`
	unknownWebhookBody = `{"message": "Unknown Webhook", "code": 10015}`
	unreachableBody    = `{"message": "HallMaster proxy could not reach Discord", "code": 0}`
	timeoutBody        = `{"message": "Discord did not answer in time", "code": 0}`
)

func unauthorized(w http.ResponseWriter) int {
	return writeJSON(w, http.StatusUnauthorized, "token-invalid", unauthorizedBody)
}

func unknownWebhook(w http.ResponseWriter) int {
	return writeJSON(w, http.StatusNotFound, "unknown-webhook", unknownWebhookBody)
}

func upstreamFailure(w http.ResponseWriter, err error) int {
	if isTimeout(err) {
		return writeJSON(w, http.StatusGatewayTimeout, "upstream-timeout", timeoutBody)
	}
	return writeJSON(w, http.StatusBadGateway, "upstream-unreachable", unreachableBody)
}

func tooManyRequests(w http.ResponseWriter, retryAfter time.Duration, global bool, reason string) int {
	retryAfter = max(retryAfter, 0)
	seconds := retryAfter.Seconds()

	header := w.Header()
	header.Set("Retry-After", strconv.Itoa(int(math.Ceil(seconds))))
	header.Set("X-RateLimit-Reset-After", strconv.FormatFloat(seconds, 'f', 3, 64))
	if global {
		header.Set("X-RateLimit-Global", "true")
		header.Set("X-RateLimit-Scope", "global")
	} else {
		header.Set("X-RateLimit-Scope", "user")
	}

	body := make([]byte, 0, 96)
	body = append(body, `{"message": "You are being rate limited.", "retry_after": `...)
	body = strconv.AppendFloat(body, seconds, 'f', 3, 64)
	body = append(body, `, "global": `...)
	body = strconv.AppendBool(body, global)
	body = append(body, '}')
	return write(w, http.StatusTooManyRequests, reason, body)
}

func writeJSON(w http.ResponseWriter, status int, reason, body string) int {
	return write(w, status, reason, []byte(body))
}

func write(w http.ResponseWriter, status int, reason string, body []byte) int {
	header := w.Header()
	header.Set("Content-Type", "application/json")
	header.Set("Content-Length", strconv.Itoa(len(body)))
	header.Set(headerProxy, reason)
	w.WriteHeader(status)
	_, _ = w.Write(body)
	return status
}
