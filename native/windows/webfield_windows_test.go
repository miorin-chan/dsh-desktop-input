package main

import (
	"bufio"
	"context"
	"fmt"
	"os"
	"os/exec"
	"runtime"
	"syscall"
	"testing"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
)

// A separate WebView2 receiver. Only this child sees the test document.
func TestWebReceiver(t *testing.T) {
	if os.Getenv("DSH_INPUT_WEB_RECEIVER") != "1" {
		t.Skip("child of TestWindowsWebField")
	}
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	if err := windows.CoInitializeEx(0, windows.COINIT_APARTMENTTHREADED); err != nil && err != syscall.Errno(1) {
		t.Fatal(err)
	}
	defer windows.CoUninitialize()
	p := &panel{height: 180, work: make(chan func(), 8)}
	if !p.createWindow() {
		t.Fatal("create receiver")
	}
	defer user32.NewProc("DestroyWindow").Call(p.window)
	p.title("DSH Desktop Input · WebView2 probe")
	user32.NewProc("SetWindowLongPtrW").Call(p.window, ^uintptr(19), 0x40000) // WS_EX_APPWINDOW
	defer p.browser.close()
	p.fail = func() { p.shutdown(false) }
	p.script = `
		document.body.innerHTML = '<textarea>甲🙂旧文乙</textarea><input type=password><div contenteditable=true></div>' +
			'<input readonly><textarea class=xterm-helper-textarea></textarea><input id=other>'
		const area = document.querySelector('textarea')
		const rich = document.querySelector('div')
		const report = method => chrome.webview.postMessage({id:1,method,params:{}})
		let writes = 0
		document.addEventListener('input', () => writes++)
		document.addEventListener('keydown', () => report('unexpected-key'))
		document.addEventListener('paste', () => report('unexpected-paste'))
		function select() {
			area.focus()
			area.setSelectionRange(3, 5)
		}
		window.addEventListener('focus', () => { select(); report('focused') }, {once:true})
		chrome.webview.addEventListener('message', ({data}) => {
			switch (data) {
				case 'select': select(); break
				case 'move': area.setSelectionRange(1, 1); break
				case 'unchanged': if (writes || area.value !== '甲🙂旧文乙') return report('unexpected-write'); break
				case 'replace':
					if (area.value !== '甲🙂你好，世界🌏乙' || area.selectionStart !== 10 || area.selectionEnd !== 10)
						return report('wrong-replacement')
					break
				case 'insert': if (rich.textContent !== '你好，世界🌏') return report('wrong-insertion'); break
				case 'auto-advance':
					area.value = '甲🙂旧文乙'
					select()
					area.addEventListener('input', () => document.querySelector('#other').focus(), {once:true})
					break
				case 'stopped': {
					const other = document.querySelector('#other')
					if (document.activeElement !== other || other.value !== '' || area.value !== '甲🙂你乙')
						return report('wrote-after-focus-change')
					break
				}
				default: document.querySelector(data).focus()
			}
			requestAnimationFrame(() => requestAnimationFrame(() => report('done')))
		})
		report('ready')
	`
	p.receive = func(c panelCommand) {
		if c.Method == "ready" {
			p.enqueue(func() {
				p.layout(true)
				if !p.show() {
					fmt.Fprintln(os.Stderr, "Click the WebView2 receiver to activate it.")
				}
			})
		} else {
			fmt.Println(c.Method)
		}
	}
	if err := p.launch(); err != nil {
		t.Fatal(err)
	}
	go func() {
		input := bufio.NewScanner(os.Stdin)
		for input.Scan() {
			command := input.Text()
			p.enqueue(func() {
				if command == "return" {
					// On activation a host can take focus before it hands it
					// to the embedded browser on a later message-loop turn.
					user32.NewProc("SetFocus").Call(p.window)
					fmt.Println("done")
					time.AfterFunc(100*time.Millisecond, func() {
						p.enqueue(func() { p.controller.call(12, 0) }) // MoveFocus
					})
					return
				}
				p.post(command)
			})
		}
		p.shutdown(true)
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
}

func TestWindowsWebField(t *testing.T) {
	if os.Getenv("DSH_INPUT_INTERACTIVE") != "1" {
		t.Skip("requires interactive desktop")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 45*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, os.Args[0], "-test.run=^TestWebReceiver$")
	cmd.Env = append(os.Environ(), "DSH_INPUT_WEB_RECEIVER=1", "LOCALAPPDATA="+t.TempDir())
	cmd.Stderr = os.Stderr
	in, err := cmd.StdinPipe()
	if err != nil {
		t.Fatal(err)
	}
	out, err := cmd.StdoutPipe()
	if err != nil {
		t.Fatal(err)
	}
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	defer func() {
		_ = in.Close()
		if err := cmd.Wait(); err != nil {
			t.Error(err)
		}
		time.Sleep(500 * time.Millisecond) // WebView2 closes its profile asynchronously.
	}()
	scan := bufio.NewScanner(out)
	if !scan.Scan() || scan.Text() != "focused" {
		t.Fatal("test receiver did not activate", scan.Text())
	}
	window, _ := editFocus()
	pid, _ := editOwner(window)
	if pid != uint32(cmd.Process.Pid) {
		t.Fatal("unexpected receiver")
	}
	command := func(name string) {
		t.Helper()
		if _, err := fmt.Fprintln(in, name); err != nil || !scan.Scan() || scan.Text() != "done" {
			t.Fatalf("%s: %v %s", name, err, scan.Text())
		}
	}
	for _, tc := range []struct{ focus, change, text, want string }{
		{"select", "move", sample, "changed"},
		{"select", "#other", sample, "changed"},
		{"select", "", "line\nbreak", "manual"},
		{"select", "", "a\tb", "manual"},
		{"select", "return", sample, "inserted"},
		{"div", "", sample, "inserted"},
		{"auto-advance", "", "你好", "uncertain"},
	} {
		command(tc.focus)
		if tc.change == "return" {
			command("unchanged")
		}
		target, problem := captureTarget()
		if target == nil || target.owner().window != window || !target.singleLine() {
			t.Fatalf("%s capture failed: %s", tc.focus, problem)
		}
		defer target.release()
		if tc.change != "" {
			command(tc.change)
		}
		if got := target.insert(tc.text); got != tc.want || target.insert(sample) != "changed" {
			t.Fatalf("%s %s: got %s, want %s (one-shot)", tc.focus, tc.change, got, tc.want)
		}
		if tc.focus == "auto-advance" {
			command("stopped")
		}
		if tc.want == "inserted" {
			if tc.focus == "select" {
				command("replace")
			} else {
				command("insert")
			}
		}
	}
	for _, tc := range []struct{ control, want string }{
		{"input[type=password]", "protected"},
		{"input[readonly]", "unsupported"},
		{".xterm-helper-textarea", "protected"},
	} {
		command(tc.control)
		if target, problem := captureTarget(); target != nil || problem != tc.want {
			t.Fatalf("%s: got %q, want %q", tc.control, problem, tc.want)
		}
	}
}
