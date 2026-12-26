// src/scheme-highlighter.js

const KEYWORDS = new Set([
    "define",
    "define-values",
    "define-syntax",
    "lambda",
    "if",
    "when",
    "unless",
    "cond",
    "case",
    "else",
    "and",
    "or",
    "not",
    "begin",
    "let",
    "let*",
    "letrec",
    "letrec*",
    "let-values",
    "let*-values",
    "do",
    "delay",
    "delay-force",
    "force",
    "set!",
    "quote",
    "quasiquote",
    "unquote",
    "unquote-splicing",
    "guard",
    "parameterize",
    "let-syntax",
    "letrec-syntax",
    "syntax-rules",
    "syntax-case",
    "define-record-type",
    "import",
    "export",
    "include",
    "include-ci"
]);

const DELIMITERS = new Set([
    "(", ")", "[", "]", "{", "}",
    "\"", "'", "`", ",", ";"
]);

function escapeHTML(text) {
    return text
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;")
        .replaceAll('"', "&quot;")
        .replaceAll("'", "&#39;");
}

function span(className, text) {
    return `<span class="${className}">${escapeHTML(text)}</span>`;
}

function isDelimiter(char) {
    return char === undefined ||
        /\s/.test(char) ||
        DELIMITERS.has(char);
}

function readString(source, start) {
    let i = start + 1;

    while (i < source.length) {
        if (source[i] === "\\") {
            i += 2;
        } else if (source[i] === '"') {
            return i + 1;
        } else {
            i++;
        }
    }

    return source.length;
}

function readBlockComment(source, start) {
    let depth = 1;
    let i = start + 2;

    while (i < source.length && depth > 0) {
        if (source.startsWith("#|", i)) {
            depth++;
            i += 2;
        } else if (source.startsWith("|#", i)) {
            depth--;
            i += 2;
        } else {
            i++;
        }
    }

    return i;
}

function readCharacter(source, start) {
    let i = start + 2;

    if (i >= source.length) {
        return i;
    }

    // A single punctuation or whitespace character.
    if (isDelimiter(source[i])) {
        return i + 1;
    }

    // Named characters and hexadecimal character notation.
    while (i < source.length && !isDelimiter(source[i])) {
        i++;
    }

    return i;
}

function isNumber(token) {
    // Decimal integers, rationals, decimals, and simple complex numbers.
    return /^[+-]?(?:\d+\/\d+|\d+(?:\.\d*)?|\.\d+)(?:[eEsSfFdDlL][+-]?\d+)?(?:[+-](?:\d+(?:\.\d*)?|\.\d+)?i)?$/.test(token);
}

function classifyAtom(token) {
    if (/^#(?:t|f)$/i.test(token)) {
        return "constant";
    }

    if (KEYWORDS.has(token)) {
        return "keyword";
    }

    if (isNumber(token)) {
        return "number";
    }

    return null;
}

export function highlight(source) {
    if (typeof source !== "string") {
        throw new TypeError("Scheme source must be a string.");
    }

    let output = "";
    let i = 0;
    const bracketStack = [];

    const bracketPairs = {
        ")": "(",
        "]": "[",
        "}": "{"
    };

    while (i < source.length) {
        const start = i;
        const char = source[i];

        // Whitespace.
        if (/\s/.test(char)) {
            output += char;
            i++;
            continue;
        }

        // Line comments.
        if (char === ";") {
            while (i < source.length && source[i] !== "\n" && source[i] !== "\r") {
                i++;
            }

            output += span("comment", source.slice(start, i));
            continue;
        }

        // Nested block comments.
        if (source.startsWith("#|", i)) {
            i = readBlockComment(source, i);
            output += span("comment", source.slice(start, i));
            continue;
        }

        // Strings.
        if (char === '"') {
            i = readString(source, i);
            output += span("string-quoted", source.slice(start, i));
            continue;
        }

        // Character literals.
        if (source.startsWith("#\\", i)) {
            i = readCharacter(source, i);
            output += span("constant", source.slice(start, i));
            continue;
        }

        // Delimiters and quote syntax.
        if ("()[]{}".includes(char)) {
            let className;

            if ("([{".includes(char)) {
                className = `bracket-${bracketStack.length % 3}`;

                bracketStack.push({
                    character: char,
                    color: className
                });
            } else {
                const expected = bracketPairs[char];
                const top = bracketStack.at(-1);

                if (top && top.character === expected) {
                    className = top.color;
                    bracketStack.pop();
                } else {
                    className = `bracket-${bracketStack.length % 3}`;
                }
            }

            output += span(className, char);
            i++;
            continue;
        }

        if (char === "'" || char === "`") {
            output += span("keyword", char);
            i++;
            continue;
        }

        if (char === ",") {
            if (source[i + 1] === "@") {
                output += span("keyword", ",@");
                i += 2;
            } else {
                output += span("keyword", ",");
                i++;
            }
            continue;
        }

        // Escaped identifiers.
        if (char === "|") {
            i++;

            while (i < source.length) {
                if (source[i] === "\\") {
                    i += 2;
                } else if (source[i] === "|") {
                    i++;
                    break;
                } else {
                    i++;
                }
            }

            output += escapeHTML(source.slice(start, i));
            continue;
        }

        // Ordinary identifiers and numeric literals.
        while (i < source.length && !isDelimiter(source[i])) {
            i++;
        }

        // Prevent an infinite loop on unexpected characters.
        if (i === start) {
            output += escapeHTML(char);
            i++;
            continue;
        }

        const token = source.slice(start, i);
        const classification = classifyAtom(token);

        output += classification
            ? span(classification, token)
            : escapeHTML(token);
    }

    return output;
}