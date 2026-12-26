// src/scheme-server.js

import { mountVFS } from "./vfs.js";

const __dirname = new URL(".", import.meta.url).pathname;
const ERROR_PREFIX = "__KLEE_SCHEME_ERROR__";

const program = await (await fetch(
    new URL("./bridge.scm", import.meta.url)
)).text();

function parseSubmissionOutput(output, sourceFile) {
    const errorReport = [];
    const resultLines = [];

    for (const line of output.join("\n").split("\n")) {
        if (!line.startsWith(ERROR_PREFIX)) {
            resultLines.push(line);
            continue;
        }

        const [
            errorCode,
            message,
            irritants,
            reportedSourceFile,
            startLine
        ] = JSON.parse(line.slice(ERROR_PREFIX.length));

        errorReport.push({
            errorCode: message,
            message: irritants.length
                ? `${message}: ${irritants.map(value => `\`${value}\``).join(", ")}`
                : message,
            explanation: irritants
                .map(value => `\`${value}\``)
                .join(", "),
            sourceFile: sourceFile === null
                ? null
                : reportedSourceFile === false
                    ? null
                    : reportedSourceFile,
            startLine: startLine === false ? null : startLine,
            startPosition: null,
            endLine: startLine === false ? null : startLine,
            endPosition: null
        });
    }

    return {
        result: resultLines.join("\n"),
        errorReport
    };
}

async function loadChibi() {
    if (typeof process !== "undefined" && process.versions?.node) {
        const { createRequire } = await import("node:module");
        const { readFileSync } = await import("node:fs");
        const path = await import("node:path");

        const require = createRequire(import.meta.url);
        const Chibi = require("../chibi/chibi.cjs");

        return {
            Chibi,

            locateFile(filename) {
                return path.join(__dirname, "../chibi", filename);
            },

            getPreloadedPackage(packageName) {
                const contents = readFileSync(packageName);

                return contents.buffer.slice(
                    contents.byteOffset,
                    contents.byteOffset + contents.byteLength
                );
            }
        };
    }

    if (typeof window === "undefined") {
        throw new Error("The Scheme server requires a browser or Node.js.");
    }

    if (!window.Chibi) {
        await new Promise((resolve, reject) => {
            const script = document.createElement("script");

            script.src = new URL("../chibi/chibi.js", import.meta.url).href;
            script.onload = resolve;
            script.onerror = () => reject(
                new Error(`Could not load Chibi runtime: ${script.src}`)
            );

            document.head.appendChild(script);
        });
    }

    return {
        Chibi: window.Chibi,

        locateFile(filename) {
            return new URL("../chibi/" + filename, import.meta.url).href;
        }
    };
}

export async function initialize(vfs) {
    if (!vfs) {
        throw new TypeError("initialize requires a VFS.");
    }

    const {
        Chibi,
        locateFile,
        getPreloadedPackage
    } = await loadChibi();

    let runtime;
    let pendingSubmission = null;

    let resolveReady;
    let rejectReady;

    const runtimeReady = new Promise((resolve, reject) => {
        resolveReady = resolve;
        rejectReady = reject;
    });

    const instancePromise = Chibi({
        preRun: [],
        postRun: [],
        noExitRuntime: true,
        program,

        locateFile,

        ...(getPreloadedPackage && { getPreloadedPackage }),

        onRuntimeInitialized() {
            runtime = this;

            mountVFS(runtime.FS, vfs);

            runtime.schemeServerReady = () => {
                resolveReady();
            };

            runtime.schemeServerComplete = () => {
                if (!pendingSubmission) {
                    return;
                }

                const submission = pendingSubmission;
                pendingSubmission = null;

                submission.resolve(
                    parseSubmissionOutput(
                        submission.output,
                        submission.sourceFile
                    )
                );
            };
        },

        print(text) {
    console.log("PRINT CALLBACK:", JSON.stringify(text));

    if (pendingSubmission) {
        pendingSubmission.output.push(text);
    } else {
        console.log(text);
    }
},

        printErr(text) {
            console.error(text);
        }
    });

    instancePromise.catch(error => {
        rejectReady(error);

        if (pendingSubmission) {
            pendingSubmission.reject(error);
            pendingSubmission = null;
        }
    });

    await runtimeReady;

    runtime.FS.chdir("/klee");

    return {
        do(source, sourceFile = null) {
            if (typeof source !== "string") {
                throw new TypeError("Scheme source must be a string.");
            }

            if (sourceFile !== null && typeof sourceFile !== "string") {
                throw new TypeError(
                    "Scheme source filename must be a string or null."
                );
            }

            if (pendingSubmission) {
                throw new Error("A Scheme submission is already in progress.");
            }

            return new Promise((resolve, reject) => {
                pendingSubmission = {
                    output: [],
                    sourceFile,
                    resolve,
                    reject
                };

                runtime.schemeInput = source;
                runtime.schemeSourceFile = sourceFile ?? false;
                runtime.resume();
            });
        }
    };
}