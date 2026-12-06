export {};

declare global {
  interface Window {
    abanoubaiDesktop?: {
      chat(payload: {
        modelId: "qwen3-0.6b" | "qwen3-1.7b";
        system: string;
        messages: { role: "user" | "assistant"; content: string }[];
      }): Promise<string>;
      prepare(): Promise<{ ready: boolean; models: string[] }>;
      status(): Promise<{
        ready: boolean;
        loadedModel: string | null;
        runtime: string;
        maxThreads: number;
        models: Record<string, { downloaded: boolean; bytes: number }>;
      }>;
      onProgress(callback: (event: { stage: string; modelId?: string; percent?: number }) => void): () => void;
    };
  }
}
