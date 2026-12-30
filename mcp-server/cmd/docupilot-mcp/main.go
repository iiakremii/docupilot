// Command docupilot-mcp exposes the knowledge base to language models as
// read-only Model Context Protocol tools.
//
//	docupilot-mcp -db data/docupilot.db                        stdio (default)
//	docupilot-mcp -db data/docupilot.db -http 127.0.0.1:8090   streamable HTTP
package main

import (
	"context"
	"errors"
	"flag"
	"log"
	"net/http"
	"os"
	"os/signal"
	"strconv"
	"strings"
	"time"

	"docupilot/mcp-server/internal/calc"
	"docupilot/mcp-server/internal/kb"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

type listIn struct {
	Filter string `json:"filter,omitempty" jsonschema:"a word that must appear in the document name, for example caching"`
}
type listOut struct {
	Total     int           `json:"total"`
	Documents []kb.Document `json:"documents"`
}

type findIn struct {
	Pattern  string `json:"pattern" jsonschema:"exact text to look for, such as an error code, a name or an identifier"`
	Regex    bool   `json:"regex,omitempty" jsonschema:"treat pattern as a regular expression"`
	Document string `json:"document,omitempty" jsonschema:"only search documents whose name contains this text"`
}
type findOut struct {
	Total    int          `json:"total"`
	Passages []kb.Passage `json:"passages"`
}

type readIn struct {
	Document string `json:"document" jsonschema:"exact document name"`
	Start    int    `json:"start,omitempty" jsonschema:"position of the first passage to read, starting at 0"`
}
type readOut struct {
	Passages []kb.Passage `json:"passages"`
}

type calcIn struct {
	Expression string `json:"expression" jsonschema:"arithmetic using + - * / % ^ and parentheses, for example (1200 * 12) / 100"`
}
type calcOut struct {
	Result string `json:"result"`
}

const (
	maxDocuments = 40
	maxFound     = 5
	maxRead      = 4
	toolTimeout  = 10 * time.Second
)

// tool registers a read-only handler whose runtime is bounded.
func tool[In, Out any](s *mcp.Server, name, description string, run func(context.Context, In) (Out, error)) {
	closed := false
	mcp.AddTool(s, &mcp.Tool{
		Name:        name,
		Description: description,
		Annotations: &mcp.ToolAnnotations{ReadOnlyHint: true, OpenWorldHint: &closed},
	}, func(ctx context.Context, _ *mcp.CallToolRequest, in In) (*mcp.CallToolResult, Out, error) {
		ctx, cancel := context.WithTimeout(ctx, toolTimeout)
		defer cancel()
		out, err := run(ctx, in)
		return nil, out, err
	})
}

func newServer(store *kb.Store) *mcp.Server {
	s := mcp.NewServer(&mcp.Implementation{Name: "docupilot", Version: "0.1.0"}, nil)

	tool(s, "list_documents", "List and count the documents. If the question is about documents whose name contains a word, pass that word as filter.",
		func(ctx context.Context, in listIn) (listOut, error) {
			docs, total, err := store.ListDocuments(ctx, in.Filter, maxDocuments)
			return listOut{total, docs}, err
		})

	tool(s, "find_text", "Find passages containing an exact string or regular expression, and count them. Use it for codes, identifiers and exact wording.",
		func(ctx context.Context, in findIn) (findOut, error) {
			if strings.TrimSpace(in.Pattern) == "" {
				return findOut{}, errors.New("pattern is empty")
			}
			found, total, err := store.FindText(ctx, in.Pattern, in.Regex, in.Document, maxFound)
			return findOut{total, found}, err
		})

	tool(s, "read_passages", "Read consecutive passages of one document, to see what comes before or after a passage.",
		func(ctx context.Context, in readIn) (readOut, error) {
			passages, err := store.ReadPassages(ctx, in.Document, max(in.Start, 0), maxRead)
			return readOut{passages}, err
		})

	tool(s, "calculate", "Evaluate an arithmetic expression exactly. Use it for every calculation.",
		func(_ context.Context, in calcIn) (calcOut, error) {
			v, err := calc.Eval(in.Expression)
			return calcOut{strconv.FormatFloat(v, 'f', -1, 64)}, err
		})

	return s
}

func main() {
	log.SetOutput(os.Stderr) // stdout carries the protocol
	dbPath := flag.String("db", "data/docupilot.db", "knowledge base file")
	addr := flag.String("http", "", "serve streamable HTTP on this address instead of stdio")
	flag.Parse()

	store, err := kb.Open(*dbPath)
	if err != nil {
		log.Fatal(err)
	}
	defer store.Close()
	server := newServer(store)

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt)
	defer stop()

	if *addr == "" {
		if err := server.Run(ctx, &mcp.StdioTransport{}); err != nil && ctx.Err() == nil {
			log.Print(err)
		}
		return
	}

	handler := mcp.NewStreamableHTTPHandler(func(*http.Request) *mcp.Server { return server }, nil)
	web := &http.Server{Addr: *addr, Handler: handler, ReadHeaderTimeout: 5 * time.Second}
	go func() {
		<-ctx.Done()
		web.Close()
	}()
	log.Printf("listening on http://%s", *addr)
	if err := web.ListenAndServe(); !errors.Is(err, http.ErrServerClosed) {
		log.Fatal(err)
	}
}
