package main

import "errors"

const sample = "你好，世界🌏"

// EDIT selection offsets count UTF-16 code units, including both halves of an emoji.
type selection struct{ start, end int }

type target struct {
	window, field uintptr
	selection
}

type editor interface {
	focused() (target, error)
	replaceSample(field uintptr) error
}

var (
	errChanged = errors.New("original editor or selection changed")
	errUsed    = errors.New("confirmation already consumed")
)

// Keep the destination in the native process. Even a timed-out write consumes
// this confirmation: the receiver may already have acted on the message.
func capture(e editor) (func() error, error) {
	original, err := e.focused()
	if err != nil {
		return nil, err
	}
	used := false
	return func() error {
		if used {
			return errUsed
		}
		used = true
		current, err := e.focused()
		if err != nil {
			return err
		}
		if current != original {
			return errChanged
		}
		return e.replaceSample(original.field)
	}, nil
}
