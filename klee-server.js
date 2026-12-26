// klee-server.js

import { initialize as initializeScheme } from "./src/scheme-server.js";
import { highlight } from "./src/scheme-highlighter.js";

export async function initialize(filepath, vfs) {
    // Syntax-only initialization, used by readers.
    if (vfs === null) {
        return {
            errorReport: [],

            do() {
                throw new Error(
                    "Cannot evaluate Scheme without an initialized VFS."
                );
            },

            highlight(source) {
                return highlight(source);
            }
        };
    }

    if (!vfs) {
        throw new TypeError("initialize requires a VFS or null.");
    }

    const source = new TextDecoder().decode(vfs.readFile(filepath));

    const scheme = await initializeScheme(vfs);
    const initializationResult = await scheme.do(source, filepath);

    return {
        errorReport: initializationResult.errorReport,
        initializationResult,

        do(line) {
            return scheme.do(line);
        },

        highlight(source) {
            return highlight(source);
        }
    };
}