package main

import (
	"runtime"
	"strings"
	"sync/atomic"
	"syscall"
	"time"
	"unicode"
	"unicode/utf8"
	"unsafe"

	"golang.org/x/sys/windows"
)

var (
	createInstance = windows.NewLazySystemDLL("ole32.dll").NewProc("CoCreateInstance")
	oleAut         = windows.NewLazySystemDLL("oleaut32.dll")
	freeBSTR       = oleAut.NewProc("SysFreeString")
	allocBSTR      = oleAut.NewProc("SysAllocString")
	clearVariant   = oleAut.NewProc("VariantClear")
)

// UIAutomationClient.h, CUIAutomation8 and IUIAutomation2.
func newAutomation() *comObject {
	class, _ := windows.GUIDFromString("{e22ad333-b25f-460c-83d0-0581107395c9}")
	iid, _ := windows.GUIDFromString("{34723aff-0c9d-49d0-9896-7ab52df8cd8a}")
	var client *comObject
	hr, _, _ := createInstance.Call(uintptr(unsafe.Pointer(&class)), 0, 1, uintptr(unsafe.Pointer(&iid)), uintptr(unsafe.Pointer(&client)))
	if int32(hr) < 0 || client == nil {
		return nil
	}
	client.call(61, 300) // put_ConnectionTimeout
	client.call(63, 300) // put_TransactionTimeout
	return client
}

//go:uintptrescapes
func (o *comObject) object(slot int, args ...uintptr) *comObject {
	var result *comObject
	if !o.call(slot, append(args, uintptr(unsafe.Pointer(&result)))...) {
		return nil
	}
	return result
}

//go:uintptrescapes
func (o *comObject) number(slot int, args ...uintptr) int32 {
	var result int32
	if !o.call(slot, append(args, uintptr(unsafe.Pointer(&result)))...) {
		return -1 << 31
	}
	return result
}

func (o *comObject) bstr(slot int) string {
	var data *uint16
	if !o.call(slot, uintptr(unsafe.Pointer(&data))) || data == nil {
		return ""
	}
	defer freeBSTR.Call(uintptr(unsafe.Pointer(data)))
	return windows.UTF16PtrToString(data)
}

func (o *comObject) pattern(id uintptr, guid string) *comObject {
	iid, _ := windows.GUIDFromString(guid)
	return o.object(14, id, uintptr(unsafe.Pointer(&iid))) // GetCurrentPatternAs
}

type automationField struct{ element, selected *comObject }

func (f *automationField) release() {
	f.selected.release()
	f.element.release()
}

// GetSelection returns one degenerate range for a caret. UIA ranges and
// runtime identities are local to this worker. Never query Name or Value.
func focusedField(client *comObject, pid uint32) (*automationField, string) {
	e := client.object(8) // GetFocusedElement
	if e == nil {
		return nil, "unsupported"
	}
	defer e.release()
	if uint32(e.number(20)) != pid || e.number(26) != 1 || e.number(28) != 1 {
		return nil, "unsupported"
	}
	if e.number(35) != 0 { // CurrentIsPassword
		return nil, "protected"
	}
	kind := e.number(21)
	chrome := e.bstr(40) == "Chrome"
	// Chromium exposes a bare contenteditable as Group instead of Edit.
	if kind != 50004 && !(chrome && kind == 50026) {
		return nil, "unsupported"
	}
	for _, slot := range []int{29, 30} { // AutomationId and ClassName
		id := strings.ToLower(e.bstr(slot))
		if strings.Contains(id, "terminal") || strings.Contains(id, "xterm") || strings.Contains(id, "term-input") {
			return nil, "protected"
		}
	}
	value := e.pattern(10002, "{a94cd8b1-0844-4cd6-9d2d-640537ab39e9}")
	if value != nil {
		defer value.release()
		if value.number(5) != 0 { // CurrentIsReadOnly
			return nil, "unsupported"
		}
	} else if !chrome {
		return nil, "unsupported"
	}
	text := e.pattern(10014, "{32eba289-3583-42c9-9c59-3b6d9a1e9b6a}")
	if text == nil {
		return nil, "unsupported"
	}
	defer text.release()
	ranges := text.object(5) // GetSelection
	if ranges == nil {
		return nil, "unsupported"
	}
	defer ranges.release()
	if ranges.number(3) != 1 {
		return nil, "unsupported"
	}
	r := ranges.object(4, 0)
	if r == nil {
		return nil, "unsupported"
	}
	defer r.release()
	// UIA_IsReadOnlyAttributeId must explicitly say the selection is writable.
	// Reject mixed, missing or unsupported attributes even with ValuePattern.
	var v [3]uint64 // x64 VARIANT
	defer clearVariant.Call(uintptr(unsafe.Pointer(&v)))
	if !r.call(9, 40015, uintptr(unsafe.Pointer(&v))) || uint16(v[0]) != 11 || uint16(v[1]) != 0 {
		return nil, "unsupported"
	}
	e.call(1)
	r.call(1)
	return &automationField{e, r}, ""
}

type automationTarget struct {
	editIdentity
	fieldPID, fieldThread uint32
	fieldCreated          uint64
	request               chan string
	result                chan string
	used                  atomic.Bool
}

func (t *automationTarget) singleLine() bool { return true }

func (t *automationTarget) release() {
	if !t.used.Swap(true) {
		close(t.request)
	}
}

func (t *automationTarget) insert(text string) string {
	if t.used.Swap(true) {
		return "changed"
	}
	t.request <- text
	return <-t.result
}

func (t *automationTarget) focused() bool {
	window, field := editFocus()
	pid, thread := editOwner(field)
	root, _, _ := editAncestor.Call(field, 2)
	return window == t.window && field == t.field && root == window && pid == t.fieldPID && thread == t.fieldThread
}

func bindAutomation(owner editIdentity) (destination, string) {
	pid, thread := editOwner(owner.field)
	name, created := editProcess(pid)
	if name == "" || created == 0 || pid == uint32(syscall.Getpid()) || thread == 0 {
		return nil, "unsupported"
	}
	if protectedApp(name, editClass(owner.field)) {
		return nil, "protected"
	}
	t := &automationTarget{
		editIdentity: owner, fieldPID: pid, fieldThread: thread, fieldCreated: created,
		request: make(chan string), result: make(chan string),
	}
	go t.run()
	if problem := <-t.result; problem != "" {
		return nil, problem
	}
	return t, ""
}

// WebView2 uses a separate process for the focused child HWND. Keep both
// identities and all UIA calls on a windowless MTA, away from the panel STA.
func (t *automationTarget) run() {
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	if err := windows.CoInitializeEx(0, windows.COINIT_MULTITHREADED); err != nil && err != syscall.Errno(1) {
		t.result <- "unsupported"
		return
	}
	defer windows.CoUninitialize()
	client := newAutomation()
	if client == nil {
		t.result <- "unsupported"
		return
	}
	defer client.release()
	original, problem := t.capture(client)
	t.result <- problem
	if original == nil {
		return
	}
	defer original.release()
	if text, ok := <-t.request; ok {
		t.result <- t.confirm(client, original, text)
	}
}

func (t *automationTarget) capture(client *comObject) (*automationField, string) {
	// The first request can wake Chromium's accessibility tree.
	deadline := time.Now().Add(300 * time.Millisecond)
	for t.focused() {
		f, problem := focusedField(client, t.fieldPID)
		if f != nil && !t.focused() {
			f.release()
			return nil, "unsupported"
		}
		if f != nil || problem == "protected" || time.Now().After(deadline) {
			return f, problem
		}
		time.Sleep(20 * time.Millisecond)
	}
	return nil, "unsupported"
}

func (t *automationTarget) confirm(client *comObject, original *automationField, text string) string {
	if !utf8.ValidString(text) || strings.TrimSpace(text) == "" || strings.IndexFunc(text, func(c rune) bool {
		return unicode.IsControl(c) || c == '\u2028' || c == '\u2029'
	}) >= 0 {
		return "manual"
	}
	units, err := syscall.UTF16FromString(text)
	if err != nil || len(units) > 32768 {
		return "manual"
	}
	// WM_NULL synchronizes with the top-level window, not an embedded
	// browser's input thread. Wait only while focus is still on the host.
	// Any different child or foreground window invalidates this request.
	deadline := time.Now().Add(300 * time.Millisecond)
	for {
		window, field := editFocus()
		if window != t.window {
			return "changed"
		}
		if field == t.field {
			break
		}
		if (field != 0 && field != window) || time.Now().After(deadline) {
			return "changed"
		}
		time.Sleep(15 * time.Millisecond)
	}
	current, _ := t.capture(client)
	if current == nil {
		return "changed"
	}
	defer func() { current.release() }()
	_, created := editProcess(t.fieldPID)
	if created != t.fieldCreated || !t.ownsWindow() || !original.matches(client, current.element) || original.compareSelection(current) != 1 {
		return "changed"
	}
	// A browser can keep the same HWND when script moves focus on input.
	// Wait for each edit in the original UIA element before posting more.
	post := func(u uint16) bool {
		if !t.focused() {
			return false
		}
		ok, _, _ := postWindow.Call(t.field, 0x0102, uintptr(u), 1)
		return ok != 0
	}
	observe := func(final bool) characterProgress {
		if !t.focused() {
			return interrupted
		}
		f, _ := focusedField(client, t.fieldPID)
		if f == nil {
			return interrupted
		}
		if !original.matches(client, f.element) {
			f.release()
			return interrupted
		}
		switch current.compareSelection(f) {
		case 1:
			f.release()
			return awaitingCaret
		case 0:
			current.release()
			current = f
		default:
			f.release()
			return interrupted
		}
		if !f.collapsed() || (final && !f.endsWith(units, utf8.RuneCountInString(text))) || !t.focused() {
			return interrupted
		}
		// Focus may have changed while UIA was resolving the selection.
		focused := client.object(8) // GetFocusedElement
		if focused == nil {
			return interrupted
		}
		defer focused.release()
		if !original.matches(client, focused) {
			return interrupted
		}
		return advanced
	}
	if sendCharacters(text, post, observe) {
		return "inserted"
	}
	return "uncertain"
}

func (f *automationField) matches(client, element *comObject) bool {
	return client.number(3, uintptr(unsafe.Pointer(f.element)), uintptr(unsafe.Pointer(element))) == 1
}

func (f *automationField) compareSelection(other *automationField) int32 {
	return f.selected.number(4, uintptr(unsafe.Pointer(other.selected))) // Compare
}

func (f *automationField) collapsed() bool {
	return f.selected.number(5, 0, uintptr(unsafe.Pointer(f.selected)), 1) == 0
}

// Match only the submitted passage immediately before a collapsed caret.
// FindText runs in the provider without returning surrounding text.
func (f *automationField) endsWith(units []uint16, chars int) bool {
	r := f.selected
	moved := r.number(14, 0, 0, uintptr(-chars))
	if moved >= 0 || moved < -int32(chars) {
		return false
	}
	b, _, _ := allocBSTR.Call(uintptr(unsafe.Pointer(&units[0])))
	if b == 0 {
		return false
	}
	defer freeBSTR.Call(b)
	match := r.object(8, b, 1, 0)
	if match == nil {
		return false
	}
	defer match.release()
	// A provider can count a combining sequence as one character. Match the
	// end directly when moving by rune count includes extra leading text.
	if r.number(5, 1, uintptr(unsafe.Pointer(match)), 1) == 0 {
		return true
	}
	// At the end of a contenteditable Chromium places the caret after
	// the final text node, while FindText ends inside that node. The
	// search range is already bounded by the caret and the draft length.
	return moved == -int32(chars) && r.number(5, 0, uintptr(unsafe.Pointer(match)), 0) == 0
}
