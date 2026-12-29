package main

import (
	"os"
	"path/filepath"
	"strings"
	"syscall"
	"unsafe"
)

var (
	editForeground = user32.NewProc("GetForegroundWindow")
	editAncestor   = user32.NewProc("GetAncestor")
	editUnicode    = user32.NewProc("IsWindowUnicode")
	editVisible    = user32.NewProc("IsWindowVisible")
	editEnabled    = user32.NewProc("IsWindowEnabled")
	editClassName  = user32.NewProc("GetClassNameW")
	editWindowLong = user32.NewProc("GetWindowLongPtrW")
	editImageName  = syscall.NewLazyDLL("kernel32.dll").NewProc("QueryFullProcessImageNameW")
)

type win32Edit struct{}

type destination interface {
	owner() editIdentity
	singleLine() bool
	insert(string) string
	release()
}

func (s editIdentity) owner() editIdentity { return s }
func (t *editTarget) singleLine() bool     { return !t.multiline }
func (t *editTarget) release()             {}

func captureTarget() (destination, string) {
	owner, problem := foregroundEditor()
	if problem != "" {
		return nil, problem
	}
	// A rejected native control (including masked EDITs) must never get a
	// second chance through a less specific accessibility provider.
	class := strings.ToLower(editClass(owner.field))
	if class == "edit" || strings.HasPrefix(class, "richedit") {
		t, problem := bindEdit(win32Edit{})
		if problem != "" {
			return nil, problem
		}
		if t.editIdentity != owner {
			return nil, "unsupported"
		}
		return t, ""
	}
	return bindAutomation(owner)
}

func editProcess(pid uint32) (string, uint64) {
	const queryLimitedInformation = 0x1000
	process, err := syscall.OpenProcess(queryLimitedInformation, false, pid)
	if err != nil {
		return "", 0
	}
	defer syscall.CloseHandle(process)
	var created, exit, kernel, user syscall.Filetime
	if syscall.GetProcessTimes(process, &created, &exit, &kernel, &user) != nil {
		return "", 0
	}
	var path [1024]uint16
	size := uint32(len(path))
	ok, _, _ := editImageName.Call(uintptr(process), 0, uintptr(unsafe.Pointer(&path[0])), uintptr(unsafe.Pointer(&size)))
	if ok == 0 || size == 0 || size > uint32(len(path)) {
		return "", 0
	}
	file := filepath.Base(syscall.UTF16ToString(path[:size]))
	return strings.TrimSuffix(file, filepath.Ext(file)), uint64(created.HighDateTime)<<32 | uint64(created.LowDateTime)
}

func editClass(handle uintptr) string {
	var buf [256]uint16
	n, _, _ := editClassName.Call(handle, uintptr(unsafe.Pointer(&buf[0])), uintptr(len(buf)))
	if n == 0 || n >= uintptr(len(buf)-1) {
		return ""
	}
	return syscall.UTF16ToString(buf[:n])
}

func editOwner(handle uintptr) (uint32, uint32) {
	var pid uint32
	thread, _, _ := windowOwner.Call(handle, uintptr(unsafe.Pointer(&pid)))
	return pid, uint32(thread)
}

// Check the saved window before asking the OS to return focus. A recycled
// HWND or PID must not cause an unrelated process to become foreground.
func (t editIdentity) ownsWindow() bool {
	pid, thread := editOwner(t.window)
	if pid != t.pid || thread != t.thread {
		return false
	}
	name, created := editProcess(pid)
	return name == t.name && created == t.created
}

func editFocus() (window, field uintptr) {
	var info struct {
		size, flags                                        uint32
		active, focus, capture, menuOwner, moveSize, caret uintptr
		rect                                               [4]int32
	}
	info.size = uint32(unsafe.Sizeof(info))
	ok, _, _ := threadInfo.Call(0, uintptr(unsafe.Pointer(&info)))
	front, _, _ := editForeground.Call()
	// GUI_CARETBLINKING is fine. Menus, move/size loops and mouse captures
	// can leave a transient focus handle that is unsafe to use.
	if ok == 0 || front == 0 || info.active != front || info.flags&^1 != 0 || info.capture != 0 {
		return 0, 0
	}
	return front, info.focus
}

func (s editIdentity) focused() bool {
	root, _, _ := editAncestor.Call(s.field, 2) // GA_ROOT
	pid, thread := editOwner(s.window)
	fieldPID, fieldThread := editOwner(s.field)
	window, field := editFocus()
	return root == s.window && pid == s.pid && thread == s.thread && fieldPID == pid && fieldThread == thread &&
		window == s.window && field == s.field
}

// Only system-defined EDIT messages are used here. User32 marshals their
// pointers between processes. SMTO_BLOCK prevents a nested confirmation.
//
//go:uintptrescapes
func editMessage(field, msg, w, l uintptr) (uintptr, bool) {
	var result uintptr
	// SMTO_BLOCK | SMTO_ABORTIFHUNG | SMTO_ERRORONEXIT.
	ok, _, _ := sendTimeout.Call(field, msg, w, l, 0x23, 300, uintptr(unsafe.Pointer(&result)))
	return result, ok != 0
}

func foregroundEditor() (editIdentity, string) {
	window, field := editFocus()
	pid, thread := editOwner(window)
	if window == 0 || pid == 0 || thread == 0 || pid == uint32(os.Getpid()) {
		return editIdentity{}, "unsupported"
	}
	name, created := editProcess(pid)
	class := editClass(window)
	if protectedApp(name, class) {
		return editIdentity{}, "protected"
	}
	owner := editIdentity{window, field, pid, thread, created, name}
	root, _, _ := editAncestor.Call(field, 2)
	if class == "" || name == "" || created == 0 || field == 0 || root != window {
		return editIdentity{}, "unsupported"
	}
	return owner, ""
}

// WM_GETTEXTLENGTH expands Rich Edit paragraph marks into CRLF. Use the
// last line's start and length to get the document end in EM_GETSEL units.
// This also works with soft wrapping and requires no cross-process buffers.
func richEditLength(field, expanded uintptr) (uintptr, bool) {
	const (
		emGetLineCount = 0x00BA
		emLineIndex    = 0x00BB
		emLineLength   = 0x00C1
	)
	lines, ok := editMessage(field, emGetLineCount, 0, 0)
	if !ok || lines == 0 || lines > expanded+1 {
		return 0, false
	}
	start, ok := editMessage(field, emLineIndex, lines-1, 0)
	if !ok || start > expanded {
		return 0, false
	}
	last, ok := editMessage(field, emLineLength, start, 0)
	if !ok || last > expanded-start || expanded-(start+last) >= lines {
		return 0, false
	}
	return start + last, true
}

func (win32Edit) snapshot() (editSnapshot, string) {
	const (
		wmGetTextLength   = 0x000E
		emGetPasswordChar = 0x00D2
		emGetLimitText    = 0x00D5
		emGetModify       = 0x00B8
		esMultiline       = 0x4
	)
	owner, problem := foregroundEditor()
	if problem != "" {
		return editSnapshot{}, problem
	}
	if !owner.focused() {
		return editSnapshot{}, "unsupported"
	}
	field := owner.field
	style, _, _ := editWindowLong.Call(field, ^uintptr(15)) // GWL_STYLE = -16
	fieldClass := editClass(field)
	if problem := editProblem(fieldClass, style); problem != "" {
		return editSnapshot{}, problem
	}
	for _, check := range []*syscall.LazyProc{editUnicode, editVisible, editEnabled} {
		if ok, _, _ := check.Call(field); ok == 0 {
			return editSnapshot{}, "unsupported"
		}
	}
	mask, ok := editMessage(field, emGetPasswordChar, 0, 0)
	if !ok {
		return editSnapshot{}, "unsupported"
	}
	if mask != 0 {
		return editSnapshot{}, "protected"
	}
	limit, ok := editMessage(field, emGetLimitText, 0, 0)
	if !ok || limit == 0 || limit > 0x7fffffff {
		return editSnapshot{}, "unsupported"
	}
	modified, ok := editMessage(field, emGetModify, 0, 0)
	if !ok {
		return editSnapshot{}, "unsupported"
	}
	length, ok := editMessage(field, wmGetTextLength, 0, 0)
	if !ok || length > 0x7fffffff {
		return editSnapshot{}, "unsupported"
	}
	rich := !strings.EqualFold(fieldClass, "Edit")
	if rich && style&esMultiline != 0 {
		length, ok = richEditLength(field, length)
		if !ok {
			return editSnapshot{}, "unsupported"
		}
	}
	// The packed EM_GETSEL result loses offsets above 65535. Use the two
	// 32-bit output arguments and make missing or partial answers fail closed.
	start, end := ^uint32(0), ^uint32(0)
	_, ok = editMessage(field, emGetSel, uintptr(unsafe.Pointer(&start)), uintptr(unsafe.Pointer(&end)))
	if !ok || start > end || uintptr(end) > length || !owner.focused() {
		return editSnapshot{}, "unsupported"
	}
	return editSnapshot{
		editIdentity: owner, selection: selection{int(start), int(end)},
		rich:   rich,
		length: int(length), limit: int(limit), multiline: style&esMultiline != 0, modified: modified != 0,
	}, ""
}

func (win32Edit) replace(original editSnapshot, units []uint16) error {
	text := append(units, 0)
	if !original.focused() {
		return errChanged
	}
	// wParam=TRUE keeps one undoable edit. There is no clipboard or key path.
	if _, ok := editMessage(original.field, emReplaceSel, 1, uintptr(unsafe.Pointer(&text[0]))); !ok {
		return errUncertain
	}
	return nil
}

// The probe exercises the exact production path but can only write inside
// its own child, even if another application gains focus during the test.
func (f windowsFixture) snapshot() (editSnapshot, string) {
	field, err := f.activeField()
	if err != nil {
		return editSnapshot{}, "unsupported"
	}
	s, problem := (win32Edit{}).snapshot()
	if problem != "" || s.pid != f.pid || s.window != f.window || s.field != field {
		return editSnapshot{}, "unsupported"
	}
	return s, ""
}

func (f windowsFixture) replace(original editSnapshot, units []uint16) error {
	if original.pid != f.pid || original.window != f.window || original.field != f.first || !f.owns(f.first) {
		return errChanged
	}
	return (win32Edit{}).replace(original, units)
}
