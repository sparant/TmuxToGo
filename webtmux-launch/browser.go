package main

// Opening a page in this machine's browser: an installed Chrome app, else
// Google Chrome, else the system default.

import (
	"os"
	"os/exec"
	"runtime"
)

// openBrowser opens url in the Chrome app installed for it, else in Google
// Chrome when it is installed, and in the system default browser otherwise, or
// always when defaultBrowser is set.
func openBrowser(url string, defaultBrowser bool) error {
	if !defaultBrowser {
		if openChromeApp(url) {
			return nil
		}
		for _, argv := range chromeCommands(runtime.GOOS, url, exec.LookPath, fileExists) {
			if argv[0] == "open" {
				// `open -a` fails fast when the app is missing, so Run it and
				// fall through rather than guessing where the app lives.
				if exec.Command(argv[0], argv[1:]...).Run() == nil {
					return nil
				}
				continue
			}
			if exec.Command(argv[0], argv[1:]...).Start() == nil {
				return nil
			}
		}
	}
	switch runtime.GOOS {
	case "darwin":
		return exec.Command("open", url).Start()
	case "windows":
		return exec.Command("rundll32", "url.dll,FileProtocolHandler", url).Start()
	default:
		if insideWSL() {
			for _, argv := range wslBrowserCommands(url) {
				if exec.Command(argv[0], argv[1:]...).Start() == nil {
					return nil
				}
			}
		}
		return exec.Command("xdg-open", url).Start()
	}
}

// chromeCommands lists the ways to open url in Chrome on goos, most likely
// first; empty means Chrome is not installed. lookPath and exists are
// injected so tests need no Chrome.
func chromeCommands(goos, url string, lookPath func(string) (string, error), exists func(string) bool) [][]string {
	var out [][]string
	switch goos {
	case "darwin":
		out = append(out, []string{"open", "-a", "Google Chrome", url})
	case "windows":
		for _, env := range []string{"ProgramFiles", "ProgramFiles(x86)", "LocalAppData"} {
			if dir := os.Getenv(env); dir != "" {
				if exe := dir + `\Google\Chrome\Application\chrome.exe`; exists(exe) {
					out = append(out, []string{exe, url})
				}
			}
		}
	default:
		for _, name := range []string{"google-chrome", "google-chrome-stable"} {
			if path, err := lookPath(name); err == nil {
				out = append(out, []string{path, url})
				break
			}
		}
	}
	return out
}

func fileExists(path string) bool {
	_, err := os.Stat(path)
	return err == nil
}
