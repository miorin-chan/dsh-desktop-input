package main

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"syscall"
	"testing"
	"time"
	"unsafe"
)

// The basic smoke test loads the actual panel without taking focus.
// DSH_INPUT_INTERACTIVE also exercises insertion into a private EDIT fixture.
func TestWindowsPanel(t *testing.T) {
	exe, script := os.Getenv("DSH_INPUT_EXE"), os.Getenv("DSH_INPUT_PANEL")
	interactive := os.Getenv("DSH_INPUT_INTERACTIVE") == "1"
	if exe == "" && script == "" && !interactive {
		t.Skip("set DSH_INPUT_EXE and DSH_INPUT_PANEL to exercise the built helper")
	}
	if !filepath.IsAbs(exe) || !filepath.IsAbs(script) {
		t.Fatal("both paths must be absolute")
	}
	t.Run("stop during startup", func(t *testing.T) {
		ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
		defer cancel()
		cmd := exec.CommandContext(ctx, exe, script)
		stdin, err := cmd.StdinPipe()
		if err != nil {
			t.Fatal(err)
		}
		if err := cmd.Start(); err != nil {
			t.Fatal(err)
		}
		_ = stdin.Close()
		if err := cmd.Wait(); err != nil {
			t.Fatalf("helper did not exit cleanly on early EOF: %v", err)
		}
	})
	var fixture string
	if interactive {
		fixture, script = instrumentPanel(t, exe, script)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 35*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, exe, script)
	stdin, err := cmd.StdinPipe()
	if err != nil {
		t.Fatal(err)
	}
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		t.Fatal(err)
	}
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	defer func() {
		if cmd.ProcessState == nil {
			_ = stdin.Close()
			_ = cmd.Wait()
		}
	}()
	decoder := json.NewDecoder(stdout)
	read := func(kind string) string {
		t.Helper()
		var packet struct {
			Type, Backend, Reason string
			Protocol              int
			Capabilities          capabilities
		}
		if err := decoder.Decode(&packet); err != nil {
			t.Fatalf("expected %s: %v", kind, err)
		}
		if packet.Type != kind || (kind == "ready" && (packet.Protocol != 1 || packet.Backend != "webview2")) {
			t.Fatalf("unexpected startup response %s (%s)", packet.Type, packet.Reason)
		}
		return packet.Capabilities.Shortcuts
	}
	if read("ready") != "off" {
		t.Fatal("registered shortcuts before receiving settings")
	}
	for _, event := range []string{`{"event":"autoDictate","value":false}`, `{"event":"locale","value":"zh"}`,
		`{"event":"shortcuts","value":{"toggle":["F20"],"dictation":[]}}`} {
		if _, err := fmt.Fprintln(stdin, event); err != nil {
			t.Fatal(err)
		}
	}
	if status := read("capabilities"); status != "available" && status != "limited" {
		t.Fatal("expected a shortcut registration attempt")
	}
	if _, err := fmt.Fprintln(stdin, `{"event":"shortcuts","value":{"toggle":[],"dictation":[]}}`); err != nil {
		t.Fatal(err)
	}
	if read("capabilities") != "off" {
		t.Fatal("did not release shortcuts")
	}
	if fixture != "" {
		exercisePanel(t, ctx, fixture, uint32(cmd.Process.Pid))
	}
	if err := stdin.Close(); err != nil {
		t.Fatal(err)
	}
	if err := cmd.Wait(); err != nil {
		t.Fatalf("helper did not exit cleanly on EOF: %v", err)
	}
}

// Give the test receiver a unique process name. Its name and the panel's
// local binding must match before the test enters the fixed sample.
func instrumentPanel(t *testing.T, exe, script string) (string, string) {
	t.Helper()
	dir := t.TempDir()
	name := fmt.Sprintf("dsh-edit-%x", time.Now().UnixNano())
	fixture := filepath.Join(dir, name+".exe")
	program, err := os.ReadFile(exe)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(fixture, program, 0700); err != nil {
		t.Fatal(err)
	}
	data, err := os.ReadFile(script)
	if err != nil {
		t.Fatal(err)
	}
	data = append(data, fmt.Sprintf(`
;(() => {
  let target
  window.chrome.webview.addEventListener('message', ({data}) => {
    if (data.event === 'binding') target = data.value
    if (data.event !== 'open' || target?.name !== %q || !target.singleLine) return
    requestAnimationFrame(() => {
      const area = document.querySelector('textarea')
      if (!area || document.activeElement !== area || area.value) return
      document.execCommand('insertText', false, %q)
      requestAnimationFrame(() => document.querySelector('[data-action=insert]').click())
    })
  })
})()
`, name, sample)...)
	path := filepath.Join(dir, "panel.js")
	if err := os.WriteFile(path, data, 0600); err != nil {
		t.Fatal(err)
	}
	return fixture, path
}

func exercisePanel(t *testing.T, ctx context.Context, exe string, helperPID uint32) {
	t.Helper()
	class, _ := syscall.UTF16PtrFromString("DSH.DesktopInput")
	var window uintptr
	for {
		window, _, _ = user32.NewProc("FindWindowExW").Call(0, window, uintptr(unsafe.Pointer(class)), 0)
		if window == 0 {
			t.Fatal("no window for the test helper")
		}
		if pid, _ := editOwner(window); pid == helperPID {
			break
		}
	}
	cmd := exec.CommandContext(ctx, exe, "--fixture")
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		t.Fatal(err)
	}
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	f := windowsFixture{pid: uint32(cmd.Process.Pid)}
	defer func() {
		if _, err := f.send(f.first, wmFinish, 0, 0); err != nil {
			_ = cmd.Process.Kill()
		}
		_ = cmd.Wait()
	}()
	if _, err := fmt.Fscan(stdout, &f.window, &f.first, &f.second); err != nil {
		t.Fatal("could not start the test receiver")
	}
	deadline := time.Now().Add(8 * time.Second)
	for {
		if front, _, _ := editForeground.Call(); front == f.window {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("test receiver did not gain focus")
		}
		time.Sleep(20 * time.Millisecond)
	}
	if err := f.reset(selection{3, 5}); err != nil {
		t.Fatal(err)
	}
	if ok, err := f.send(f.first, wmAllowForeground, uintptr(helperPID), 0); err != nil || ok == 0 {
		t.Fatal("test receiver could not allow activation")
	}
	if pid, _ := editOwner(window); pid != helperPID {
		t.Fatal("test helper lost its window")
	}
	if ok, _, _ := postWindow.Call(window, wmTray, 1, 0x202); ok == 0 {
		t.Fatal("could not trigger the test helper")
	}
	deadline = time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		// Poll the counter only. Reading text before the write and the
		// counter afterwards would combine two different editor states.
		counts, err := f.send(f.first, wmCounts, 0, 0)
		if err != nil {
			t.Fatal(err)
		}
		if visible, _, _ := editVisible.Call(window); counts&0xffff != 0 && visible == 0 {
			got, err := f.observe()
			if err != nil {
				t.Fatal(err)
			}
			expected := observation{"甲🙂你好，世界🌏乙", seed, selection{10, 10}, 1, 0}
			if front, field := editFocus(); got != expected || front != f.window || field != f.first {
				t.Fatalf("failed replacement or focus check: writes=%d sendKeys=%d", got.writes, got.sendKeys)
			}
			return
		}
		time.Sleep(20 * time.Millisecond)
	}
	t.Fatal("no insertion after activating the actual WebView2 panel")
}
