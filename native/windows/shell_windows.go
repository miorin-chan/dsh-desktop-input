package main

import (
	"encoding/json"
	"fmt"
	"math"
	"os"
	"runtime"
	"syscall"
	"unsafe"

	"golang.org/x/sys/windows"
)

const (
	wmWork = 0x8100 + iota
	wmTray
	wmShutdown
)

type capabilities struct {
	Accessibility bool   `json:"accessibility"`
	Microphone    string `json:"microphone"`
	Shortcuts     string `json:"shortcuts"`
}

type panel struct {
	browser
	tray                     notifyIcon
	taskbarCreated           uintptr
	retryTray                bool
	work                     chan func()
	output                   chan []byte
	services                 services
	ready, closing, normal   bool
	missing                  string
	active, modal, returning bool
	height                   int
	target                   destination
	generation               int64
	warning                  string
	mic                      *microphone
	token                    int64
	hotkeys                  map[uintptr]shortcut
	shortcuts                string
	last                     capabilities
}

// WebView2, Win32 input focus and RegisterHotKey all belong to one STA.
// A pipe read, write or recording callback must never wait on a modal menu.
func desktop(path string) bool {
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	script, err := os.ReadFile(path)
	if err != nil || len(script) == 0 {
		return false
	}
	if dpi := user32.NewProc("SetProcessDpiAwarenessContext"); dpi.Find() == nil {
		dpi.Call(^uintptr(3)) // PER_MONITOR_AWARE_V2
	}
	// x/sys returns S_FALSE when the thread already has a compatible STA.
	if err := windows.CoInitializeEx(0, windows.COINIT_APARTMENTTHREADED); err != nil && err != syscall.Errno(1) {
		return false
	}
	defer windows.CoUninitialize()
	p := &panel{work: make(chan func(), 64), output: make(chan []byte, 16),
		mic: newMicrophone(), height: 50, shortcuts: "off", missing: "webview2"}
	if !p.createWindow() {
		fmt.Println(`{"type":"unavailable","reason":"display"}`)
		return false
	}
	defer p.dispose()
	p.services = services{pending: make(map[int64]bool), write: p.send, reply: p.reply}
	p.script = string(script)
	p.fail = func() { p.shutdown(false) }
	p.receive = func(c panelCommand) {
		epoch := p.generation
		p.enqueue(func() { p.command(c, epoch) })
	}
	if err := p.launch(); err != nil {
		fmt.Println(`{"type":"unavailable","reason":"webview2"}`)
		return false
	}
	go func() {
		receiveHost(os.Stdin, func(packet hostPacket) { p.enqueue(func() { p.host(packet) }) })
		p.shutdown(true)
	}()
	go func() {
		for data := range p.output {
			if _, err := os.Stdout.Write(data); err != nil {
				p.shutdown(false)
				return
			}
		}
	}()
	get := user32.NewProc("GetMessageW")
	translate := user32.NewProc("TranslateMessage")
	dispatch := user32.NewProc("DispatchMessageW")
	var msg [8]uintptr
	for !p.closing {
		ok, _, _ := get.Call(uintptr(unsafe.Pointer(&msg)), 0, 0, 0)
		if int32(ok) <= 0 {
			break
		}
		translate.Call(uintptr(unsafe.Pointer(&msg)))
		dispatch.Call(uintptr(unsafe.Pointer(&msg)))
	}
	if !p.ready && !p.normal {
		_ = json.NewEncoder(os.Stdout).Encode(map[string]string{"type": "unavailable", "reason": p.missing})
	}
	return p.normal
}

func (p *panel) dispose() {
	p.closing = true
	p.releaseTarget()
	p.mic.discard()
	p.unregister()
	p.tray.remove()
	p.browser.close()
	user32.NewProc("DestroyWindow").Call(p.window)
	close(p.output)
}

var postWindow = user32.NewProc("PostMessageW")

func (p *panel) shutdown(normal bool) {
	var code uintptr
	if normal {
		code = 1
	}
	postWindow.Call(p.window, wmShutdown, code, 0)
}

func (p *panel) enqueue(fn func()) {
	select {
	case p.work <- fn:
		postWindow.Call(p.window, wmWork, 0, 0)
	default:
		p.shutdown(false)
	}
}

func (p *panel) send(data []byte) {
	if p.closing {
		return
	}
	select {
	case p.output <- append(data, '\n'):
	default:
		p.shutdown(false)
	}
}

func (p *panel) report() {
	status := capabilities{true, p.mic.access(), p.shortcuts}
	if status == p.last {
		return
	}
	packet := map[string]any{"type": "capabilities", "capabilities": status}
	if !p.ready {
		packet["type"], packet["protocol"], packet["backend"] = "ready", 1, "webview2"
		p.ready = true
	}
	p.last = status
	data, _ := json.Marshal(packet)
	p.send(data)
}

func (p *panel) reply(id int64, value any, problem string) {
	message := map[string]any{"id": id, "value": value}
	if problem != "" {
		message["error"] = problem
	}
	p.post(message)
}

func (p *panel) signal(event string, value any) {
	p.post(map[string]any{"event": event, "value": value})
}

func (p *panel) host(packet hostPacket) {
	if !p.ready {
		return
	}
	switch packet.Event {
	case "locale", "autoDictate":
		p.signal(packet.Event, packet.Value)
	case "shortcuts":
		var pair shortcutPair
		if json.Unmarshal(packet.Value, &pair) == nil && pair.Toggle != nil && pair.Dictation != nil {
			p.unregister()
			p.hotkeys, p.shortcuts = pair.register(func(id uintptr, c chord) bool {
				ok, _, _ := user32.NewProc("RegisterHotKey").Call(p.window, id, c.modifiers|0x4000, c.key) // MOD_NOREPEAT
				return ok != 0
			})
			p.report()
		}
	case "":
		p.services.resolve(packet)
	}
}

func (p *panel) unregister() {
	for id := range p.hotkeys {
		user32.NewProc("UnregisterHotKey").Call(p.window, id)
	}
	p.hotkeys = nil
}

func (p *panel) wndProc(hwnd, msg, w, l uintptr) uintptr {
	switch msg {
	case wmShutdown:
		p.closing, p.normal = true, w != 0
		if p.modal {
			if popup, _, _ := user32.NewProc("GetLastActivePopup").Call(hwnd); popup != 0 && popup != hwnd {
				postWindow.Call(popup, 0x10, 0, 0) // WM_CLOSE the permission prompt.
			}
			user32.NewProc("EndMenu").Call()
		}
		user32.NewProc("PostQuitMessage").Call(0)
	case wmWork:
		select {
		case fn := <-p.work:
			if !p.closing {
				fn()
			}
		default:
		}
	case wmTray:
		if l == 0x202 || l == 0x205 || l == 0x401 { // Left/right click or keyboard activation.
			p.trigger("menu")
		}
	case 0x312: // WM_HOTKEY. Ignore stale messages after a rebind.
		if action, ok := p.hotkeys[w]; ok && action.key == l>>16 && action.modifiers == l&0xf {
			p.trigger(action.role)
		}
	case 0x10: // WM_CLOSE
		if !p.modal && !p.returning {
			p.hide()
		}
	case 0x6: // WM_ACTIVATE
		if w&0xffff == 0 && p.active && !p.modal && !p.returning {
			epoch := p.generation
			p.enqueue(func() {
				if p.active && epoch == p.generation && !p.modal && !p.returning {
					p.hide()
				}
			})
		}
		return defaultWindow(hwnd, msg, w, l)
	case 0x5: // WM_SIZE
		if p.controller != nil {
			p.bounds()
		}
	case 0x3: // WM_MOVE
		if p.controller != nil {
			p.controller.call(23) // NotifyParentWindowPositionChanged
		}
	case 0x2e0: // WM_DPICHANGED
		p.enqueue(func() { p.layout(false) })
	case 0x113: // WM_TIMER
		if p.ready && w == 1 {
			if p.retryTray {
				p.refreshTray()
			}
			p.report()
		}
	default:
		if msg == p.taskbarCreated && msg != 0 && p.ready {
			p.refreshTray()
		} else {
			return defaultWindow(hwnd, msg, w, l)
		}
	}
	return 0
}

func (p *panel) foreground() bool {
	window, _, _ := editForeground.Call()
	return window == p.window
}

func (p *panel) binding(problem string) {
	data := map[string]any{"generation": 0, "name": "", "compatible": false, "problem": problem}
	if p.target != nil {
		data["generation"], data["name"], data["singleLine"] = p.generation, p.target.owner().name, p.target.singleLine()
	}
	p.signal("binding", data)
}

func beep() { user32.NewProc("MessageBeep").Call(0xffffffff) }

func (p *panel) trigger(role string) {
	if !p.ready || p.returning || p.closing {
		return
	}
	if p.modal {
		beep()
		return
	}
	if p.active {
		if role == "menu" {
			p.hide()
			return
		}
		if p.foreground() {
			p.signal("shortcut", role)
			return
		}
		p.hide()
	}
	force := role == "dictation" && p.warning == ""
	problem := p.warning
	p.warning = ""
	if problem == "" {
		p.target, problem = captureTarget()
	}
	if force && p.target == nil {
		beep()
		return
	}
	p.generation++
	p.active = true
	p.layout(true)
	if !p.show() {
		p.hide()
		if problem == "uncertain" {
			p.warning = problem
		}
		beep()
		return
	}
	p.binding(problem)
	p.signal("open", map[string]bool{"canDictate": problem == "" || problem == "unsupported", "forceDictate": force})
	p.report()
}

func (p *panel) show() bool {
	// A launcher's STARTF_USESHOWWINDOW can override the first ShowWindow.
	// SWP_SHOWWINDOW is explicit, even for GUI children launched hidden.
	if !p.controller.call(4, 1) { // put_IsVisible
		return false
	}
	shown, _, _ := user32.NewProc("SetWindowPos").Call(p.window, 0, 0, 0, 0, 0, 0x47)
	user32.NewProc("SetForegroundWindow").Call(p.window)
	visible, _, _ := editVisible.Call(p.window)
	return shown != 0 && visible != 0 && p.foreground() && p.controller.call(12, 0) && p.foreground()
}

func (p *panel) discard() {
	p.token = 0
	p.mic.discard()
}

func (p *panel) conceal() {
	// SWP_HIDEWINDOW | SWP_NOACTIVATE | SWP_NOZORDER | SWP_NOMOVE | SWP_NOSIZE.
	user32.NewProc("SetWindowPos").Call(p.window, 0, 0, 0, 0, 0, 0x97)
}

func (p *panel) releaseTarget() {
	if p.target != nil {
		p.target.release()
		p.target = nil
	}
}

func (p *panel) hide() {
	if !p.active {
		return
	}
	p.active = false
	p.releaseTarget()
	p.discard()
	for id := range p.services.pending {
		p.services.cancel(id)
	}
	p.signal("hide", false)
	p.controller.call(4, 0)
	p.conceal()
}

func (p *panel) insert(id, generation int64, text string) {
	if generation != p.generation || p.target == nil || !p.foreground() || p.returning || p.modal {
		p.reply(id, nil, "")
		return
	}
	// Consume before any activation can re-enter the window procedure. Never
	// refocus an EDIT manually: the original app must restore it on its own.
	target := p.target
	defer target.release()
	t := target.owner()
	p.target, p.returning = nil, true
	defer func() { p.returning = false }()
	result := "changed"
	if t.ownsWindow() && p.foreground() {
		activated, _, _ := user32.NewProc("SetForegroundWindow").Call(t.window)
		if activated != 0 {
			p.conceal()
			// Cross-thread activation is asynchronous. Synchronize with the
			// receiving window before rechecking its focus and selection.
			if _, ok := editMessage(t.window, 0, 0, 0); ok {
				result = target.insert(text)
			}
		}
	}
	if result == "inserted" {
		p.reply(id, result, "")
		p.hide()
		return
	}
	p.reply(id, nil, "")
	front, _, _ := editForeground.Call()
	if (front != p.window && (front != t.window || !t.ownsWindow())) || !p.show() {
		if result == "uncertain" {
			p.warning = result
		}
		p.hide()
		return
	}
	p.binding(result)
	p.signal("focus", false)
}

func (p *panel) record(token int64, duration float64, cloud, detail string) string {
	if token <= 0 || p.token != 0 || duration < 1 || duration > 120 || !p.foreground() {
		return "cancelled"
	}
	if cloud != "" {
		p.modal = true
		accepted := p.confirm(cloud, detail)
		p.modal = false
		if !accepted || p.closing || !p.foreground() || !p.active {
			if !p.foreground() {
				p.hide()
			}
			return "cancelled"
		}
	}
	p.token = token
	err := p.mic.start(duration, func(level float64) {
		p.enqueue(func() {
			if p.token == token {
				p.signal("level", map[string]any{"token": token, "level": level})
			}
		})
	}, func() {
		p.enqueue(func() {
			if p.token == token {
				p.discard()
				p.signal("interrupted", map[string]int64{"token": token})
				p.report()
			}
		})
	})
	if err != "" {
		p.discard()
	}
	p.report()
	return err
}

func (p *panel) command(c panelCommand, epoch int64) {
	if c.Method == "cancel" {
		p.services.cancel(c.ID)
		return
	}
	var args struct {
		Title, Text, Cloud, Detail string
		Generation, Token          int64
		Height, Duration           float64
	}
	if len(c.Params) > maxRequest || json.Unmarshal(c.Params, &args) != nil {
		p.reply(c.ID, nil, "invalid")
		return
	}
	switch {
	case c.Method == "ready" && !p.ready:
		p.title(args.Title)
		if !p.tray.add() {
			p.missing = "display"
			p.shutdown(false)
			return
		}
		p.controller.call(4, 0)
		user32.NewProc("SetTimer").Call(p.window, 1, 30000, 0)
		p.report()
	case c.Method == "title":
		p.title(args.Title)
	case c.Method == "size":
		height := int(math.Ceil(min(640, max(50, args.Height))))
		if p.height != height {
			p.height = height
			p.layout(false)
		}
	case c.Method == "discard":
		if args.Token == p.token {
			p.discard()
		}
	case !p.active || p.modal || p.returning || p.generation != epoch:
		p.reply(c.ID, nil, "cancelled")
		return
	case c.Method == "close":
		p.hide()
	case c.Method == "beep":
		beep()
	case c.Method == "drag":
		p.drag()
	case c.Method == "insert":
		p.insert(c.ID, args.Generation, args.Text)
		return
	case c.Method == "copy":
		if !p.copyText(args.Text) {
			p.reply(c.ID, "failed", "")
			return
		}
	case c.Method == "menu":
		p.reply(c.ID, p.menu(c.Params), "")
		return
	case c.Method == "start":
		p.reply(c.ID, true, p.record(args.Token, args.Duration, args.Cloud, args.Detail))
		return
	case c.Method == "stop":
		if args.Token == 0 || args.Token != p.token || !p.foreground() {
			p.reply(c.ID, nil, "cancelled")
			return
		}
		p.token = 0
		wav, problem := p.mic.stop()
		p.reply(c.ID, wav, problem)
		p.report()
		return
	default:
		p.services.request(c)
		return
	}
	p.reply(c.ID, true, "")
}

func defaultWindow(hwnd, msg, w, l uintptr) uintptr {
	result, _, _ := user32.NewProc("DefWindowProcW").Call(hwnd, msg, w, l)
	return result
}

func (p *panel) createWindow() bool {
	instance, _, _ := windows.NewLazySystemDLL("kernel32.dll").NewProc("GetModuleHandleW").Call(0)
	name, _ := syscall.UTF16PtrFromString("DSH.DesktopInput")
	class := struct {
		style                              uint32
		procedure                          uintptr
		classExtra, windowExtra            int32
		instance, icon, cursor, background uintptr
		menu, name                         *uint16
	}{instance: instance, name: name, procedure: syscall.NewCallback(p.wndProc)}
	if atom, _, _ := user32.NewProc("RegisterClassW").Call(uintptr(unsafe.Pointer(&class))); atom == 0 {
		return false
	}
	// WS_EX_TOOLWINDOW | WS_EX_TOPMOST, WS_POPUP. The hidden owner also
	// receives Explorer's TaskbarCreated broadcast after a shell restart.
	p.window, _, _ = user32.NewProc("CreateWindowExW").Call(0x88, uintptr(unsafe.Pointer(name)), 0,
		0x80000000, 0, 0, 872, 50, 0, 0, instance, 0)
	if p.window == 0 {
		return false
	}
	p.tray.init(p.window, instance)
	created, _ := syscall.UTF16PtrFromString("TaskbarCreated")
	p.taskbarCreated, _, _ = user32.NewProc("RegisterWindowMessageW").Call(uintptr(unsafe.Pointer(created)))
	return true
}
