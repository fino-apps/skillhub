package app

import (
	"io"
	"net/http"
	"net/http/httptest"
)

func localHTTPRequest(method, target string, body io.Reader) *http.Request {
	request := httptest.NewRequest(method, target, body)
	request.Host = "127.0.0.1:31101"
	return request
}
