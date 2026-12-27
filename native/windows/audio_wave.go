package main

import "sync/atomic"

type waveHeader struct { // WAVEHDR
	data           uintptr
	size, recorded uint32
	user           uintptr
	flags, loops   uint32
	next, reserved uintptr
}

type waveBuffer struct {
	header waveHeader
	data   [meterBytes]byte
}

type waveQueue struct {
	buffers [6]waveBuffer
	next    int
}

// A running device returns full buffers in submission order. After reset
// all six must be back, including any partial tail and unused buffers.
func (q *waveQueue) drain(pcm *audioPCM, requeue func(*waveHeader) bool) bool {
	const done = 1 // WHDR_DONE publishes dwBytesRecorded and the samples
	for range q.buffers {
		b := &q.buffers[q.next]
		if atomic.LoadUint32(&b.header.flags)&done == 0 {
			return requeue != nil
		}
		n := int(b.header.recorded)
		if n > len(b.data) || n%2 != 0 || requeue != nil && n != len(b.data) {
			return false
		}
		pcm.append(b.data[:n])
		if requeue != nil {
			b.header.recorded = 0
			if !requeue(&b.header) {
				return false
			}
		}
		q.next = (q.next + 1) % len(q.buffers)
	}
	return true
}
