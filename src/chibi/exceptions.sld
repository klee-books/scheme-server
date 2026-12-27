(define-library (chibi exceptions)
  (export
   current-stack-trace
   set-port-source-name!)
  (import (scheme base))
  (include-shared "exception"))