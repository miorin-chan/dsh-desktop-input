package main

import (
	"bytes"
	"encoding/base64"
	"math"
	"testing"
	"time"
)

type testMic struct {
	status, openError  string
	block, tail        []byte
	broken, resetError bool
	opens, closes      int
	saved              bool
}

func (d *testMic) access() string { return d.status }
func (d *testMic) open() string   { d.opens++; return d.openError }
func (d *testMic) poll(p *audioPCM) bool {
	p.append(d.block)
	d.block = nil
	return !d.broken
}
func (d *testMic) close(p *audioPCM) bool {
	d.closes++
	d.saved = p != nil
	if p != nil {
		p.append(d.tail)
	}
	return !d.resetError
}

func waitForAudio(t *testing.T, signal <-chan struct{}) {
	t.Helper()
	select {
	case <-signal:
	case <-time.After(3 * time.Second):
		t.Fatal("audio worker did not respond")
	}
}

func TestAudioStartGuards(t *testing.T) {
	for _, c := range []struct {
		seconds      float64
		access, code string
	}{
		{0.99, "granted", "unavailable"}, {121, "granted", "unavailable"},
		{math.NaN(), "granted", "unavailable"}, {1, "denied", "permission"},
		{120, "unavailable", "deviceMissing"},
	} {
		d := &testMic{status: c.access}
		m := &microphone{device: d}
		if code := m.start(c.seconds, nil, nil); code != c.code || d.opens != 0 || m.current != nil {
			t.Fatalf("invalid start %v: %q, opens=%d", c, code, d.opens)
		}
	}
}

func TestAudioStopFlushesTailOnce(t *testing.T) {
	d := &testMic{status: "prompt", openError: "permission"}
	m := &microphone{device: d}
	if m.start(2, nil, nil) != "permission" || m.current != nil {
		t.Fatal("device denial left a live recording")
	}
	d.openError = ""
	if m.start(2, nil, nil) != "" || m.start(2, nil, nil) != "unavailable" || d.opens != 2 {
		t.Fatal("retry should open one device only")
	}
	if audio, code := m.stop(); audio != "" || code != "empty" {
		t.Fatal("empty audio must not be encoded")
	}
	d.tail = []byte{0, 128, 0, 0, 255, 127}
	if code := m.start(120, nil, nil); code != "" {
		t.Fatal(code)
	}
	// Canonical @miorin/dsh-voice-dictation encodeWave([-1, 0, 1]).
	const expected = "UklGRioAAABXQVZFZm10IBAAAAABAAEAgD4AAAB9AAACABAAZGF0YQYAAAAAgAAA/38="
	if audio, code := m.stop(); code != "" || audio != expected || !d.saved {
		t.Fatal("last partial buffer must use the Host's exact WAV format")
	}
	if audio, code := m.stop(); code != "cancelled" || audio != "" || d.closes != 2 {
		t.Fatal("stop replayed old audio")
	}
}

func TestAudioCapAndMeter(t *testing.T) {
	d := &testMic{status: "granted", block: bytes.Repeat([]byte{0, 128, 0, 0}, 16_000), tail: []byte{1, 0}}
	m := &microphone{device: d}
	var levels []float64
	if code := m.start(1.025, func(rms float64) { levels = append(levels, rms) }, nil); code != "" {
		t.Fatal(code)
	}
	waitForAudio(t, m.current.done)
	if d.closes != 1 || len(levels) != 20 || levels[0] != math.Sqrt(0.5) {
		t.Fatal("expected 20 RMS levels in one second and automatic device release")
	}
	audio, code := m.stop()
	wav, err := base64.StdEncoding.DecodeString(audio)
	if code != "" || err != nil || len(wav) != 44+32_800 || d.closes != 1 {
		t.Fatal("automatic stop lost or exceeded the fractional sample cap")
	}
}

func TestAudioDeadlineDespiteStall(t *testing.T) {
	d := &testMic{status: "granted"}
	m := &microphone{device: d}
	if code := m.start(1, nil, nil); code != "" {
		t.Fatal(code)
	}
	waitForAudio(t, m.current.done)
	if d.closes != 1 || m.current.failed {
		t.Fatal("recording left open beyond the deadline")
	}
	m.discard()
}

func TestAudioDiscardStopsAndClears(t *testing.T) {
	d := &testMic{status: "granted", block: bytes.Repeat([]byte{1}, meterBytes)}
	m := &microphone{device: d}
	level := make(chan struct{})
	if code := m.start(2, func(float64) { close(level) }, nil); code != "" {
		t.Fatal(code)
	}
	r := m.current
	waitForAudio(t, level)
	m.discard()
	m.discard()
	if audio, code := m.stop(); audio != "" || code != "cancelled" || d.saved || d.closes != 1 || bytes.Contains(r.pcm.wav, []byte{1}) {
		t.Fatal("discard must release once, ignore the tail and erase the recording")
	}
}

func TestAudioInterruptionDropsPartialCapture(t *testing.T) {
	for _, failure := range []string{"device", "reset"} {
		d := &testMic{status: "granted", block: []byte{1, 0}, tail: []byte{1, 0}, broken: failure == "device", resetError: failure == "reset"}
		m := &microphone{device: d}
		interrupts := 0
		if code := m.start(2, nil, func() { interrupts++ }); code != "" {
			t.Fatal(code)
		}
		r := m.current
		if d.broken {
			waitForAudio(t, r.done)
		}
		if audio, code := m.stop(); audio != "" || code != "interrupted" || interrupts != 1 || d.closes != 1 || bytes.Contains(r.pcm.wav, []byte{1}) {
			t.Fatalf("%s failure returned a partial clip or lost the interruption", failure)
		}
	}
}

func TestWaveQueueWrapAndFinalTail(t *testing.T) {
	var q waveQueue
	q.next = len(q.buffers) - 1
	last := &q.buffers[q.next]
	last.header = waveHeader{flags: 1, recorded: meterBytes}
	last.data[0] = 42
	p := newAudioPCM(1, nil)
	if !q.drain(p, func(h *waveHeader) bool { h.flags = 0; return h.recorded == 0 }) || q.next != 0 {
		t.Fatal("did not recycle a complete buffer before wrapping")
	}
	for i := range q.buffers {
		q.buffers[i].header.flags = 1
	}
	q.buffers[0].header.recorded = 2
	q.buffers[0].data[0] = 43
	if !q.drain(p, nil) || len(p.wav) != wavHeader+meterBytes+2 || p.wav[wavHeader] != 42 || p.wav[wavHeader+meterBytes] != 43 {
		t.Fatal("reset changed sample order or repeated old audio")
	}
}

func TestWaveQueueRejectsIncompleteReturns(t *testing.T) {
	var q waveQueue
	p := newAudioPCM(1, nil)
	if q.drain(p, nil) {
		t.Fatal("reset did not return every buffer")
	}
	for i := range q.buffers {
		q.buffers[i].header.flags = 1
	}
	for _, n := range []uint32{1, meterBytes + 2} {
		q.buffers[0].header.recorded = n
		if q.drain(p, nil) || len(p.wav) != wavHeader {
			t.Fatal("reset accepted a split sample or oversized buffer")
		}
	}
	for _, n := range []uint32{0, 1, meterBytes - 2, meterBytes + 2, meterBytes} {
		q.buffers[0].header = waveHeader{flags: 1, recorded: n}
		calls := 0
		if q.drain(p, func(*waveHeader) bool { calls++; return false }) || (calls == 1) != (n == meterBytes) {
			t.Fatalf("accepted short data or failed requeue at %d bytes", n)
		}
	}
}
