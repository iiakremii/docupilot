package kb

import (
	"context"
	"database/sql"
	"path/filepath"
	"strings"
	"testing"
)

func fixture(t *testing.T) *Store {
	t.Helper()
	path := filepath.Join(t.TempDir(), "my kb.db") // a space: the DSN must be escaped
	db, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	_, err = db.Exec(`
		CREATE TABLE documents(id INTEGER PRIMARY KEY, name TEXT, pages INTEGER);
		CREATE TABLE chunks(id INTEGER PRIMARY KEY, doc_id INTEGER, ord INTEGER, page INTEGER, heading TEXT, text TEXT);
		INSERT INTO documents VALUES (1, 'leave_policy.pdf', 2), (2, 'guide.md', NULL);
		INSERT INTO chunks VALUES
			(10, 1, 0, 1, 'Leave', 'Employees get 24 days of leave.'),
			(11, 1, 1, 2, 'Leave', 'Error code E-4012 means the request expired.'),
			(12, 2, 0, NULL, '', 'See the leave policy. 100% covered.');`)
	if err != nil {
		t.Fatal(err)
	}
	db.Close()
	s, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { s.Close() })
	return s
}

func TestListDocuments(t *testing.T) {
	s := fixture(t)
	docs, total, err := s.ListDocuments(context.Background(), "", 1)
	if err != nil || total != 2 || len(docs) != 1 || docs[0].Name != "guide.md" {
		t.Fatalf("got %+v total=%d err=%v", docs, total, err)
	}
	// "_" is a LIKE wildcard: it must match literally.
	if docs, _, _ := s.ListDocuments(context.Background(), "_policy", 10); len(docs) != 1 || docs[0].Passages != 2 {
		t.Fatalf("got %+v", docs)
	}
	if docs, _, _ := s.ListDocuments(context.Background(), "%", 10); len(docs) != 0 {
		t.Fatalf("%% matched everything: %+v", docs)
	}
}

func TestFindText(t *testing.T) {
	s, ctx := fixture(t), context.Background()
	if got, total, err := s.FindText(ctx, "e-4012", false, "", 5); err != nil || total != 1 || got[0].ChunkID != 11 || got[0].Page != 2 {
		t.Fatalf("literal: %+v %v", got, err)
	}
	if got, _, err := s.FindText(ctx, `\d+ days`, true, "", 5); err != nil || len(got) != 1 || got[0].ChunkID != 10 {
		t.Fatalf("regex: %+v %v", got, err)
	}
	if got, total, _ := s.FindText(ctx, "leave", false, "", 1); len(got) != 1 || total != 2 {
		t.Fatalf("limit: %d of %d", len(got), total)
	}
	if got, _, _ := s.FindText(ctx, "leave", false, "guide", 5); len(got) != 1 || got[0].ChunkID != 12 {
		t.Fatalf("document filter: %+v", got)
	}
	if _, _, err := s.FindText(ctx, "(", true, "", 5); err == nil {
		t.Fatal("invalid regex accepted")
	}
}

func TestReadPassages(t *testing.T) {
	s, ctx := fixture(t), context.Background()
	if got, err := s.ReadPassages(ctx, "leave_policy.pdf", 1, 5); err != nil || len(got) != 1 || got[0].ChunkID != 11 {
		t.Fatalf("%+v %v", got, err)
	}
	if _, err := s.ReadPassages(ctx, "missing.pdf", 0, 5); err == nil {
		t.Fatal("missing document accepted")
	}
}

func TestReadOnly(t *testing.T) {
	s := fixture(t)
	if _, err := s.db.Exec("DELETE FROM documents"); err == nil {
		t.Fatal("write succeeded on a read-only store")
	}
	if _, err := Open(filepath.Join(t.TempDir(), "absent.db")); err == nil {
		t.Fatal("opened a database that does not exist")
	}
}

func TestExcerpt(t *testing.T) {
	text := strings.Repeat("é ", 400) + "needle" + strings.Repeat(" é", 400)
	i := strings.Index(text, "needle")
	got := excerpt(text, []int{i, i + 6}, 50)
	if !strings.Contains(got, "needle") || len(got) > 130 || strings.ContainsRune(got, '�') {
		t.Fatalf("bad excerpt %q", got)
	}
}
