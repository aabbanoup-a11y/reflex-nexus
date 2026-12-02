# AbanoubAI for Windows

This is a standalone Electron desktop client for Windows 10/11. It opens the existing AbanoubAI workspace in its own desktop window and uses the same Supabase account and companion device registry.

## Pairing

1. Install and open AbanoubAI.
2. Sign in to the same account used on the phone.
3. The workspace registers a `windows` companion device and hands the short-lived session to the isolated preload bridge.
4. The desktop process stores the session encrypted with Electron `safeStorage` (Windows DPAPI) and opens a Supabase Realtime connection.
5. On relaunch, the saved session is refreshed and the computer reconnects automatically.

## Current Windows command support

- `open_url`: opens an HTTP(S) link in the default browser.
- `device_inventory`: reports basic OS and app version information.
- `stop`: stops the companion connection.

Commands are accepted only when their database status is `approved`. Unsupported command types fail closed. Arbitrary shell execution, silent keystroke capture, and background file access are not implemented.

## Build

```sh
npm install
npm run check
npm run dist
```

The Windows CI job uploads the NSIS installer as the `abanoubai-windows-installer` artifact. This is an unsigned test installer until a Windows code-signing certificate is configured.
