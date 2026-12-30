// Package calc evaluates arithmetic expressions with a small recursive-descent
// parser. Nothing is executed or looked up, so untrusted input is safe.
//
//	expr   = term   { ("+" | "-") term }
//	term   = unary  { ("*" | "/" | "%") unary }
//	unary  = ("+" | "-") unary | power
//	power  = primary [ "^" unary ]
//	primary = number | "(" expr ")"
package calc

import (
	"errors"
	"fmt"
	"math"
	"strconv"
)

const (
	maxLength = 500
	maxDepth  = 100
)

type parser struct {
	in    string
	pos   int
	depth int
}

// Eval returns the value of an arithmetic expression.
func Eval(expression string) (float64, error) {
	if len(expression) > maxLength {
		return 0, fmt.Errorf("expression longer than %d characters", maxLength)
	}
	p := &parser{in: expression}
	v, err := p.expr()
	if err != nil {
		return 0, err
	}
	if c := p.peek(); c != 0 {
		return 0, fmt.Errorf("unexpected %q at position %d", c, p.pos)
	}
	if math.IsNaN(v) || math.IsInf(v, 0) {
		return 0, errors.New("result is not a finite number")
	}
	return v, nil
}

// peek skips spaces and returns the next byte, or 0 at the end.
func (p *parser) peek() byte {
	for p.pos < len(p.in) && (p.in[p.pos] == ' ' || p.in[p.pos] == '\t') {
		p.pos++
	}
	if p.pos == len(p.in) {
		return 0
	}
	return p.in[p.pos]
}

func (p *parser) expr() (float64, error) {
	v, err := p.term()
	for err == nil {
		op := p.peek()
		if op != '+' && op != '-' {
			return v, nil
		}
		p.pos++
		var r float64
		if r, err = p.term(); op == '+' {
			v += r
		} else {
			v -= r
		}
	}
	return 0, err
}

func (p *parser) term() (float64, error) {
	v, err := p.unary()
	for err == nil {
		op := p.peek()
		if op != '*' && op != '/' && op != '%' {
			return v, nil
		}
		p.pos++
		var r float64
		if r, err = p.unary(); err != nil {
			break
		}
		switch {
		case op == '*':
			v *= r
		case r == 0:
			return 0, errors.New("division by zero")
		case op == '/':
			v /= r
		default:
			v = math.Mod(v, r)
		}
	}
	return 0, err
}

func (p *parser) unary() (float64, error) {
	if p.depth++; p.depth > maxDepth {
		return 0, errors.New("expression is nested too deeply")
	}
	defer func() { p.depth-- }()
	switch p.peek() {
	case '-':
		p.pos++
		v, err := p.unary()
		return -v, err
	case '+':
		p.pos++
		return p.unary()
	}
	return p.power()
}

func (p *parser) power() (float64, error) {
	base, err := p.primary()
	if err != nil || p.peek() != '^' {
		return base, err
	}
	p.pos++
	exp, err := p.unary()
	return math.Pow(base, exp), err
}

func (p *parser) primary() (float64, error) {
	c := p.peek()
	if c == '(' {
		p.pos++
		v, err := p.expr()
		if err != nil {
			return 0, err
		}
		if p.peek() != ')' {
			return 0, errors.New("missing closing parenthesis")
		}
		p.pos++
		return v, nil
	}
	start := p.pos
	for p.pos < len(p.in) && (p.in[p.pos] == '.' || p.in[p.pos] >= '0' && p.in[p.pos] <= '9') {
		p.pos++
	}
	if start == p.pos {
		if c == 0 {
			return 0, errors.New("unexpected end of expression")
		}
		return 0, fmt.Errorf("unexpected %q at position %d", c, p.pos)
	}
	return strconv.ParseFloat(p.in[start:p.pos], 64)
}
