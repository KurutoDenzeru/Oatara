package backup

import (
	"strings"
	"testing"
)

func TestSigV4MatchesAWSExample(t *testing.T) {
	bodyHash := "44ce7dd67c959e0d3524ffac1771dfbba87d2b6b4b4e99e42034a8b803f8b072"
	signed := signV4("PUT", "examplebucket.s3.amazonaws.com", "/test%24file.text",
		[][2]string{
			{"date", "Fri, 24 May 2013 00:00:00 GMT"},
			{"x-amz-content-sha256", bodyHash},
			{"x-amz-date", "20130524T000000Z"},
			{"x-amz-storage-class", "REDUCED_REDUNDANCY"},
		},
		bodyHash, "us-east-1", "AKIAIOSFODNN7EXAMPLE",
		"wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY", "20130524T000000Z")
	if !strings.HasPrefix(signed.canonicalRequest, "PUT\n/test%24file.text\n\n") {
		t.Fatalf("canonical = %q", signed.canonicalRequest)
	}
	if !strings.Contains(signed.stringToSign, "9e0e90d9c76de8fa5b200d8c849cd5b8dc7a3be3951ddb7f6a76b4158342019d") {
		t.Fatalf("string to sign = %q", signed.stringToSign)
	}
	if !strings.HasSuffix(signed.authorization, "Signature=98ad721746da40c64f1a55b78f14c238d841ea1380cd77a1b5971af0ece108bd") {
		t.Fatalf("authorization = %q", signed.authorization)
	}
}

