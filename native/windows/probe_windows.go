package main

import (
	"errors"
	"fmt"
	"os"
	"os/exec"
	"syscall"
	"time"
	"unsafe"
)

var (
	user32      = syscall.NewLazyDLL("user32.dll")
	threadInfo  = user32.NewProc("GetGUIThreadInfo")
	windowOwner = user32.NewProc("GetWindowThreadProcessId")
	sendTimeout = user32.NewProc("SendMessageTimeoutW")
)

const (
	wmGetText    = 0x000D
	emGetSel     = 0x00B0
	emSetSel     = 0x00B1
	emReplaceSel = 0x00C2
)

// These handles come only from the child we started, never from command line
// arguments, the foreground app, or a search by window title.
type windowsFixture struct {
	pid                   uint32
	window, first, second uintptr
}

func (f windowsFixture) owns(hwnd uintptr) bool {
	var pid uint32
	thread, _, _ := windowOwner.Call(hwnd, uintptr(unsafe.Pointer(&pid)))
	return thread != 0 && pid == f.pid
}

//go:uintptrescapes
func (f windowsFixture) send(field, msg, w, l uintptr) (uintptr, error) {
	if (field != f.first && field != f.second) || !f.owns(field) {
		return 0, errChanged
	}
	var result uintptr
	// SMTO_ABORTIFHUNG | SMTO_ERRORONEXIT. Never retry an ambiguous write.
	ok, _, err := sendTimeout.Call(field, msg, w, l, 0x22, 1000, uintptr(unsafe.Pointer(&result)))
	if ok == 0 {
		return 0, fmt.Errorf("message %#x failed: %w", msg, err)
	}
	return result, nil
}

func (f windowsFixture) activeField() (uintptr, error) {
	// GUITHREADINFO for the foreground thread, not the console thread.
	var info struct {
		size, flags                                        uint32
		active, focus, capture, menuOwner, moveSize, caret uintptr
		rect                                               [4]int32
	}
	info.size = uint32(unsafe.Sizeof(info))
	ok, _, err := threadInfo.Call(0, uintptr(unsafe.Pointer(&info)))
	if ok == 0 {
		return 0, fmt.Errorf("GetGUIThreadInfo: %w", err)
	}
	if info.active != f.window || !f.owns(info.active) || (info.focus != f.first && info.focus != f.second) {
		return 0, errChanged
	}
	return info.focus, nil
}

func (f windowsFixture) selected(field uintptr) (selection, error) {
	packed, err := f.send(field, emGetSel, 0, 0)
	if err != nil {
		return selection{}, err
	}
	// The fixture is short enough for the packed EM_GETSEL return value.
	if uint32(packed) == 0xffffffff {
		return selection{}, errors.New("selection out of range")
	}
	return selection{int(uint16(packed)), int(uint16(packed >> 16))}, nil
}

func (f windowsFixture) focused() (target, error) {
	field, err := f.activeField()
	if err != nil {
		return target{}, err
	}
	s, err := f.selected(field)
	if err != nil {
		return target{}, err
	}
	return target{f.window, field, s}, nil
}

func (f windowsFixture) replaceSample(field uintptr) error {
	text, err := syscall.UTF16PtrFromString(sample)
	if err != nil {
		return err
	}
	current, err := f.activeField()
	if err != nil {
		return err
	}
	if current != field {
		return errChanged
	}
	// Only the original EDIT receives the string. No keyboard or clipboard path.
	_, err = f.send(field, emReplaceSel, 1, uintptr(unsafe.Pointer(text)))
	return err
}

func (f windowsFixture) reset(s selection) error {
	for _, field := range []uintptr{f.first, f.second} {
		if _, err := f.send(field, wmReset, 0, 0); err != nil {
			return err
		}
		if _, err := f.send(field, emSetSel, uintptr(s.start), uintptr(s.end)); err != nil {
			return err
		}
	}
	return f.focus(f.first)
}

func (f windowsFixture) focus(field uintptr) error {
	if _, err := f.send(field, wmFocus, 0, 0); err != nil {
		return err
	}
	active, err := f.activeField()
	if err != nil || active != field {
		return errors.New("test window must have foreground focus")
	}
	return nil
}

func (f windowsFixture) focusOther() error { return f.focus(f.second) }
func (f windowsFixture) moveCaret() error {
	_, err := f.send(f.first, emSetSel, 1, 1)
	return err
}

func (f windowsFixture) observe() (observation, error) {
	var result observation
	for i, field := range []uintptr{f.first, f.second} {
		var text [64]uint16
		if _, err := f.send(field, wmGetText, uintptr(len(text)), uintptr(unsafe.Pointer(&text[0]))); err != nil {
			return observation{}, err
		}
		if i == 0 {
			result.first = syscall.UTF16ToString(text[:])
		} else {
			result.second = syscall.UTF16ToString(text[:])
		}
		counts, err := f.send(field, wmCounts, 0, 0)
		if err != nil {
			return observation{}, err
		}
		result.writes += int(counts & 0xffff)
		result.sendKeys += int(counts >> 16)
	}
	caret, err := f.selected(f.first)
	result.caret = caret
	return result, err
}

func run() error {
	path, err := os.Executable()
	if err != nil {
		return err
	}
	cmd := exec.Command(path, "--fixture")
	cmd.Stderr = os.Stderr
	pipe, err := cmd.StdoutPipe()
	if err != nil {
		return err
	}
	if err := cmd.Start(); err != nil {
		return err
	}
	f := windowsFixture{pid: uint32(cmd.Process.Pid)}
	defer func() {
		if _, err := f.send(f.first, wmFinish, 0, 0); err != nil {
			_ = cmd.Process.Kill()
		}
		_ = cmd.Wait()
	}()
	if _, err := fmt.Fscan(pipe, &f.window, &f.first, &f.second); err != nil {
		return fmt.Errorf("fixture startup: %w", err)
	}
	// Windows may deny foreground activation when launched from a terminal.
	// Wait only before capture. A lost target during confirmation must fail.
	foreground := user32.NewProc("GetForegroundWindow")
	if active, _, _ := foreground.Call(); active != f.window {
		fmt.Fprintln(os.Stderr, "Click the test window within 8 seconds.")
		deadline := time.Now().Add(8 * time.Second)
		for active != f.window {
			if !f.owns(f.window) || time.Now().After(deadline) {
				return errors.New("test window not activated")
			}
			time.Sleep(50 * time.Millisecond)
			active, _, _ = foreground.Call()
		}
	}
	return exercise(f, os.Stdout)
}

func main() {
	var err error
	if len(os.Args) == 2 && os.Args[1] == "--fixture" {
		err = serve()
	} else {
		err = run()
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, "FAIL", err)
		os.Exit(1)
	}
}
