// src/scheme-server.js

import { mountVFS } from "./vfs.js";

const __dirname = new URL(".", import.meta.url).pathname;

const program = `
(import (scheme base)
        (scheme read)
        (scheme write)
        (scheme file)
        (scheme eval)
        (scheme repl)
        (chibi emscripten))

(define repl-environment (interaction-environment))
(define undefined-value
  (eval '(define scheme-server-internal-sentinel 0)
        repl-environment))

(define (evaluate-expression expr)
  (guard (ex
          (else
           (display "Error: ")
           (write ex)
           (newline)))
    (let ((result (eval expr repl-environment)))
      (if (eq? result undefined-value)
          (newline)
          (begin
            (write result)
            (newline))))))

(define (evaluate-input source)
  (let ((in (open-input-string source)))
    (let loop ()
      (let ((expr (read in)))
        (unless (eof-object? expr)
          (evaluate-expression expr)
          (loop))))))

(define (evaluate-submission source)
  (guard (ex
          (else
           (display "Error: ")
           (write ex)
           (newline)))
    (evaluate-input source)))

(define (repl-loop)
  (wait-on-event!)
  (evaluate-submission (string-eval-script "Module.schemeInput"))
  (eval-script! "Module.schemeServerComplete()")
  (repl-loop))

(eval-script! "Module.schemeServerReady()")
(repl-loop)
`;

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

                submission.resolve({
                    result: submission.output.join("\n"),
                    errorReport: []
                });
            };
        },

        print(text) {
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
        do(source) {
            if (typeof source !== "string") {
                throw new TypeError("Scheme source must be a string.");
            }

            if (pendingSubmission) {
                throw new Error("A Scheme submission is already in progress.");
            }

            return new Promise((resolve, reject) => {
                pendingSubmission = {
                    output: [],
                    resolve,
                    reject
                };

                runtime.schemeInput = source;
                runtime.resume();
            });
        }
    };
}