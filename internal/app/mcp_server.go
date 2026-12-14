package app

// Local MCP server mode. Other AI tools connect over stdio with
// `oatara --mcp` and read this machine's meetings. Read-only tools only.

import (
	"io"
	"os"
	"path/filepath"

	"com.oatara.app/internal/mcpserver"
)

func serveMCPStore(store *Store, in io.Reader, out io.Writer) error {
	return mcpserver.Serve(store, in, out)
}

// MaybeRunMCP serves stdio MCP when --mcp is present. Returns -1 to run app.
func MaybeRunMCP(args []string) int {
	flagged := false
	for _, arg := range args {
		if arg == "--mcp" {
			flagged = true
			break
		}
	}
	if !flagged {
		return -1
	}
	return runMCPStdio()
}

func runMCPStdio() int {
	store, err := openStore(filepath.Join(DataDir(), "oatara.db"))
	if err != nil {
		return 1
	}
	defer store.CloseDB()
	if err := serveMCPStore(store, os.Stdin, os.Stdout); err != nil {
		return 1
	}
	return 0
}
