package main

import (
	"strings"
	"testing"
	"unicode/utf16"
)

func TestEditEligibility(t *testing.T) {
	const normal = 0x50800080 // The fixture's visible EDIT with ES_AUTOHSCROLL.
	for _, tc := range []struct {
		class string
		style uintptr
		want  string
	}{
		{"Edit", normal, ""}, {"EDIT", normal | 4, ""},
		{"Edit", normal | 0x20, "protected"}, {"Edit", normal | 0x800, "unsupported"},
		{"Edit", normal | 0x8, "unsupported"}, {"Edit", normal | 0x10, "unsupported"},
		{"Edit", normal | 0x400, "unsupported"}, {"Edit", normal | 0x2000, "unsupported"},
		{"Edit", 0, "unsupported"}, {"RichEdit50W", normal, ""},
		{"RichEdit20W", normal | 0x800, "unsupported"},
		{"RichEditD2DPT", normal | 0x20, "protected"},
		{"RichEdit20A", normal, "unsupported"}, {"CustomEdit", normal, "unsupported"},
	} {
		if got := editProblem(tc.class, tc.style); got != tc.want {
			t.Fatalf("%s style %#x: got %q, want %q", tc.class, tc.style, got, tc.want)
		}
	}
	if protectedApp("editor", "MainWindow") || !protectedApp("WindowsTerminal", "MainWindow") ||
		!protectedApp("wezterm-gui", "MainWindow") || !protectedApp("editor", "ConsoleWindowClass") {
		t.Fatal("terminal identity must be checked by image and window class")
	}
}

func mustBindEdit(t *testing.T, e editor) *editTarget {
	t.Helper()
	target, problem := bindEdit(e)
	if target == nil || problem != "" {
		t.Fatalf("capture failed: %q", problem)
	}
	return target
}

func TestDraftForEdit(t *testing.T) {
	for _, tc := range []struct {
		text, want string
		multiline  bool
	}{
		{"🌏", "甲🙂🌏乙", false},
		{"一\n二\r\n三\r四", "甲🙂一\r\n二\r\n三\r\n四乙", true},
		{"x\ny", "", false}, {"x\ry", "", false}, {"x\u2028y", "", false},
		{"x\x00y", "", true}, {"x\x1by", "", true}, {"\xff", "", true}, {" \n", "", true},
	} {
		m := &memory{}
		m.reset(selection{3, 5})
		m.focus.multiline = tc.multiline
		target := mustBindEdit(t, m)
		got := target.insert(tc.text)
		if tc.want != "" {
			if got != "inserted" || m.writes != 1 || m.first != tc.want {
				t.Fatalf("%q: unexpected result %q with %d writes", tc.text, got, m.writes)
			}
		} else if got != "manual" || target.insert(sample) != "changed" || m.writes != 0 || m.first != seed {
			t.Fatalf("%q: invalid text accepted or confirmation reusable", tc.text)
		}
	}
}

func TestEditOffsetsAndLimits(t *testing.T) {
	const pos = 65537
	for _, tc := range []struct {
		limit int
		want  string
	}{
		{pos + 2, "inserted"}, {pos + 1, "manual"},
	} {
		m := &memory{}
		m.reset(selection{pos, pos + 2})
		m.first = strings.Repeat("a", pos) + "旧文"
		m.focus.length, m.focus.limit = pos+2, tc.limit
		if got := mustBindEdit(t, m).insert("🌏"); got != tc.want {
			t.Fatalf("limit %d: got %q", tc.limit, got)
		}
		if tc.want == "manual" && m.writes != 0 {
			t.Fatal("overflowing the UTF-16 limit must not dispatch a partial edit")
		}
	}
}

func TestEditInvalidSelection(t *testing.T) {
	for _, sel := range []selection{{-1, 1}, {5, 3}, {1, 7}} {
		m := &memory{}
		m.reset(sel)
		if got, problem := bindEdit(m); got != nil || problem != "unsupported" {
			t.Fatalf("accepted invalid selection: %+v", sel)
		}
	}
}

// Rich Edit stores each CRLF as a single paragraph mark, including when
// replacing a selection containing existing paragraph marks at the limit.
type paragraphEdit struct{ memory }

func (e *paragraphEdit) replace(s editSnapshot, text []uint16) error {
	if string(utf16.Decode(text)) != "一\r\n🙂" {
		return errManual
	}
	return e.memory.replace(s, utf16.Encode([]rune("一\r🙂")))
}

func TestRichEditSelectionAcrossParagraphs(t *testing.T) {
	for _, limit := range []int{5, 6} {
		e := &paragraphEdit{}
		e.reset(selection{1, 4})
		e.first = "甲\r旧\r乙"
		e.focus.rich, e.focus.multiline = true, true
		e.focus.length, e.focus.limit = 5, limit
		result := mustBindEdit(t, e).insert("一\n🙂")
		if limit == 5 {
			if result != "manual" || e.writes != 0 {
				t.Fatal("over-limit replacement reached Rich Edit")
			}
		} else if result != "inserted" || e.first != "甲一\r🙂乙" || e.caret != (selection{5, 5}) || e.writes != 1 {
			t.Fatalf("cross-paragraph replacement at limit: %s, caret=%v, writes=%d", result, e.caret, e.writes)
		}
	}
}

func TestEditIdentityBeforeConfirmation(t *testing.T) {
	for name, change := range map[string]func(*editSnapshot){
		"window":   func(s *editSnapshot) { s.window++ },
		"process":  func(s *editSnapshot) { s.pid++ },
		"reused":   func(s *editSnapshot) { s.created++ },
		"thread":   func(s *editSnapshot) { s.thread++ },
		"length":   func(s *editSnapshot) { s.length++ },
		"modified": func(s *editSnapshot) { s.modified = true },
		"limit":    func(s *editSnapshot) { s.limit-- },
	} {
		m := &memory{}
		m.reset(selection{3, 5})
		target := mustBindEdit(t, m)
		change(&m.focus)
		if target.insert(sample) != "changed" || m.writes != 0 {
			t.Fatalf("did not reject change to %s", name)
		}
	}
}

type disturbedEdit struct {
	memory
	after func(*editSnapshot)
}

func (e *disturbedEdit) replace(s editSnapshot, text []uint16) error {
	err := e.memory.replace(s, text)
	e.after(&e.focus)
	return err
}

func TestEditUncertainAfterDispatch(t *testing.T) {
	for name, change := range map[string]func(*editSnapshot){
		"focus":  func(s *editSnapshot) { s.field++ },
		"length": func(s *editSnapshot) { s.length-- },
		"caret":  func(s *editSnapshot) { s.start-- },
	} {
		e := &disturbedEdit{after: change}
		e.reset(selection{3, 5})
		target := mustBindEdit(t, e)
		if target.insert(sample) != "uncertain" || target.insert(sample) != "changed" || e.writes != 1 {
			t.Fatalf("ambiguous %s after dispatch must stop with one write", name)
		}
	}
}
