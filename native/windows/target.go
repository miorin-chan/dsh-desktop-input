package main

import (
	"errors"
	"strings"
	"sync/atomic"
	"unicode"
	"unicode/utf16"
	"unicode/utf8"
)

// EDIT offsets include both UTF-16 units of a supplementary character.
type selection struct{ start, end int }

type editIdentity struct {
	window, field uintptr
	pid, thread   uint32
	created       uint64
	name          string
}

// Read only metadata from a real control. The app's text and window title
// never enter the helper, even when the whole field is selected.
type editSnapshot struct {
	editIdentity
	selection
	length, limit int
	rich          bool
	multiline     bool
	modified      bool
}

type editor interface {
	snapshot() (editSnapshot, string)
	replace(editSnapshot, []uint16) error
}

type editTarget struct {
	editSnapshot
	source editor
	used   atomic.Bool
}

var (
	errChanged   = errors.New("original editor or selection changed")
	errUsed      = errors.New("confirmation already consumed")
	errManual    = errors.New("draft not representable in this control")
	errUncertain = errors.New("insertion not confirmed")
)

func bindEdit(e editor) (*editTarget, string) {
	s, problem := e.snapshot()
	if problem != "" {
		return nil, problem
	}
	if s.start < 0 || s.start > s.end || s.end > s.length || s.limit <= 0 {
		return nil, "unsupported"
	}
	return &editTarget{editSnapshot: s, source: e}, ""
}

func (s editSnapshot) encode(text string) []uint16 {
	if !utf8.ValidString(text) || strings.TrimSpace(text) == "" {
		return nil
	}
	// EM_REPLACESEL takes a single NUL-terminated string. Give multiline
	// controls native CRLF pairs without ever generating a Return key.
	text = strings.ReplaceAll(strings.ReplaceAll(text, "\r\n", "\n"), "\r", "\n")
	for _, c := range text {
		if (unicode.IsControl(c) && c != '\n' && c != '\t') || (!s.multiline && (c == '\n' || c == '\u2028' || c == '\u2029')) {
			return nil
		}
	}
	units := utf16.Encode([]rune(strings.ReplaceAll(text, "\n", "\r\n")))
	if s.length-(s.end-s.start)+s.insertLength(units) > s.limit {
		return nil
	}
	return units
}

// All Rich Edit positions, including the length and limit, are expressed in
// selection coordinates. EM_REPLACESEL still receives the original CRLFs.
func (s editSnapshot) insertLength(units []uint16) int {
	n := len(units)
	if s.rich {
		for _, u := range units {
			if u == '\r' {
				n--
			}
		}
	}
	return n
}

func (t *editTarget) confirm(text string) error {
	if t.used.Swap(true) {
		return errUsed
	}
	units := t.encode(text)
	if units == nil {
		return errManual
	}
	if current, problem := t.source.snapshot(); problem != "" || current != t.editSnapshot {
		return errChanged
	}
	if err := t.source.replace(t.editSnapshot, units); err != nil {
		return err
	}
	// EM_REPLACESEL has no success value. Require the expected length and
	// collapsed caret in the same control. Failure must never trigger a retry.
	end := t.start + t.insertLength(units)
	length := t.length - t.end + end
	after, problem := t.source.snapshot()
	if problem != "" || after.editIdentity != t.editIdentity || after.rich != t.rich || after.multiline != t.multiline ||
		after.length != length || after.selection != (selection{end, end}) {
		return errUncertain
	}
	return nil
}

func (t *editTarget) insert(text string) string {
	switch t.confirm(text) {
	case nil:
		return "inserted"
	case errManual:
		return "manual"
	case errChanged, errUsed:
		return "changed"
	default:
		return "uncertain"
	}
}

func protectedApp(name, class string) bool {
	switch strings.ToLower(class) {
	case "consolewindowclass", "cascadia_hosting_window_class", "pseudoconsolewindow", "virtualconsoleclass", "putty", "mintty":
		return true
	}
	switch strings.ToLower(name) {
	case "cmd", "conhost", "openconsole", "windowsterminal", "windowsterminalpreview", "windowsterminalcanary", "wt",
		"powershell", "pwsh", "wsl", "mintty", "putty", "kitty", "conemu", "conemu64", "cmder", "alacritty", "wezterm-gui",
		"tabby", "termius", "hyper", "warp", "herdr", "mobaxterm", "securecrt", "xshell", "fluentterminal",
		"mstsc", "msrdc", "credentialuibroker", "logonui", "keepass", "keepassxc", "1password":
		return true
	}
	return false
}

func editProblem(class string, style uintptr) string {
	const (
		esPassword = 0x20
		esReadOnly = 0x800
		// ES_UPPERCASE | ES_LOWERCASE | ES_OEMCONVERT | ES_NUMBER.
		transforms = 0x8 | 0x10 | 0x400 | 0x2000
	)
	switch strings.ToLower(class) {
	case "edit", "richedit20w", "richedit50w", "richeditd2d", "richeditd2dpt":
	default:
		return "unsupported"
	}
	if style&esPassword != 0 {
		return "protected"
	}
	if style == 0 || style&(esReadOnly|transforms) != 0 {
		return "unsupported"
	}
	return ""
}
