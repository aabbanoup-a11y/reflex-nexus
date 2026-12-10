import { mkdir, copyFile } from "node:fs/promises";
await mkdir(new URL("./dist/", import.meta.url), { recursive: true });
for (const name of ["index.html", "app.js", "styles.css", "computer-agent.js"]) {
  await copyFile(new URL("./" + name, import.meta.url), new URL("./dist/" + name, import.meta.url));
}
