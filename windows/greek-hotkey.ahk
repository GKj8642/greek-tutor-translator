#Requires AutoHotkey v2.0
#SingleInstance Force
#UseHook true
; Greek Tutor - global hotkey for Windows
; Select text anywhere, press the hotkey -> the translator window opens/activates and translates it.
; Hotkey with nothing selected -> just opens/activates the translator window.

APP_URL := "https://gkj8642.github.io/greek-tutor-translator/"
BROWSER := EnvGet("LOCALAPPDATA") "\Vivaldi\Application\vivaldi.exe"   ; or full path to chrome.exe / brave.exe / msedge.exe
PROFILE := "Default"             ; browser profile folder (see vivaldi://about -> Profile Path, last part)
WIN_TITLE := "Greek Tutor"       ; must match <title> of the app
TRANSLATE_KEY := "<^<!x"         ; LEFT Ctrl + LEFT Alt + X (so AltGr+X stays free for Hebrew vowels). ^=Ctrl !=Alt +=Shift #=Win, < = left only
WIN_W := 650                     ; width in pixels
WIN_H := 720                     ; height in pixels
WIN_X := A_ScreenWidth - WIN_W - 130   ; distance from left (here: near the right edge)
WIN_Y := 130                     ; distance from top

SetTitleMatchMode 2
Hotkey "$" TRANSLATE_KEY, GreekTranslate   ; "$" forces the keyboard hook

GreekTranslate(*) {
    saved := ClipboardAll()
    A_Clipboard := ""
    Send "^c"
    got := ClipWait(0.6)
    text := got ? A_Clipboard : ""

    if WinExist(WIN_TITLE) {
        WinActivate
        WinWaitActive(, , 2)
        if (text != "") {
            Send "{Esc}"          ; app: clear + focus input
            Sleep 80
            Send "^v"
            Sleep 80
            Send "{Enter}"        ; app: translate
            Sleep 250
        }
    } else {
        url := APP_URL
        if (text != "")
            url .= "?q=" UriEncode(text)
        Run '"' BROWSER '" --profile-directory="' PROFILE '" --app="' url '"'
        if WinWait(WIN_TITLE, , 5) {
            WinRestore
            WinMove WIN_X, WIN_Y, WIN_W, WIN_H
        }
    }
    A_Clipboard := saved
}

UriEncode(str) {
    buf := Buffer(StrPut(str, "UTF-8"))
    StrPut(str, buf, "UTF-8")
    out := ""
    Loop buf.Size - 1 {
        b := NumGet(buf, A_Index - 1, "UChar")
        if (b >= 0x30 && b <= 0x39) || (b >= 0x41 && b <= 0x5A) || (b >= 0x61 && b <= 0x7A)
           || b = 0x2D || b = 0x2E || b = 0x5F || b = 0x7E
            out .= Chr(b)
        else
            out .= Format("%{:02X}", b)
    }
    return out
}
