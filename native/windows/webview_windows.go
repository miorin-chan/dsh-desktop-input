package main

import (
	"encoding/json"
	"os"
	"path/filepath"
	"syscall"
	"unsafe"

	"github.com/wailsapp/go-webview2/pkg/combridge"
	"github.com/wailsapp/go-webview2/webviewloader"
	"golang.org/x/sys/windows"
)

// The x64 WebView2 ABI passes BOOL by value and LPWSTR* as an out pointer.
// Use the loader and reference-counted COM bridge directly: the generated
// pkg/webview2 v1.0.23 wrappers pass pointers for both BOOL and HWND values.
// Slots below follow WebView2.idl, including the three IUnknown methods.
type comObject struct{ vtable *[64]uintptr }

//go:uintptrescapes
func (o *comObject) call(slot int, args ...uintptr) bool {
	params := append([]uintptr{uintptr(unsafe.Pointer(o))}, args...)
	hr, _, _ := syscall.SyscallN(o.vtable[slot], params...)
	return int32(hr) >= 0
}

func (o *comObject) release() { o.call(2) }

func (o *comObject) query(iid string) *comObject {
	id, err := windows.GUIDFromString(iid)
	var object *comObject
	if err != nil || !o.call(0, uintptr(unsafe.Pointer(&id)), uintptr(unsafe.Pointer(&object))) {
		return nil
	}
	return object
}

func (o *comObject) text(slot int) string {
	var data *uint16
	if !o.call(slot, uintptr(unsafe.Pointer(&data))) || data == nil {
		return ""
	}
	defer windows.CoTaskMemFree(unsafe.Pointer(data))
	return windows.UTF16PtrToString(data)
}

type controllerCreated func(uintptr, *comObject)
type navigationStarting func(uintptr, *comObject)
type navigationCompleted func(uintptr, *comObject)
type permissionRequested func(uintptr, *comObject)
type newWindowRequested func(uintptr, *comObject)
type webMessageReceived func(uintptr, *comObject)
type processFailed func(uintptr, *comObject)

// All of these ICoreWebView2*Handler interfaces have a single Invoke method.
// combridge owns the trampoline and its Go callback until COM releases it.
func defineHandler[T ~func(uintptr, *comObject)](iid string) {
	combridge.RegisterVTable[combridge.IUnknown, T](iid, func(self, sender uintptr, args *comObject) uintptr {
		combridge.Resolve[T](self)(sender, args)
		return 0
	})
}

func init() {
	defineHandler[controllerCreated]("{6C4819F3-C9B7-4260-8127-C9F5BDE7F68C}")
	defineHandler[navigationStarting]("{9ADBE429-F36D-432B-9DDC-F8881FBD76E3}")
	defineHandler[navigationCompleted]("{D33A35BF-1C49-4F98-93AB-006E0533FE1C}")
	defineHandler[permissionRequested]("{15E1C6A3-C72A-4DF3-91D7-D097FBEC6BFD}")
	defineHandler[newWindowRequested]("{D4C185FE-C81C-4989-97AF-2D3FA7AB5651}")
	defineHandler[webMessageReceived]("{57213F19-00E6-49FA-8E07-898EA01ECBD2}")
	defineHandler[processFailed]("{79E0AEA4-990B-42D9-AA1D-0FCC2E5BC7F1}")
}

func subscribe[T ~func(uintptr, *comObject)](view *comObject, slot int, handle T) bool {
	callback := combridge.New(handle)
	defer callback.Close()
	var token int64
	return view.call(slot, callback.Ref(), uintptr(unsafe.Pointer(&token)))
}

type browser struct {
	window           uintptr
	controller, view *comObject
	script           string
	loaded, closed   bool
	fail             func()
	receive          func(panelCommand)
}

func (b *browser) launch() error {
	dir, err := os.UserCacheDir()
	if err != nil {
		return err
	}
	profile := filepath.Join(dir, "DSH Desktop Input", "WebView2")
	if err := os.MkdirAll(profile, 0700); err != nil {
		return err
	}
	return webviewloader.CreateCoreWebView2EnvironmentWithOptions(b,
		webviewloader.WithUserDataFolder(profile))
}

func (b *browser) EnvironmentCompleted(result webviewloader.HRESULT, env *webviewloader.ICoreWebView2Environment) webviewloader.HRESULT {
	if b.closed {
		return 0
	}
	if result < 0 || env == nil || !b.createController((*comObject)(unsafe.Pointer(env))) {
		b.fail()
	}
	return 0
}

func (b *browser) createController(env *comObject) bool {
	if !supportsPanel(env.text(5)) { // get_BrowserVersionString
		return false
	}
	// ICoreWebView2Environment10 supports a private profile. Never fall back
	// to a regular browser profile on machines with an outdated runtime.
	private := env.query("{EE0EB9DF-6F12-46CE-B53F-3F47B9C928E0}")
	if private == nil {
		return false
	}
	defer private.release()
	var options *comObject
	if !private.call(20, uintptr(unsafe.Pointer(&options))) || options == nil {
		return false
	}
	defer options.release()
	callback := combridge.New(controllerCreated(func(hr uintptr, controller *comObject) {
		if b.closed {
			return
		}
		if int32(hr) < 0 || controller == nil || !b.configure(controller) {
			b.fail()
		}
	}))
	defer callback.Close()
	return options.call(6, 1) && private.call(21, b.window, uintptr(unsafe.Pointer(options)), callback.Ref())
}

const panelHTML = `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"></head><body></body></html>`

func (b *browser) configure(controller *comObject) bool {
	controller.call(1) // Keep the controller beyond this callback.
	b.controller = controller
	if !controller.call(25, uintptr(unsafe.Pointer(&b.view))) || b.view == nil {
		return false
	}
	var settings *comObject
	if !b.view.call(3, uintptr(unsafe.Pointer(&settings))) || settings == nil {
		return false
	}
	defer settings.release()
	// Dialogs, status bar, developer tools, context menus, host objects,
	// zoom controls and built-in error pages would escape the editor UI.
	for _, slot := range []int{8, 10, 12, 14, 16, 18, 20} {
		if !settings.call(slot, 0) {
			return false
		}
	}
	// ICoreWebView2Settings3: disable browser accelerators (including reload).
	keys := settings.query("{FDB5AB74-AF33-4854-84F0-0A631DEB5EBA}")
	if keys == nil {
		return false
	}
	defer keys.release()
	if !keys.call(24, 0) {
		return false
	}
	// The only navigation is our initial NavigateToString. Bind the script
	// just once, after verifying the top-level document's origin and status.
	initial := true
	allowLocal := func(_ uintptr, args *comObject) {
		if initial {
			// NavigateToString can use an internal URI before the document
			// commits. Verify the final URL before injecting any script.
			initial = false
			return
		}
		args.call(8, 1) // put_Cancel
	}
	load := func(_ uintptr, args *comObject) {
		if b.loaded || b.closed {
			return
		}
		var success int32
		if initial || !args.call(3, uintptr(unsafe.Pointer(&success))) || success == 0 || b.view.text(4) != "about:blank" {
			b.fail()
			return
		}
		b.loaded = true
		b.execute(b.script)
		b.script = ""
	}
	page, _ := syscall.UTF16PtrFromString(panelHTML)
	return subscribe[navigationStarting](b.view, 7, allowLocal) &&
		subscribe[navigationCompleted](b.view, 15, load) &&
		subscribe[navigationStarting](b.view, 17, func(_ uintptr, args *comObject) { args.call(8, 1) }) &&
		subscribe[permissionRequested](b.view, 23, func(_ uintptr, args *comObject) { args.call(7, 2) }) &&
		subscribe[processFailed](b.view, 25, b.processFailure) &&
		subscribe[webMessageReceived](b.view, 34, b.message) &&
		subscribe[newWindowRequested](b.view, 44, func(_ uintptr, args *comObject) { args.call(6, 1) }) &&
		b.bounds() && b.view.call(6, uintptr(unsafe.Pointer(page)))
}

func (b *browser) processFailure(_ uintptr, args *comObject) {
	if b.closed {
		return
	}
	var kind int32
	// Only losing the browser or main renderer destroys the editor.
	// GPU and utility processes can recover without losing the draft.
	if !args.call(3, uintptr(unsafe.Pointer(&kind))) || kind == 0 || kind == 1 {
		b.fail()
	}
}

func (b *browser) message(_ uintptr, args *comObject) {
	if !b.loaded || b.closed || args.text(3) != "about:blank" {
		return
	}
	data := args.text(4) // get_WebMessageAsJson
	var cmd panelCommand
	if json.Unmarshal([]byte(data), &cmd) == nil && cmd.valid() {
		b.receive(cmd)
	}
}

func (b *browser) execute(script string) {
	code, err := syscall.UTF16PtrFromString(script)
	if err != nil || !b.view.call(29, uintptr(unsafe.Pointer(code)), 0) {
		b.fail()
	}
}

func (b *browser) post(message any) {
	data, err := json.Marshal(message)
	if err != nil {
		b.fail()
		return
	}
	text, _ := syscall.UTF16PtrFromString(string(data))
	if !b.view.call(32, uintptr(unsafe.Pointer(text))) { // PostWebMessageAsJson
		b.fail()
	}
}

func (b *browser) bounds() bool {
	var rect winRect
	ok, _, _ := user32.NewProc("GetClientRect").Call(b.window, uintptr(unsafe.Pointer(&rect)))
	return ok != 0 && b.controller.call(6, uintptr(unsafe.Pointer(&rect)))
}

func (b *browser) close() {
	b.closed = true // EOF may arrive before environment/controller creation finishes.
	if b.controller != nil {
		b.controller.call(24) // Close releases event subscriptions.
		if b.view != nil {
			b.view.release()
		}
		b.controller.release()
		b.controller, b.view = nil, nil
	}
}
