// klee-server.js

import { initialize as initializeScheme } from "./src/scheme-server.js";

export async function initialize(filepath, vfs) {
    const source = new TextDecoder().decode(vfs.readFile(filepath));

    const scheme = await initializeScheme(vfs);
    const initializationResult = await scheme.do(source);

    return {
        errorReport: [],
        initializationResult,

        do(line) {
            return scheme.do(line);
        },

        highlight(source) {
            return source;
        }
    };
}