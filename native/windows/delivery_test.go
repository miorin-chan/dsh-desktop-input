package main

import (
	"errors"
	"io"
	"os"
	"strings"
	"testing"
	"unicode/utf16"
)

type memory struct {
	observation
	focus    target
	writeErr error
}

func (m *memory) reset(s selection) error {
	m.observation = observation{first: seed, second: seed, caret: s}
	m.focus = target{1, 2, s}
	return nil
}
func (m *memory) focused() (target, error) { return m.focus, nil }
func (m *memory) focusOther() error        { m.focus.field = 3; return nil }
func (m *memory) moveCaret() error {
	m.caret = selection{1, 1}
	m.focus.selection = m.caret
	return nil
}
func (m *memory) observe() (observation, error) { return m.observation, nil }
func (m *memory) replaceSample(field uintptr) error {
	m.writes++
	if field != 2 {
		return errors.New("wrong target")
	}
	old, text := utf16.Encode([]rune(m.first)), utf16.Encode([]rune(sample))
	updated := append(old[:m.caret.start:m.caret.start], text...)
	m.first = string(utf16.Decode(append(updated, old[m.caret.end:]...)))
	end := m.caret.start + len(text)
	m.caret = selection{end, end}
	m.focus.selection = m.caret
	return m.writeErr
}

func TestScenarios(t *testing.T) {
	if err := exercise(&memory{}, os.Stdout); err != nil {
		t.Fatal(err)
	}
}

type sendingEditor struct{ memory }

func (e *sendingEditor) replaceSample(field uintptr) error {
	if forbiddenMessage(0x0100, 13) {
		e.sendKeys++
	}
	return e.memory.replaceSample(field)
}

func TestDetectAccidentalSend(t *testing.T) {
	if err := exercise(&sendingEditor{}, io.Discard); err == nil || !strings.Contains(err.Error(), "sendKeys=1") {
		t.Fatalf("must reject Enter even when text and caret match: %v", err)
	}
	if !forbiddenMessage(0x0102, 10) || !forbiddenMessage(0x0302, 0) || forbiddenMessage(0x00c2, 1) {
		t.Fatal("line feeds and paste must be distinguished from direct replacement")
	}
}

func TestUncertainWrite(t *testing.T) {
	m := &memory{writeErr: errors.New("timeout after dispatch")}
	m.reset(selection{3, 5})
	confirm, err := capture(m)
	if err != nil {
		t.Fatal(err)
	}
	if !errors.Is(confirm(), m.writeErr) || !errors.Is(confirm(), errUsed) || m.writes != 1 {
		t.Fatal("uncertain write must consume the confirmation")
	}
}
