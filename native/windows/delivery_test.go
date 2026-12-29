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
	focus    editSnapshot
	writeErr error
}

func (m *memory) reset(s selection) error {
	m.observation = observation{first: seed, second: seed, caret: s}
	m.focus = editSnapshot{
		editIdentity: editIdentity{window: 1, field: 2, pid: 3, thread: 4, created: 5, name: "test"},
		selection:    s, length: len(utf16.Encode([]rune(seed))), limit: 32767,
	}
	return nil
}
func (m *memory) snapshot() (editSnapshot, string) { return m.focus, "" }
func (m *memory) focusOther() error                { m.focus.field = 3; return nil }
func (m *memory) moveCaret() error {
	m.caret = selection{1, 1}
	m.focus.selection = m.caret
	return nil
}
func (m *memory) observe() (observation, error) { return m.observation, nil }
func (m *memory) replace(s editSnapshot, text []uint16) error {
	m.writes++
	if s.field != 2 {
		return errors.New("wrong target")
	}
	old := utf16.Encode([]rune(m.first))
	updated := append(old[:m.caret.start:m.caret.start], text...)
	m.first = string(utf16.Decode(append(updated, old[m.caret.end:]...)))
	end := m.caret.start + len(text)
	m.caret = selection{end, end}
	m.focus.selection = m.caret
	m.focus.length = len(utf16.Encode([]rune(m.first)))
	m.focus.modified = true
	return m.writeErr
}

func TestScenarios(t *testing.T) {
	if err := exercise(&memory{}, os.Stdout); err != nil {
		t.Fatal(err)
	}
}

type sendingEditor struct{ memory }

func (e *sendingEditor) replace(s editSnapshot, text []uint16) error {
	if forbiddenMessage(0x0100, 13) {
		e.sendKeys++
	}
	return e.memory.replace(s, text)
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

func TestStopAtFocusChange(t *testing.T) {
	var posted []uint16
	post := func(u uint16) bool {
		posted = append(posted, u)
		return true
	}
	checks := 0
	ok := sendCharacters("你好吗", post, func(final bool) characterProgress {
		checks++
		if final || len(posted) != 1 {
			t.Fatal("queued another character before the first edit was confirmed")
		}
		if checks == 1 {
			return awaitingCaret
		}
		return interrupted
	})
	if ok || checks != 2 || len(posted) != 1 || posted[0] != '你' {
		t.Fatal("focus change must stop delivery without retrying the first character")
	}
}

func TestConfirmCompleteUnicodeCharacters(t *testing.T) {
	const text = "🌏e\u0301"
	var posted []uint16
	post := func(u uint16) bool {
		posted = append(posted, u)
		return true
	}
	checks := 0
	ok := sendCharacters(text, post, func(final bool) characterProgress {
		checks++
		if len(posted) != checks+1 || final != (checks == 3) {
			t.Fatal("split a surrogate pair or missed the final full-text check")
		}
		return advanced
	})
	if !ok || checks != 3 || string(utf16.Decode(posted)) != text {
		t.Fatal("changed the submitted Unicode text")
	}
}
