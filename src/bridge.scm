(import (scheme base)
        (scheme read)
        (scheme write)
        (scheme file)
        (scheme eval)
        (scheme repl)
        (chibi ast)
        (chibi json)
        (chibi exceptions)
        (chibi emscripten))

(define repl-environment (interaction-environment))

(define undefined-value
  (eval '(define scheme-server-internal-sentinel 0)
        repl-environment))

(define (object->string obj)
  (let ((out (open-output-string)))
    (write obj out)
    (get-output-string out)))

(define (stack-trace-source trace)
  (let loop ((frames trace))
    (if (null? frames)
        #f
        (let ((source (cdar frames)))
          (if (and (pair? source)
                   (string? (car source))
                   (integer? (cdr source)))
              source
              (loop (cdr frames)))))))

(define (emit-error ex)
  (let* ((kind (exception-kind ex))
         (message (exception-message ex))
         (irritants
          (list->vector
           (map object->string (exception-irritants ex))))
         (trace (current-stack-trace))
         (source (exception-source ex))
         (filename
          (if (and (pair? source) (string? (car source)))
              (car source)
              #f))
         (line
          (if (and (pair? source) (integer? (cdr source)))
              (cdr source)
              #f)))
    (display "FULL STACK TRACE: ")
    (write trace)
    (newline)
    (display "__KLEE_SCHEME_ERROR__")
    (display
     (json->string
      (vector
       (if (symbol? kind) (symbol->string kind) (object->string kind))
       (if (string? message) message (object->string message))
       irritants
       filename
       line)))
    (newline)))

(define (evaluate-expression expr)
  (guard (ex
          (else
           (emit-error ex)))
    (let ((result (eval expr repl-environment)))
      (if (eq? result undefined-value)
          (newline)
          (begin
            (write result)
            (newline))))))

(define (evaluate-input source source-file)
  (let ((in (open-input-string source)))
    (port-source?-set! in #t)
    (if (string? source-file)
      (set-port-source-name! in source-file))
    (when source-file
      (set-port-source-name! in source-file))
    (let loop ()
      (let ((expr (read in)))
        (unless (eof-object? expr)
          (evaluate-expression expr)
          (loop))))))

(define (evaluate-submission source source-file)
  (guard (ex
          (else
           (emit-error ex)))
    (evaluate-input source source-file)))

(define (repl-loop)
  (wait-on-event!)
  (evaluate-submission
   (string-eval-script "Module.schemeInput")
   (string-eval-script "Module.schemeSourceFile"))
  (eval-script! "Module.schemeServerComplete()")
  (repl-loop))

(eval-script! "Module.schemeServerReady()")
(repl-loop)