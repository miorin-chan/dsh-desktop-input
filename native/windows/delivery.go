package main

import (
	"errors"
	"time"
	"unicode/utf16"
	"unicode/utf8"
)

const sample = "你好，世界🌏"

type characterProgress uint8

const (
	interrupted characterProgress = iota
	awaitingCaret
	advanced
)

// WM_CHAR is asynchronous. Only one Unicode scalar may be in flight at once.
// Poll only while the original field still owns the unchanged selection, and
// bound the entire operation as well as the time spent on a single character.
func sendCharacters(text string, post func(uint16) bool, observe func(final bool) characterProgress) bool {
	deadline := time.Now().Add(5 * time.Second)
	for offset, r := range text {
		if time.Now().After(deadline) {
			return false
		}
		if r > 0xffff {
			hi, lo := utf16.EncodeRune(r)
			if !post(uint16(hi)) || !post(uint16(lo)) {
				return false
			}
		} else if !post(uint16(r)) {
			return false
		}
		final := offset+utf8.RuneLen(r) == len(text)
		until := time.Now().Add(600 * time.Millisecond)
		progress := observe(final)
		for progress == awaitingCaret {
			if time.Now().After(until) || time.Now().After(deadline) {
				return false
			}
			time.Sleep(2 * time.Millisecond)
			progress = observe(final)
		}
		if progress != advanced {
			return false
		}
	}
	return true
}

// Use the production confirmation in both the in-memory and cross-process probes.
func capture(e editor) (func() error, error) {
	t, problem := bindEdit(e)
	if problem != "" {
		return nil, errors.New(problem)
	}
	return func() error { return t.confirm(sample) }, nil
}
