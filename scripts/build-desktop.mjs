import { build } from "vite";

process.env.DESKTOP_BUILD = "1";
await build();
