package main

import (
	"encoding/json"
	"strings"
	"syscall"
	"unsafe"

	"golang.org/x/sys/windows"
)

var (
	notifyShell  = windows.NewLazySystemDLL("shell32.dll").NewProc("Shell_NotifyIconW")
	gdi          = windows.NewLazySystemDLL("gdi32.dll")
	globalMemory = windows.NewLazySystemDLL("kernel32.dll")
	moveMemory   = windows.NewLazySystemDLL("ntdll.dll").NewProc("RtlMoveMemory")
)

// NOTIFYICONDATAW. Use the legacy click notification format, without a
// separate popup window that would take focus before target capture.
type notifyIcon struct {
	size               uint32
	window             uintptr
	id, flags, message uint32
	icon               uintptr
	tip                [128]uint16
	state, mask        uint32
	info               [256]uint16
	version            uint32
	infoTitle          [64]uint16
	infoFlags          uint32
	guid               [16]byte
	balloonIcon        uintptr
}

func (n *notifyIcon) init(hwnd, instance uintptr) {
	n.size, n.window, n.id = uint32(unsafe.Sizeof(*n)), hwnd, 1
	n.flags, n.message = 7, wmTray // NIF_MESSAGE | NIF_ICON | NIF_TIP
	// Monochrome keyboard, with its own outline for both taskbar themes.
	mask := [32]byte{0xff, 0xff, 0xff, 0xff, 0x80, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
		0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0x80, 1, 0xff, 0xff, 0xff, 0xff}
	keys := [32]byte{0, 0, 0, 0, 0, 0, 0x7f, 0xfe, 0x40, 2, 0x56, 0xda, 0x40, 2, 0x56, 0xda,
		0x40, 2, 0x56, 0xda, 0x40, 2, 0x4f, 0xf2, 0x7f, 0xfe}
	n.icon, _, _ = user32.NewProc("CreateIcon").Call(instance, 16, 16, 1, 1,
		uintptr(unsafe.Pointer(&mask[0])), uintptr(unsafe.Pointer(&keys[0])))
}

func (n *notifyIcon) add() bool {
	if n.icon == 0 {
		return false
	}
	ok, _, _ := notifyShell.Call(0, uintptr(unsafe.Pointer(n))) // NIM_ADD
	return ok != 0
}

func (p *panel) refreshTray() {
	// TaskbarCreated also fires on DPI changes, when the icon can still
	// exist. Retry a failed Explorer restart without discarding the draft.
	ok, _, _ := notifyShell.Call(1, uintptr(unsafe.Pointer(&p.tray))) // NIM_MODIFY
	p.retryTray = ok == 0 && !p.tray.add()
}

func (n *notifyIcon) remove() {
	notifyShell.Call(2, uintptr(unsafe.Pointer(n))) // NIM_DELETE
	if n.icon != 0 {
		user32.NewProc("DestroyIcon").Call(n.icon)
	}
}

func (p *panel) title(text string) {
	label, err := syscall.UTF16FromString(text)
	if err != nil || text == "" {
		label, _ = syscall.UTF16FromString("DSH")
	}
	user32.NewProc("SetWindowTextW").Call(p.window, uintptr(unsafe.Pointer(&label[0])))
	copy(p.tray.tip[:len(p.tray.tip)-1], label)
	if p.ready {
		p.refreshTray()
	}
}

type winRect struct{ left, top, right, bottom int32 }

func (p *panel) layout(open bool) {
	ref := p.window
	if open {
		ref, _, _ = editForeground.Call()
	}
	monitor, _, _ := user32.NewProc("MonitorFromWindow").Call(ref, 2)
	var info struct {
		size          uint32
		monitor, work winRect
		flags         uint32
	}
	info.size = uint32(unsafe.Sizeof(info))
	if ok, _, _ := user32.NewProc("GetMonitorInfoW").Call(monitor, uintptr(unsafe.Pointer(&info))); ok == 0 {
		return
	}
	dpi := uintptr(96)
	if get := user32.NewProc("GetDpiForWindow"); get.Find() == nil {
		if value, _, _ := get.Call(p.window); value != 0 {
			dpi = value
		}
	}
	scale := func(points int) int32 { return int32((points*int(dpi) + 95) / 96) }
	area := info.work
	w, h := area.right-area.left, area.bottom-area.top
	width, height := min(scale(872), w-scale(32)), min(scale(p.height), h)
	var old winRect
	user32.NewProc("GetWindowRect").Call(p.window, uintptr(unsafe.Pointer(&old)))
	x, bottom := old.left, old.bottom
	if open {
		x, bottom = area.left+(w-width)/2, area.bottom-h*22/100
	}
	x = max(area.left, min(x, area.right-width))
	y := max(area.top, min(bottom, area.bottom)-height)
	user32.NewProc("SetWindowPos").Call(p.window, 0, uintptr(x), uintptr(y), uintptr(width), uintptr(height), 0x14) // no z-order change or activation
	diameter := uintptr(min(scale(56), height))
	region, _, _ := gdi.NewProc("CreateRoundRectRgn").Call(0, 0, uintptr(width+1), uintptr(height+1), diameter, diameter)
	if region != 0 {
		if ok, _, _ := user32.NewProc("SetWindowRgn").Call(p.window, region, 1); ok == 0 {
			gdi.NewProc("DeleteObject").Call(region)
		}
	}
}

func (p *panel) drag() {
	held, _, _ := user32.NewProc("GetAsyncKeyState").Call(1) // VK_LBUTTON
	if held&0x8000 != 0 && p.foreground() {
		user32.NewProc("ReleaseCapture").Call()
		postWindow.Call(p.window, 0x112, 0xf012, 0) // WM_SYSCOMMAND, SC_MOVE | HTCAPTION
	}
}

func (p *panel) confirm(cloud, detail string) bool {
	title, err := syscall.UTF16PtrFromString(cloud)
	message, invalid := syscall.UTF16PtrFromString(detail)
	if err != nil || invalid != nil || detail == "" {
		return false
	}
	// Native OK/Cancel labels use the Windows display language. Enter and
	// closing the dialog both cancel recording unless the user opts in.
	result, _, _ := user32.NewProc("MessageBoxW").Call(p.window, uintptr(unsafe.Pointer(message)), uintptr(unsafe.Pointer(title)), 0x141)
	return result == 1
}

func (p *panel) menu(data json.RawMessage) string {
	var args struct {
		Empty                               bool
		Paste, Sample, Copy, Ready, Close string
	}
	if json.Unmarshal(data, &args) != nil || !p.foreground() {
		return ""
	}
	menu, _, _ := user32.NewProc("CreatePopupMenu").Call()
	if menu == 0 {
		return ""
	}
	defer user32.NewProc("DestroyMenu").Call(menu)
	appendItem := user32.NewProc("AppendMenuW")
	items := []struct{ key, label string }{{"paste", args.Paste}}
	if args.Empty {
		items = append(items, struct{ key, label string }{"sample", args.Sample})
	}
	items = append(items,
		struct{ key, label string }{"copy", args.Copy},
		struct{ key, label string }{"ready", args.Ready},
		struct{ key, label string }{"close", args.Close},
	)
	for i, entry := range items {
		if entry.key == "ready" || entry.key == "close" {
			appendItem.Call(menu, 0x800, 0, 0) // MF_SEPARATOR
		}
		label, err := syscall.UTF16PtrFromString(strings.ReplaceAll(entry.label, "&", "&&"))
		if err != nil {
			return ""
		}
		var flags uintptr
		if entry.key == "ready" || (entry.key == "copy" && args.Empty) {
			flags = 1 // MF_GRAYED
		}
		appendItem.Call(menu, flags, uintptr(i+1), uintptr(unsafe.Pointer(label)))
	}
	var pos [2]int32
	user32.NewProc("GetCursorPos").Call(uintptr(unsafe.Pointer(&pos[0])))
	p.modal = true
	choice, _, _ := user32.NewProc("TrackPopupMenu").Call(menu, 0x100, uintptr(pos[0]), uintptr(pos[1]), 0, p.window, 0)
	p.modal = false
	if !p.foreground() || p.closing {
		p.hide()
		return ""
	}
	if choice == 0 || choice > uintptr(len(items)) {
		return ""
	}
	action := items[choice-1].key
	switch action {
	case "close":
		p.hide()
	case "paste":
		// User-initiated paste into our own textarea, never into the target.
		if text := p.clipboardText(); text != "" {
			literal, _ := json.Marshal(text)
			p.execute(`document.querySelector('textarea').focus();document.execCommand('insertText',false,` + string(literal) + `)`)
		}
	}
	return action
}

const cfUnicodeText = 13

func (p *panel) copyText(text string) bool {
	data, err := syscall.UTF16FromString(text)
	if err != nil || moveMemory.Find() != nil {
		return false
	}
	if ok, _, _ := user32.NewProc("OpenClipboard").Call(p.window); ok == 0 {
		return false
	}
	defer user32.NewProc("CloseClipboard").Call()
	size := uintptr(len(data) * 2)
	buf, _, _ := globalMemory.NewProc("GlobalAlloc").Call(2, size) // GMEM_MOVEABLE
	if buf == 0 {
		return false
	}
	if ptr, _, _ := globalMemory.NewProc("GlobalLock").Call(buf); ptr != 0 {
		moveMemory.Call(ptr, uintptr(unsafe.Pointer(&data[0])), size)
		globalMemory.NewProc("GlobalUnlock").Call(buf)
		if ok, _, _ := user32.NewProc("EmptyClipboard").Call(); ok != 0 {
			if result, _, _ := user32.NewProc("SetClipboardData").Call(cfUnicodeText, buf); result != 0 {
				return true // Ownership transferred to Windows.
			}
		}
	}
	globalMemory.NewProc("GlobalFree").Call(buf)
	return false
}

func (p *panel) clipboardText() string {
	if moveMemory.Find() != nil {
		return ""
	}
	if ok, _, _ := user32.NewProc("OpenClipboard").Call(p.window); ok == 0 {
		return ""
	}
	defer user32.NewProc("CloseClipboard").Call()
	buf, _, _ := user32.NewProc("GetClipboardData").Call(cfUnicodeText)
	if buf == 0 {
		return ""
	}
	size, _, _ := globalMemory.NewProc("GlobalSize").Call(buf)
	if size < 2 || size > maxRequest || size%2 != 0 {
		return ""
	}
	ptr, _, _ := globalMemory.NewProc("GlobalLock").Call(buf)
	if ptr == 0 {
		return ""
	}
	defer globalMemory.NewProc("GlobalUnlock").Call(buf)
	data := make([]uint16, size/2)
	moveMemory.Call(uintptr(unsafe.Pointer(&data[0])), ptr, size)
	return syscall.UTF16ToString(data)
}
