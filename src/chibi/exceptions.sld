(define-library (chibi exceptions)
  (export
   exception-source
   current-stack-trace
   set-port-source-name!)
  (import (scheme base))
  (include-shared "exception"))