package main

import "errors"

const sample = "你好，世界🌏"

// Use the production confirmation in both the in-memory and cross-process probes.
func capture(e editor) (func() error, error) {
	t, problem := bindEdit(e)
	if problem != "" {
		return nil, errors.New(problem)
	}
	return func() error { return t.confirm(sample) }, nil
}
