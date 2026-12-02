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
## Optional local AI (Qwen2.5 1.5B)

The Windows client now exposes a restricted local-model bridge through its preload API. It does not download a model or runtime automatically.

1. Install the official llama.cpp Windows package using its documented Windows instructions: https://github.com/ggml-org/llama.cpp
2. Download the Q4_K_M GGUF file from the official Qwen repository: https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF
3. In the AbanoubAI desktop renderer, call window.AbanoubAIWindows.localAI.selectRuntime() and choose llama-server.exe.
4. Call window.AbanoubAIWindows.localAI.selectModel() and choose the downloaded .gguf file.
5. Call window.AbanoubAIWindows.localAI.start() to start the local server, then use window.AbanoubAIWindows.localAI.chat(messages) for bounded, non-streaming chat requests.
6. Use status() to check state and stop() to stop the local process.

The runtime binds only to 127.0.0.1, uses a 2,048-token context, two CPU threads, one parallel slot, and a 256-token response cap. The model server is started with a fixed argument list and no shell. The app only stops the process it started. Model download and first load require internet; inference after the model is present can run offline.

This is an integration layer, not a finished settings screen or automatic cloud/local router yet. The next UI step is to add Local AI controls to the existing Settings area and connect the chat provider to this bridge. On an 8 GB RAM HDD system, expect modest response speed and avoid running other memory-heavy applications at the same time.
