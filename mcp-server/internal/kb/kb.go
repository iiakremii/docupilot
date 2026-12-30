// Package kb reads the DocuPilot knowledge base. The database is opened
// read-only: whatever the language model asks for, a tool cannot change it.
package kb

import (
	"context"
	"database/sql"
	"fmt"
	"net/url"
	"path/filepath"
	"regexp"
	"strings"

	_ "modernc.org/sqlite" // pure Go driver: no C compiler needed
)

type Document struct {
	Name     string `json:"name"`
	Passages int    `json:"passages"`
	Pages    int    `json:"pages,omitempty"`
}

type Passage struct {
	ChunkID  int64  `json:"chunk_id"`
	Document string `json:"document"`
	Position int    `json:"position"`
	Page     int    `json:"page,omitempty"`
	Heading  string `json:"heading,omitempty"`
	Text     string `json:"text"`
}

type Store struct{ db *sql.DB }

func Open(path string) (*Store, error) {
	abs, err := filepath.Abs(path)
	if err != nil {
		return nil, err
	}
	p := filepath.ToSlash(abs)
	if !strings.HasPrefix(p, "/") {
		p = "/" + p // C:/data -> /C:/data
	}
	dsn := url.URL{Scheme: "file", Path: p, RawQuery: "mode=ro&_pragma=query_only(1)&_pragma=busy_timeout(3000)"}
	db, err := sql.Open("sqlite", dsn.String())
	if err != nil {
		return nil, err
	}
	if err := db.Ping(); err != nil {
		db.Close()
		return nil, fmt.Errorf("open %s: %w", abs, err)
	}
	return &Store{db: db}, nil
}

func (s *Store) Close() error { return s.db.Close() }

// escapeLike makes user text literal inside a LIKE pattern using ESCAPE '\'.
var escapeLike = strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`)

// ListDocuments returns document names, optionally only those containing filter.
func (s *Store) ListDocuments(ctx context.Context, filter string, limit int) (docs []Document, total int, err error) {
	pattern := "%" + escapeLike.Replace(filter) + "%"
	if err = s.db.QueryRowContext(ctx, `SELECT count(*) FROM documents WHERE name LIKE ? ESCAPE '\'`, pattern).Scan(&total); err != nil {
		return nil, 0, err
	}
	rows, err := s.db.QueryContext(ctx, `
		SELECT d.name, coalesce(d.pages, 0), (SELECT count(*) FROM chunks c WHERE c.doc_id = d.id)
		FROM documents d WHERE d.name LIKE ? ESCAPE '\' ORDER BY d.name LIMIT ?`, pattern, limit)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()
	docs = []Document{}
	for rows.Next() {
		var d Document
		if err := rows.Scan(&d.Name, &d.Pages, &d.Passages); err != nil {
			return nil, 0, err
		}
		docs = append(docs, d)
	}
	return docs, total, rows.Err()
}

const passageQuery = `
	SELECT c.id, d.name, c.ord, coalesce(c.page, 0), c.heading, c.text
	FROM chunks c JOIN documents d ON d.id = c.doc_id `

// scan calls fn for each passage until it returns false.
func (s *Store) scan(ctx context.Context, fn func(Passage) bool, query string, args ...any) error {
	rows, err := s.db.QueryContext(ctx, query, args...)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var p Passage
		if err := rows.Scan(&p.ChunkID, &p.Document, &p.Position, &p.Page, &p.Heading, &p.Text); err != nil {
			return err
		}
		if !fn(p) {
			return nil
		}
	}
	return rows.Err()
}

// FindText returns passages containing the pattern, ignoring case. Go's regexp
// runs in linear time, so a hostile pattern cannot hang the server.
func (s *Store) FindText(ctx context.Context, pattern string, isRegex bool, document string, limit int) (found []Passage, total int, err error) {
	if !isRegex {
		pattern = regexp.QuoteMeta(pattern)
	}
	re, err := regexp.Compile("(?i)" + pattern)
	if err != nil {
		return nil, 0, fmt.Errorf("invalid pattern: %w", err)
	}
	found = []Passage{}
	err = s.scan(ctx, func(p Passage) bool {
		if loc := re.FindStringIndex(p.Text); loc != nil {
			if total++; len(found) < limit {
				p.Text = excerpt(p.Text, loc, 300)
				found = append(found, p)
			}
		}
		return true
	}, passageQuery+`WHERE d.name LIKE ? ESCAPE '\' ORDER BY d.name, c.ord`, "%"+escapeLike.Replace(document)+"%")
	return found, total, err
}

// ReadPassages returns consecutive passages of one document, in reading order.
func (s *Store) ReadPassages(ctx context.Context, document string, start, count int) ([]Passage, error) {
	var id int64
	err := s.db.QueryRowContext(ctx, "SELECT id FROM documents WHERE name = ?", document).Scan(&id)
	if err == sql.ErrNoRows {
		return nil, fmt.Errorf("no document named %q, use list_documents to see the names", document)
	}
	if err != nil {
		return nil, err
	}
	out := []Passage{}
	err = s.scan(ctx, func(p Passage) bool { out = append(out, p); return true },
		passageQuery+`WHERE c.doc_id = ? AND c.ord >= ? ORDER BY c.ord LIMIT ?`, id, start, count)
	return out, err
}

// excerpt keeps about width bytes of context on each side of a match, cut at spaces.
func excerpt(text string, loc []int, width int) string {
	from, to := loc[0]-width, loc[1]+width
	prefix, suffix := "", ""
	if from <= 0 {
		from = 0
	} else if i := strings.IndexByte(text[from:loc[0]], ' '); i >= 0 {
		from, prefix = from+i+1, "... "
	} else {
		from = loc[0]
	}
	if to >= len(text) {
		to = len(text)
	} else if i := strings.LastIndexByte(text[loc[1]:to], ' '); i >= 0 {
		to, suffix = loc[1]+i, " ..."
	} else {
		to = loc[1]
	}
	return prefix + strings.ToValidUTF8(text[from:to], "") + suffix
}
