package main

import (
	"sync/atomic"
	"syscall"
	"time"
	"unsafe"
)

type waveFormat struct { // WAVEFORMATEX
	format, channels        uint16
	rate, bytesPerSecond    uint32
	blockAlign, bits, extra uint16
}

// WinMM retains the pointers until waveInReset + waveInUnprepareHeader.
// Use static storage: even a broken driver failing reset cannot outlive it.
var audioHardware struct {
	busy, quarantined atomic.Bool
	queue             waveQueue
}

type waveInput struct {
	numDevices, openDevice, prepare, queue *syscall.LazyProc
	start, reset, unprepare, closeDevice   *syscall.LazyProc

	handle      uintptr
	prepared    int
	checkAccess time.Time
}

func newMicrophone() *microphone {
	d := &waveInput{}
	m := &microphone{device: d}
	// Load only the system WinMM. Missing multimedia components must not
	// prevent a text-only panel on stripped-down Windows installations.
	var path [syscall.MAX_PATH]uint16
	length, _, _ := syscall.NewLazyDLL("kernel32.dll").NewProc("GetSystemDirectoryW").Call(
		uintptr(unsafe.Pointer(&path[0])), uintptr(len(path)))
	if length == 0 || length >= uintptr(len(path)) {
		return m
	}
	dll := syscall.NewLazyDLL(syscall.UTF16ToString(path[:length]) + `\winmm.dll`)
	d.numDevices = dll.NewProc("waveInGetNumDevs")
	d.openDevice = dll.NewProc("waveInOpen")
	d.prepare = dll.NewProc("waveInPrepareHeader")
	d.queue = dll.NewProc("waveInAddBuffer")
	d.start = dll.NewProc("waveInStart")
	d.reset = dll.NewProc("waveInReset")
	d.unprepare = dll.NewProc("waveInUnprepareHeader")
	d.closeDevice = dll.NewProc("waveInClose")
	for _, proc := range []*syscall.LazyProc{
		d.numDevices, d.openDevice, d.prepare, d.queue, d.start, d.reset, d.unprepare, d.closeDevice,
	} {
		if proc.Find() != nil {
			d.numDevices = nil
			break
		}
	}
	return m
}

// Desktop apps share a single microphone privacy switch. Read only global
// settings, never the list of apps or their usage history.
func microphoneConsent(root syscall.Handle, suffix string) string {
	const store = `SOFTWARE\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore\microphone`
	path, _ := syscall.UTF16PtrFromString(store + suffix)
	var key syscall.Handle
	if syscall.RegOpenKeyEx(root, path, 0, syscall.KEY_QUERY_VALUE, &key) != nil {
		return ""
	}
	defer syscall.RegCloseKey(key)
	name, _ := syscall.UTF16PtrFromString("Value")
	var value [16]uint16
	size := uint32(unsafe.Sizeof(value))
	var kind uint32
	if syscall.RegQueryValueEx(key, name, nil, &kind, (*byte)(unsafe.Pointer(&value[0])), &size) != nil || kind != syscall.REG_SZ {
		return ""
	}
	return syscall.UTF16ToString(value[:])
}

func (d *waveInput) access() string {
	if d.numDevices == nil || audioHardware.quarantined.Load() {
		return "unavailable"
	}
	system := microphoneConsent(syscall.HKEY_LOCAL_MACHINE, "")
	desktop := microphoneConsent(syscall.HKEY_CURRENT_USER, `\NonPackaged`)
	if system == "Deny" || desktop == "Deny" {
		return "denied"
	}
	if count, _, _ := d.numDevices.Call(); count == 0 {
		return "unavailable"
	}
	if desktop == "Allow" || system == "Allow" && desktop == "" {
		return "granted"
	}
	return "prompt"
}

func (d *waveInput) open() string {
	if d.numDevices == nil || !audioHardware.busy.CompareAndSwap(false, true) {
		return "unavailable"
	}
	const waveMapper = 0xffffffff
	format := waveFormat{format: 1, channels: 1, rate: audioRate, bytesPerSecond: audioRate * 2, blockAlign: 2, bits: 16}
	code, _, _ := d.openDevice.Call(uintptr(unsafe.Pointer(&d.handle)), waveMapper, uintptr(unsafe.Pointer(&format)), 0, 0, 0)
	if code != 0 {
		audioHardware.busy.Store(false)
		if d.access() == "denied" {
			return "permission"
		}
		if code == 2 || code == 6 { // MMSYSERR_BADDEVICEID / MMSYSERR_NODRIVER
			return "deviceMissing"
		}
		return "unavailable"
	}
	d.prepared = 0
	for i := range audioHardware.queue.buffers {
		b := &audioHardware.queue.buffers[i]
		b.header = waveHeader{data: uintptr(unsafe.Pointer(&b.data[0])), size: uint32(len(b.data))}
		if !d.bufferCall(d.prepare, &b.header) {
			d.close(nil)
			return "unavailable"
		}
		d.prepared++
		if !d.bufferCall(d.queue, &b.header) {
			d.close(nil)
			return "unavailable"
		}
	}
	if code, _, _ = d.start.Call(d.handle); code != 0 {
		d.close(nil)
		return "unavailable"
	}
	d.checkAccess = time.Now().Add(time.Second)
	return ""
}

func (d *waveInput) bufferCall(proc *syscall.LazyProc, h *waveHeader) bool {
	code, _, _ := proc.Call(d.handle, uintptr(unsafe.Pointer(h)), unsafe.Sizeof(*h))
	return code == 0
}

func (d *waveInput) poll(pcm *audioPCM) bool {
	if now := time.Now(); !now.Before(d.checkAccess) {
		d.checkAccess = now.Add(time.Second)
		if status := d.access(); status == "denied" || status == "unavailable" {
			return false
		}
	}
	return audioHardware.queue.drain(pcm, func(h *waveHeader) bool { return d.bufferCall(d.queue, h) })
}

func (d *waveInput) close(final *audioPCM) bool {
	code, _, _ := d.reset.Call(d.handle)
	ok := code == 0
	if ok && final != nil {
		status := d.access()
		ok = status != "denied" && status != "unavailable" && audioHardware.queue.drain(final, nil)
	}
	for i := 0; i < d.prepared; i++ {
		if !d.bufferCall(d.unprepare, &audioHardware.queue.buffers[i].header) {
			ok = false
		}
	}
	if code, _, _ = d.closeDevice.Call(d.handle); code != 0 {
		audioHardware.quarantined.Store(true)
		return false // keep static buffers quarantined if still owned by a driver
	}
	audioHardware.queue = waveQueue{}
	audioHardware.busy.Store(false)
	return ok
}
