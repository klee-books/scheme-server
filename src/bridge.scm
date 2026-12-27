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

(define (emit-error-data kind message irritants source trace)
  (let* ((source
          (or source (stack-trace-source trace)))
         (filename
          (if (and (pair? source) (string? (car source)))
              (car source)
              #f))
         (line
          (if (and (pair? source) (integer? (cdr source)))
              (cdr source)
              #f)))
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

(define (emit-error ex)
  (emit-error-data
   (exception-kind ex)
   (exception-message ex)
   (list->vector
    (map object->string (exception-irritants ex)))
   (exception-source ex)
   (current-stack-trace)))

(define (evaluate-expression expr source-file source-line)
  (let ((outcome
         (guard (ex
                 (else
                  (vector
                   'error
                   (exception-kind ex)
                   (exception-message ex)
                   (list->vector
                    (map object->string
                         (exception-irritants ex)))
                   (exception-source ex)
                   (current-stack-trace))))
           (vector 'success
                   (eval expr repl-environment)))))
    (if (eq? (vector-ref outcome 0) 'error)
        (emit-error-data
         (vector-ref outcome 1)
         (vector-ref outcome 2)
         (vector-ref outcome 3)
         (or (vector-ref outcome 4)
             (stack-trace-source (vector-ref outcome 5))
             (and (string? source-file)
                  (cons source-file source-line)))
         (vector-ref outcome 5))
        (let ((result (vector-ref outcome 1)))
          (if (eq? result undefined-value)
              (newline)
              (begin
                (write result)
                (newline)))))))

(define (evaluate-input source source-file)
  (let ((in (open-input-string source)))
    (port-source?-set! in #t)
    (when (string? source-file)
      (set-port-source-name! in source-file))
    (let loop ()
      (let ((line (port-line in)))
        (let ((expr (read in)))
          (unless (eof-object? expr)
            (evaluate-expression expr source-file line)
            (loop)))))))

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