// test.js

import { VFS } from "../Klee/web/assets/vfs.js";
import { initialize } from "./klee-server.js";

const vfs = new VFS();

vfs.mkdir("book");
vfs.writeFile(
    "book/main.scm",
    new TextEncoder().encode(`
(define answer 42)
(display "Scheme server ready")
`)
);

const service = await initialize("book/main.scm", vfs);

console.log("Initial result:", service.initializationResult);

console.log("Evaluation:", await service.do("(+ answer 1)"));
console.log("Definition:", await service.do('(define greeting "Hello from Klee")'));
console.log("Variable:", await service.do("greeting"));

console.log("Highlight:", service.highlight("(+ 1 2)"));
console.log("Error report:", service.errorReport);