package http

import (
	"context"
	"net/http/httptest"
	"testing"

	pb "github.com/fino-apps/skillhub/go/skillhub/v1"
)

func TestDecodeListUserWorkspacesSharedOnly(t *testing.T) {
	request := httptest.NewRequest("GET", "/skillhub/v1/workspaces/user?sharedOnly=true", nil)
	decoded, err := DecodeHTTPListUserWorkspacesRequest(context.Background(), request)
	if err != nil || !decoded.(*pb.ListUserWorkspacesRequest).GetSharedOnly() {
		t.Fatalf("sharedOnly was not decoded: %v, %v", decoded, err)
	}
}
