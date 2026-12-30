package main

import (
	"context"
	"database/sql"
	"path/filepath"
	"testing"

	"docupilot/mcp-server/internal/kb"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

// Drives the server through a real MCP client over an in-memory transport.
func TestServerOverMCP(t *testing.T) {
	path := filepath.Join(t.TempDir(), "kb.db")
	db, _ := sql.Open("sqlite", path)
	if _, err := db.Exec(`
		CREATE TABLE documents(id INTEGER PRIMARY KEY, name TEXT, pages INTEGER);
		CREATE TABLE chunks(id INTEGER PRIMARY KEY, doc_id INTEGER, ord INTEGER, page INTEGER, heading TEXT, text TEXT);
		INSERT INTO documents VALUES (1, 'a.md', NULL);
		INSERT INTO chunks VALUES (7, 1, 0, NULL, 'H', 'Code E-4012.');`); err != nil {
		t.Fatal(err)
	}
	db.Close()
	store, err := kb.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()

	ctx := context.Background()
	serverSide, clientSide := mcp.NewInMemoryTransports()
	if _, err := newServer(store).Connect(ctx, serverSide, nil); err != nil {
		t.Fatal(err)
	}
	session, err := mcp.NewClient(&mcp.Implementation{Name: "test"}, nil).Connect(ctx, clientSide, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer session.Close()

	tools, err := session.ListTools(ctx, nil)
	if err != nil || len(tools.Tools) != 4 {
		t.Fatalf("tools: %v %v", tools, err)
	}
	for _, c := range []struct {
		name    string
		args    map[string]any
		isError bool
	}{
		{"list_documents", map[string]any{}, false},
		{"find_text", map[string]any{"pattern": "E-4012"}, false},
		{"find_text", map[string]any{"pattern": " "}, true},
		{"read_passages", map[string]any{"document": "a.md", "start": -3}, false},
		{"read_passages", map[string]any{"document": "nope"}, true},
		{"calculate", map[string]any{"expression": "2+2"}, false},
		{"calculate", map[string]any{"expression": "1/0"}, true},
	} {
		res, err := session.CallTool(ctx, &mcp.CallToolParams{Name: c.name, Arguments: c.args})
		if err != nil || res.IsError != c.isError {
			t.Errorf("%s(%v): isError=%v err=%v", c.name, c.args, res != nil && res.IsError, err)
		}
	}
}
