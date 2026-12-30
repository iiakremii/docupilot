package calc

import (
	"math"
	"strings"
	"testing"
)

func TestEval(t *testing.T) {
	cases := map[string]float64{
		"1 + 2 * 3":       7,
		"(1 + 2) * 3":     9,
		"-2 ^ 2":          -4,
		"2 ^ 3 ^ 2":       512,
		"2 ^ -1":          0.5,
		"10 - 4 - 3":      3,
		"7 % 4":           3,
		"--3":             3,
		"1200 * 12 / 100": 144,
		" .5 + .25 ":      0.75,
	}
	for in, want := range cases {
		got, err := Eval(in)
		if err != nil || math.Abs(got-want) > 1e-9 {
			t.Errorf("Eval(%q) = %v, %v; want %v", in, got, err, want)
		}
	}
}

func TestEvalRejects(t *testing.T) {
	for _, in := range []string{
		"", "1 +", "1 / 0", "5 % 0", "(1", "1)", "1 2", "1..2", "abc", "os.Exit(1)", "10 ^ 999",
		strings.Repeat("(", 200), strings.Repeat("1+", 400) + "1",
	} {
		if v, err := Eval(in); err == nil {
			t.Errorf("Eval(%q) = %v, want an error", in, v)
		}
	}
}
