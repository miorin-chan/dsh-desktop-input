package main

import (
	"encoding/base64"
	"encoding/binary"
	"math"
	"time"
)

const (
	audioRate  = 16_000
	meterBytes = audioRate / 20 * 2 // 50 ms of mono PCM16
	wavHeader  = 44
)

type audioPCM struct {
	wav   []byte
	level func(float64)
}

func newAudioPCM(seconds float64, level func(float64)) *audioPCM {
	return &audioPCM{wav: make([]byte, wavHeader, wavHeader+int(seconds*audioRate)*2), level: level}
}

func (p *audioPCM) full() bool { return len(p.wav) == cap(p.wav) }

func (p *audioPCM) append(data []byte) {
	// Revisit only the last partial meter interval when the driver splits it.
	start := len(p.wav) - (len(p.wav)-wavHeader)%meterBytes
	n := min(len(data), cap(p.wav)-len(p.wav))
	p.wav = append(p.wav, data[:n]...)
	for p.level != nil && start+meterBytes <= len(p.wav) {
		var sum float64
		for end := start + meterBytes; start < end; start += 2 {
			sample := float64(int16(binary.LittleEndian.Uint16(p.wav[start:]))) / 32768
			sum += sample * sample
		}
		p.level(math.Sqrt(sum / (meterBytes / 2)))
	}
}

func (p *audioPCM) encode() (string, string) {
	if len(p.wav) == wavHeader {
		return "", "empty"
	}
	w := p.wav
	copy(w, "RIFF")
	binary.LittleEndian.PutUint32(w[4:], uint32(len(w)-8))
	copy(w[8:], "WAVEfmt ")
	binary.LittleEndian.PutUint32(w[16:], 16)
	binary.LittleEndian.PutUint16(w[20:], 1) // PCM
	binary.LittleEndian.PutUint16(w[22:], 1) // mono
	binary.LittleEndian.PutUint32(w[24:], audioRate)
	binary.LittleEndian.PutUint32(w[28:], audioRate*2)
	binary.LittleEndian.PutUint16(w[32:], 2)
	binary.LittleEndian.PutUint16(w[34:], 16)
	copy(w[36:], "data")
	binary.LittleEndian.PutUint32(w[40:], uint32(len(w)-wavHeader))
	return base64.StdEncoding.EncodeToString(w), ""
}

type audioDevice interface {
	access() string
	open() string
	poll(*audioPCM) bool
	close(final *audioPCM) bool // nil discards even the last partially filled buffer
}

// Only the UI thread changes current. Once started, one worker owns the device
// until it has released all buffers. Callbacks post a token-tagged UI message.
type microphone struct {
	device  audioDevice
	current *audioRecording
}

type audioRecording struct {
	pcm    *audioPCM
	save   chan bool
	done   chan struct{}
	failed bool
}

func (m *microphone) access() string { return m.device.access() }

func (m *microphone) start(duration float64, level func(float64), interrupted func()) string {
	if m.current != nil || !(duration >= 1 && duration <= 120) {
		return "unavailable"
	}
	switch m.access() {
	case "denied":
		return "permission"
	case "unavailable":
		return "deviceMissing"
	}
	r := &audioRecording{pcm: newAudioPCM(duration, level), save: make(chan bool, 1), done: make(chan struct{})}
	if code := m.device.open(); code != "" {
		return code
	}
	m.current = r
	go r.capture(m.device, time.Now().Add(time.Duration(duration*float64(time.Second))), interrupted)
	return ""
}

func (r *audioRecording) capture(device audioDevice, deadline time.Time, interrupted func()) {
	defer close(r.done)
	tick := time.NewTicker(20 * time.Millisecond)
	defer tick.Stop()
	limit := time.NewTimer(time.Until(deadline))
	defer limit.Stop()
	lastData := time.Now()
	save := true
record:
	for !r.pcm.full() {
		select {
		case save = <-r.save:
			break record
		case <-limit.C:
			break record // release the device even when the editor's timer stalls
		case now := <-tick.C:
			before := len(r.pcm.wav)
			if !device.poll(r.pcm) || now.Sub(lastData) >= 2*time.Second {
				r.failed = true
				break record
			}
			if len(r.pcm.wav) != before {
				lastData = now
			}
		}
	}
	r.pcm.level = nil
	var final *audioPCM
	if save && !r.failed {
		final = r.pcm
	}
	if !device.close(final) {
		r.failed = true
	}
	if r.failed {
		clear(r.pcm.wav)
		if save && interrupted != nil {
			interrupted()
		}
	}
}

func (m *microphone) finish(save bool) *audioRecording {
	r := m.current
	if r != nil {
		m.current = nil
		r.save <- save // buffered: the worker may already have stopped at its limit
		<-r.done
	}
	return r
}

func (m *microphone) stop() (string, string) {
	r := m.finish(true)
	if r == nil {
		return "", "cancelled"
	}
	if r.failed {
		return "", "interrupted"
	}
	defer clear(r.pcm.wav)
	return r.pcm.encode()
}

func (m *microphone) discard() {
	if r := m.finish(false); r != nil {
		clear(r.pcm.wav) // also discard a recording already stopped by the cap
	}
}
