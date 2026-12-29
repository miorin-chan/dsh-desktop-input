package main

import (
	"fmt"
	"os"
	"runtime"
	"syscall"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
)

// Private test commands carry no pointers across process boundaries.
const (
	wmReset = 0x8001 + iota
	wmFocus
	wmCounts
	wmFinish
	wmAllowForeground
)

func create(class, title string, style, parent, y uintptr) (uintptr, error) {
	c, _ := syscall.UTF16PtrFromString(class)
	t, _ := syscall.UTF16PtrFromString(title)
	width, height := uintptr(400), uintptr(140)
	if parent != 0 {
		width, height = 340, 30
	}
	hwnd, _, err := user32.NewProc("CreateWindowExW").Call(0, uintptr(unsafe.Pointer(c)), uintptr(unsafe.Pointer(t)),
		style, 16, y, width, height, parent, 0, 0, 0)
	if hwnd == 0 {
		return 0, fmt.Errorf("create %s: %w", class, err)
	}
	return hwnd, nil
}

// Instrument the receiver, including the second field, so a second write or
// a send gesture cannot be hidden by the expected final text.
func watch(field uintptr) error {
	var prior, writes, sendKeys uintptr
	forward := user32.NewProc("CallWindowProcW")
	proc := syscall.NewCallback(func(hwnd, msg, w, l uintptr) uintptr {
		switch msg {
		case wmReset:
			text, _ := syscall.UTF16PtrFromString(seed)
			user32.NewProc("SetWindowTextW").Call(hwnd, uintptr(unsafe.Pointer(text)))
			writes, sendKeys = 0, 0
			return 0
		case wmFocus:
			user32.NewProc("SetFocus").Call(hwnd)
			return 0
		case wmCounts:
			return writes | sendKeys<<16
		case wmFinish:
			user32.NewProc("PostQuitMessage").Call(0)
			return 0
		case wmAllowForeground:
			// The optional desktop test invokes the helper's tray callback
			// without generating any system keyboard or mouse input.
			ok, _, _ := user32.NewProc("AllowSetForegroundWindow").Call(w)
			return ok
		case emReplaceSel:
			writes++
		}
		if forbiddenMessage(msg, w) {
			sendKeys++
		}
		r, _, _ := forward.Call(prior, hwnd, msg, w, l)
		return r
	})
	// GWLP_WNDPROC = -4. Only subclass the two EDITs created on this thread.
	previous, _, err := user32.NewProc("SetWindowLongPtrW").Call(field, ^uintptr(3), proc)
	if previous == 0 {
		return fmt.Errorf("subclass EDIT: %w", err)
	}
	prior = previous
	return nil
}

func serve(rich bool) error {
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	class := "EDIT"
	style := uintptr(0x50800080) // child, visible, border, auto horizontal scroll
	if rich {
		if err := windows.NewLazySystemDLL("msftedit.dll").Load(); err != nil {
			return err
		}
		class = "RICHEDIT50W"
		style |= 4 // ES_MULTILINE
	}
	// Bound the lifetime even if the controller exits while this window is up.
	time.AfterFunc(15*time.Second, func() { os.Exit(1) })
	window, err := create("STATIC", "DSH Desktop Input · Windows probe", 0x00c80000, 0, 80) // caption and system menu
	if err != nil {
		return err
	}
	defer user32.NewProc("DestroyWindow").Call(window)
	var fields [2]uintptr
	for i := range fields {
		field, err := create(class, seed, style, window, uintptr(10+i*40))
		if err != nil {
			return err
		}
		if err := watch(field); err != nil {
			return err
		}
		fields[i] = field
	}
	// Like a real editor, restore the active field when our window comes
	// back to the foreground. The helper must never set another app's focus.
	var prior uintptr
	forward := user32.NewProc("CallWindowProcW")
	proc := syscall.NewCallback(func(hwnd, msg, w, l uintptr) uintptr {
		if msg == 7 { // WM_SETFOCUS
			user32.NewProc("SetFocus").Call(fields[0])
			return 0
		}
		r, _, _ := forward.Call(prior, hwnd, msg, w, l)
		return r
	})
	prior, _, _ = user32.NewProc("SetWindowLongPtrW").Call(window, ^uintptr(3), proc)
	if prior == 0 {
		return fmt.Errorf("could not attach the test window focus handler")
	}
	user32.NewProc("ShowWindow").Call(window, 5)
	user32.NewProc("SetForegroundWindow").Call(window)
	fmt.Println(window, fields[0], fields[1])
	get := user32.NewProc("GetMessageW")
	translate := user32.NewProc("TranslateMessage")
	dispatch := user32.NewProc("DispatchMessageW")
	var msg [8]uintptr // aligned storage for MSG on 64-bit Windows
	for {
		ok, _, err := get.Call(uintptr(unsafe.Pointer(&msg)), 0, 0, 0)
		if int32(ok) == -1 {
			return fmt.Errorf("GetMessage: %w", err)
		}
		if ok == 0 {
			return nil
		}
		translate.Call(uintptr(unsafe.Pointer(&msg)))
		dispatch.Call(uintptr(unsafe.Pointer(&msg)))
	}
}
