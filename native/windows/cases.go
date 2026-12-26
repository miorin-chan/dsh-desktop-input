package main

import (
	"errors"
	"fmt"
	"io"
)

const seed = "甲🙂旧文乙"

// Count both normal and Alt-modified Return, Ctrl+Enter's line feed, and
// pastes. Direct replacement must produce none of these receiver messages.
func forbiddenMessage(msg, key uintptr) bool {
	switch msg {
	case 0x0100, 0x0101, 0x0104, 0x0105: // WM_[SYS]KEYDOWN/UP
		return key == 13
	case 0x0102, 0x0106, 0x0109: // WM_CHAR, WM_SYSCHAR, WM_UNICHAR
		return key == 13 || key == 10
	case 0x0302: // WM_PASTE
		return true
	}
	return false
}

// Only the test fixture ever reads back whole fields. Both start with identical
// content and selection, so the focus test can't pass by comparing offsets alone.
type observation struct {
	first, second    string
	caret            selection
	writes, sendKeys int
}

type fixture interface {
	editor
	reset(selection) error
	focusOther() error
	moveCaret() error
	observe() (observation, error)
}

func exercise(f fixture, output io.Writer) error {
	for _, tc := range []struct {
		name   string
		before selection
		change func() error
		want   observation
	}{
		{"insert", selection{3, 3}, nil, observation{"甲🙂你好，世界🌏旧文乙", seed, selection{10, 10}, 1, 0}},
		{"replace", selection{3, 5}, nil, observation{"甲🙂你好，世界🌏乙", seed, selection{10, 10}, 1, 0}},
		{"focus-changed", selection{3, 5}, f.focusOther, observation{seed, seed, selection{3, 5}, 0, 0}},
		{"caret-moved", selection{3, 5}, f.moveCaret, observation{seed, seed, selection{1, 1}, 0, 0}},
	} {
		if err := f.reset(tc.before); err != nil {
			return fmt.Errorf("%s setup: %w", tc.name, err)
		}
		confirm, err := capture(f)
		if err != nil {
			return fmt.Errorf("%s capture: %w", tc.name, err)
		}
		var wantErr error
		if tc.change != nil {
			if err := tc.change(); err != nil {
				return fmt.Errorf("%s setup: %w", tc.name, err)
			}
			wantErr = errChanged
		}
		if err := confirm(); !errors.Is(err, wantErr) {
			return fmt.Errorf("%s confirmation: got %v, want %v", tc.name, err, wantErr)
		}
		if !errors.Is(confirm(), errUsed) {
			return fmt.Errorf("%s: repeated confirmation accepted", tc.name)
		}
		got, err := f.observe()
		if err != nil {
			return fmt.Errorf("%s readback: %w", tc.name, err)
		}
		if got != tc.want {
			return fmt.Errorf("%s: firstOK=%t secondOK=%t caretOK=%t writes=%d sendKeys=%d",
				tc.name, got.first == tc.want.first, got.second == tc.want.second,
				got.caret == tc.want.caret, got.writes, got.sendKeys)
		}
		fmt.Fprintf(output, "PASS %s writes=%d sendKeys=0\n", tc.name, got.writes)
	}
	return nil
}
