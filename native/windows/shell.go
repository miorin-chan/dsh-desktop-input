package main

import (
	"bufio"
	"encoding/json"
	"io"
	"strconv"
	"strings"
	"unicode/utf8"
)

// Match the chrome123 target of the bundled panel, including CSS light-dark().
// Get the version from the actual environment, which can differ from Edge.
func supportsPanel(version string) bool {
	major, _, ok := strings.Cut(version, ".")
	n, err := strconv.ParseUint(major, 10, 32)
	return ok && err == nil && n >= 123
}

// WebView2 carries local editor actions as well as service requests. Only
// these service shapes can cross the private pipe to DSH.
const (
	maxRequest  = 6 << 20
	maxResponse = 2 << 20
)

type panelCommand struct {
	ID     int64           `json:"id"`
	Method string          `json:"method"`
	Params json.RawMessage `json:"params"`
}

func (c panelCommand) valid() bool {
	return c.ID > 0 && c.ID < 1<<53 && len(c.Params) != 0 && c.Params[0] == '{'
}

func (c panelCommand) servicePacket() []byte {
	var fields map[string]json.RawMessage
	if !c.valid() || json.Unmarshal(c.Params, &fields) != nil {
		return nil
	}
	// RawMessage values have already been parsed. Check types without
	// allocating a second decoded copy of a multi-megabyte recording.
	isString := func(key string) bool {
		value := fields[key]
		return len(value) > 0 && value[0] == '"'
	}
	switch c.Method {
	case "catalog", "plan", "postProcess", "glossary", "glossaryVersion":
		if len(fields) != 0 {
			return nil
		}
	case "transcribe":
		if len(fields) != 3 || !isString("providerId") || !isString("language") || !isString("audioBase64") {
			return nil
		}
	case "polish":
		if selected, present := fields["selection"]; present {
			if string(selected) != "true" && string(selected) != "false" {
				return nil
			}
			delete(fields, "selection")
		}
		_, err := strconv.ParseUint(string(fields["revision"]), 10, 53)
		trigger := string(fields["trigger"])
		if len(fields) != 3 || !isString("text") || err != nil || (trigger != `"manual"` && trigger != `"auto"`) {
			return nil
		}
	default:
		return nil
	}
	data, err := json.Marshal(c)
	if err != nil || len(data) > maxRequest {
		return nil
	}
	return data
}

type hostPacket struct {
	ID    int64           `json:"id"`
	Event string          `json:"event"`
	Value json.RawMessage `json:"value"`
	Error bool            `json:"error"`
}

func receiveHost(input io.Reader, receive func(hostPacket)) {
	lines := bufio.NewScanner(input)
	lines.Buffer(nil, maxResponse+2)
	for lines.Scan() {
		var packet hostPacket
		if len(lines.Bytes()) > maxResponse || !utf8.Valid(lines.Bytes()) || json.Unmarshal(lines.Bytes(), &packet) != nil {
			return
		}
		receive(packet)
	}
}

type services struct {
	pending map[int64]bool
	write   func([]byte)
	reply   func(id int64, value any, problem string)
}

func (s *services) request(c panelCommand) {
	if s.pending[c.ID] {
		return
	}
	data := c.servicePacket()
	if data == nil || len(s.pending) >= 8 {
		s.reply(c.ID, nil, "unavailable")
		return
	}
	s.pending[c.ID] = true
	s.write(data)
}

func (s *services) resolve(packet hostPacket) {
	if !s.pending[packet.ID] {
		return
	}
	delete(s.pending, packet.ID)
	if packet.Error || packet.Value == nil {
		s.reply(packet.ID, nil, "unavailable")
	} else {
		s.reply(packet.ID, packet.Value, "")
	}
}

func (s *services) cancel(id int64) {
	if s.pending[id] {
		delete(s.pending, id)
		data, _ := json.Marshal(map[string]any{"id": id, "method": "cancel"})
		s.write(data)
		s.reply(id, nil, "cancelled")
	}
}

// Canonical key names come from src/shortcut.ts. Never turn the Apple
// Dictation key into its unrelated PC counterpart, F5.
type chord struct{ modifiers, key uintptr }

var virtualKeys = map[string]uintptr{
	"Space": 0x20, "Return": 0x0d, "Tab": 9, "Backspace": 8, "Delete": 0x2e,
	"Left": 0x25, "Up": 0x26, "Right": 0x27, "Down": 0x28,
	"Home": 0x24, "End": 0x23, "PageUp": 0x21, "PageDown": 0x22,
	"Minus": 0xbd, "Equal": 0xbb, "BracketLeft": 0xdb, "BracketRight": 0xdd,
	"Backslash": 0xdc, "Semicolon": 0xba, "Quote": 0xde, "Backquote": 0xc0,
	"Comma": 0xbc, "Period": 0xbe, "Slash": 0xbf,
}

func parseChord(spec string) (chord, bool) {
	var key chord
	for i, prefix := range []string{"Control+", "Option+", "Shift+", "Command+"} {
		if strings.HasPrefix(spec, prefix) {
			key.modifiers |= [...]uintptr{2, 1, 4, 8}[i]
			spec = strings.TrimPrefix(spec, prefix)
		}
	}
	if strings.HasPrefix(spec, "F") && len(spec) > 1 {
		n, err := strconv.Atoi(spec[1:])
		if err != nil || n < 1 || n > 20 || spec[1:] != strconv.Itoa(n) {
			return chord{}, false
		}
		key.key = uintptr(0x70 + n - 1)
		return key, true
	}
	if key.modifiers&^4 == 0 {
		return chord{}, false
	}
	if len(spec) == 1 && ((spec[0] >= 'A' && spec[0] <= 'Z') || (spec[0] >= '0' && spec[0] <= '9')) {
		key.key = uintptr(spec[0])
	} else {
		key.key = virtualKeys[spec]
	}
	return key, key.key != 0
}

type shortcutPair struct {
	Toggle    []string `json:"toggle"`
	Dictation []string `json:"dictation"`
}

type shortcut struct {
	chord
	role string
}

func (p shortcutPair) register(bind func(uintptr, chord) bool) (map[uintptr]shortcut, string) {
	active := make(map[uintptr]shortcut)
	seen := make(map[chord]bool)
	status := "off"
	for i, group := range [][]string{p.Toggle, p.Dictation} {
		for _, spec := range group {
			if spec == "Dictation" {
				continue
			}
			k, ok := parseChord(spec)
			if seen[k] {
				continue
			}
			seen[k] = true
			id := uintptr(1 + len(active))
			if !ok || id > 32 || !bind(id, k) {
				status = "limited"
				continue
			}
			active[id] = shortcut{k, [...]string{"toggle", "dictation"}[i]}
			if status == "off" {
				status = "available"
			}
		}
	}
	return active, status
}
