package main

import (
	"encoding/json"
	"fmt"
	"strings"
	"testing"
)

func TestWebView2Version(t *testing.T) {
	for version, want := range map[string]bool{
		"123.0.2420.53": true, "136.0.3240.0 dev": true,
		"122.0.2400.0": false, "99.0.0.0": false, "unknown": false, "": false,
	} {
		if supportsPanel(version) != want {
			t.Errorf("unexpected WebView2 support for %q", version)
		}
	}
}

func TestWindowsHotkeys(t *testing.T) {
	for spec, want := range map[string]chord{
		"Control+Option+Space": {3, 32}, "Control+Option+D": {3, 'D'},
		"Command+F": {8, 'F'}, "Shift+Command+Slash": {12, 0xbf},
		"F1": {0, 0x70}, "Shift+F20": {4, 0x83}, "F5": {0, 0x74},
	} {
		if got, ok := parseChord(spec); !ok || got != want {
			t.Errorf("%s = %v, want %v", spec, got, want)
		}
	}
	for _, spec := range []string{"Dictation", "D", "Shift+D", "F21", "F05", "Control+Option", "Control+Control+R"} {
		if _, ok := parseChord(spec); ok {
			t.Errorf("registered invalid chord %s", spec)
		}
	}
	pair := shortcutPair{Toggle: []string{"F4", "F5"}, Dictation: []string{"F4", "Dictation", "F6"}}
	bound, status := pair.register(func(_ uintptr, key chord) bool { return key.key != 0x74 })
	if status != "limited" || len(bound) != 2 || bound[1].role != "toggle" || bound[2].role != "dictation" {
		t.Fatal("a conflict must not suppress unrelated keys or reassign a duplicate")
	}
	bound, status = (shortcutPair{Dictation: []string{"Dictation"}}).register(nil)
	if status != "off" || len(bound) != 0 {
		t.Fatal("the Apple key must not register on Windows")
	}
}

func TestPanelServiceBoundary(t *testing.T) {
	for _, test := range []struct {
		method, params string
		allowed        bool
	}{
		{"catalog", `{}`, true}, {"postProcess", `{}`, true}, {"plan", `{}`, true},
		{"glossary", `{}`, true}, {"glossaryVersion", `{}`, true},
		{"polish", `{"text":"选区","revision":0,"trigger":"manual","selection":true}`, true},
		{"polish", `{"text":"稿","revision":9007199254740991,"trigger":"auto"}`, true},
		{"transcribe", `{"audioBase64":"AA==","providerId":"local","language":"zh"}`, true},
		{"catalog", `{"window":1}`, false}, {"plan", `null`, false},
		{"glossary", `{"text":"private"}`, false}, {"glossaryVersion", `{"workspaceId":"private"}`, false},
		{"polish", `{"text":"选区","revision":0,"trigger":"manual","draft":"private"}`, false},
		{"polish", `{"text":"稿","revision":0,"trigger":"manual","selection":{"target":"private"}}`, false},
		{"polish", `{"text":"稿","revision":9007199254740992,"trigger":"auto"}`, false},
		{"polish", `{"text":"稿","revision":1,"trigger":"other"}`, false},
		{"transcribe", `{"audioBase64":"AA==","providerId":"local","target":"private"}`, false},
		{"transcribe", `{"audioBase64":"AA==","providerId":"local","language":{"target":"private"}}`, false},
		{"insert", `{"text":"private"}`, false}, {"copy", `{"text":"private"}`, false},
		{"cancel", `{}`, false}, {"execute", `{}`, false},
	} {
		cmd := panelCommand{1, test.method, json.RawMessage(test.params)}
		if (cmd.servicePacket() != nil) != test.allowed {
			t.Errorf("incorrect service boundary for %s (allowed=%v)", test.method, test.allowed)
		}
	}
}

func TestPipeLimits(t *testing.T) {
	// A two-minute recording is larger than the default pipe scanner buffer.
	request := func(n int) []byte {
		params := fmt.Sprintf(`{"audioBase64":"%s","providerId":"local","language":"zh"}`, strings.Repeat("A", n))
		return (panelCommand{1, "transcribe", json.RawMessage(params)}).servicePacket()
	}
	if request(5<<20) == nil || request(maxRequest) != nil {
		t.Fatal("wrong recording limit")
	}
	source := fmt.Sprintf("{\"id\":1,\"value\":\"%s\"}\n{\"id\":2,\"value\":\"%s\"}\n{}\n", strings.Repeat("x", 70000), strings.Repeat("x", maxResponse))
	var seen []int64
	receiveHost(strings.NewReader(source), func(p hostPacket) { seen = append(seen, p.ID) })
	if len(seen) != 1 || seen[0] != 1 {
		t.Fatal("the pipe must stop at an oversized host response")
	}
}

func TestPanelServiceCancellation(t *testing.T) {
	var sent, settled []string
	s := services{
		pending: make(map[int64]bool),
		write:   func(data []byte) { sent = append(sent, string(data)) },
		reply: func(id int64, value any, problem string) {
			settled = append(settled, fmt.Sprintf("%d:%s", id, problem))
		},
	}
	for i := int64(1); i <= 9; i++ {
		s.request(panelCommand{i, "catalog", json.RawMessage(`{}`)})
	}
	s.request(panelCommand{1, "plan", json.RawMessage(`{}`)})
	s.cancel(1)
	s.cancel(1)
	s.resolve(hostPacket{ID: 1, Value: json.RawMessage(`true`)})
	s.resolve(hostPacket{ID: 2, Value: json.RawMessage(`null`)})
	s.resolve(hostPacket{ID: 3, Error: true})
	if len(sent) != 9 || sent[8] != `{"id":1,"method":"cancel"}` || len(s.pending) != 5 ||
		strings.Join(settled, " ") != "9:unavailable 1:cancelled 2: 3:unavailable" {
		t.Fatalf("duplicate, late or dropped reply: sent=%d settled=%v", len(sent), settled)
	}
}
