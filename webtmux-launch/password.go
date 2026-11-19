package main

// Reading a sudo password with echo off, from the terminal. No x/term: stty
// on /dev/tty is enough, and the password is only ever returned to the caller.

import (
	"bufio"
	"fmt"
	"os"
	"os/exec"
	"strings"
)

func readPasswordNoEcho() (string, error) {
	tty, err := os.OpenFile("/dev/tty", os.O_RDWR, 0)
	if err != nil {
		return "", err
	}
	defer tty.Close()
	fmt.Fprint(tty, "sudo password on the target (typing is hidden): ")
	off := exec.Command("stty", "-echo")
	off.Stdin = tty
	if err := off.Run(); err != nil {
		return "", fmt.Errorf("cannot turn off echo: %v", err)
	}
	defer func() {
		on := exec.Command("stty", "echo")
		on.Stdin = tty
		_ = on.Run()
		fmt.Fprintln(tty)
	}()
	line, err := bufio.NewReader(tty).ReadString('\n')
	if err != nil && line == "" {
		return "", err
	}
	return strings.TrimRight(line, "\r\n"), nil
}
